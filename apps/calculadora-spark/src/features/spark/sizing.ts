import { evaluateClusterFit, type PhysicalFit } from './capacity';
import { resolveGeneratedAllocation, resolveInitialExecutors } from './allocation';
import {
  defaultOverheadFactor, effectiveRequest, issue, normalizeSizingInput, resolvePlacement, sparkVersionInfo,
  type NormalizedSizingInput, type RequestResult,
} from './resources';
import { applyYarnQueue, hasQueueLimits, type QueueEnvelope } from './queue';
import { recommendShuffle, type ShuffleAdvice } from './shuffle';
import type { DimensionInput, Issue, Resources, ResultStatus, SparkProperty } from './types';

export interface SizingResult {
  status: ResultStatus;
  estimated: boolean;
  exportable: boolean;
  issues: Issue[];
  properties: SparkProperty[];
  fit?: PhysicalFit;
  memory?: RequestResult;
  shuffle?: ShuffleAdvice;
  queue?: QueueEnvelope;
  workerCount?: number;
  workerBudget?: Resources;
  workerRange?: { min: number; max: number; minCapacity: number; maxCapacity: number };
  microBatch?: { rows: number; mib?: number };
}

const autoHeapMinimum = 512;

function largestHeap(upperMiB: number, fits: (heapMiB: number) => boolean): number | undefined {
  let bottom = autoHeapMinimum;
  let top = Math.floor(upperMiB);
  let best: number | undefined;
  while (bottom <= top) {
    const candidate = Math.floor((bottom + top) / 2);
    if (fits(candidate)) {
      best = candidate;
      bottom = candidate + 1;
    } else {
      top = candidate - 1;
    }
  }
  return best;
}

function describeProperties(config: NormalizedSizingInput, memory: RequestResult, instances: number, dynamic: SparkProperty[] | undefined, shuffle?: ShuffleAdvice): SparkProperty[] {
  const { input } = config;
  const versionInfo = sparkVersionInfo(input.version);
  const properties: SparkProperty[] = [];
  function add(key: string, value: string | number, source: SparkProperty['source'], rationale: string) {
    properties.push({ key, value: String(value), source, rationale });
  }
  const factor = config.executorFactor ?? defaultOverheadFactor(input);
  const execMin = versionInfo.supportsMinOverhead ? config.executorMinimumOverhead ?? 384 : 384;
  add('spark.executor.cores', config.executorCores, input.executorCores === '' ? 'heuristic' : 'manual', 'Cores de Spark por executor. El request de Kubernetes se calcula por separado.');
  add('spark.executor.memory', `${memory.heapMiB}m`, config.executorHeap === undefined ? 'cluster-bound' : 'manual', 'Heap JVM por executor.');
  add('spark.executor.memoryOverhead', `${memory.overheadMiB}m`,
    config.executorOverhead === undefined && config.executorFactor === undefined && config.executorMinimumOverhead === undefined ? 'spark-official' : 'manual',
    config.executorOverhead === undefined ? `Factor ${factor} con mínimo de ${execMin} MiB.` : 'Reserva explícita que prevalece sobre el factor.');
  if (input.manager === 'kubernetes' && input.executorRequest !== '') {
    add('spark.kubernetes.executor.request.cores', `${config.executorRequest}m`, 'manual', 'Solicitud que usa Kubernetes para colocar el pod.');
  }
  add('spark.memory.offHeap.enabled', config.offHeap > 0 ? 'true' : 'false', 'manual', 'Activación de la reserva off-heap de Spark.');
  if (config.offHeap > 0) add('spark.memory.offHeap.size', `${config.offHeap}m`, 'manual', 'Reserva fuera del heap JVM.');
  if (config.pythonMemory > 0) add('spark.executor.pyspark.memory', `${config.pythonMemory}m`, 'manual', 'Reserva explícita para Python.');
  add('spark.driver.memory', `${config.driverHeap}m`, 'manual', 'Heap del driver. En client requiere aplicar la opción al lanzar el proceso.');
  if (input.mode === 'cluster') {
    const driver = effectiveRequest(config, 'driver', config.driverHeap);
    const driverMin = versionInfo.supportsMinOverhead ? config.driverMinimumOverhead ?? 384 : 384;
    add('spark.driver.cores', config.driverCores, 'manual', 'Cores de Spark del driver en modo cluster.');
    add('spark.driver.memoryOverhead', `${driver.overheadMiB}m`,
      config.driverOverhead === undefined && config.driverFactor === undefined && config.driverMinimumOverhead === undefined ? 'spark-official' : 'manual',
      config.driverOverhead === undefined ? `Factor ${config.driverFactor ?? defaultOverheadFactor(input)} con mínimo de ${driverMin} MiB.` : 'Reserva fuera del heap del driver.');
    if (input.manager === 'kubernetes' && config.driverRequest !== undefined) {
      add('spark.kubernetes.driver.request.cores', `${config.driverRequest}m`, 'manual', 'Solicitud de CPU del pod del driver.');
    }
  }
  if (input.manager === 'yarn' && input.mode === 'client') {
    const am = effectiveRequest(config, 'am', config.amHeap);
    add('spark.yarn.am.cores', config.amCores, input.amCores === 1 || input.amCores === '' ? 'spark-official' : 'manual', 'vcores del ApplicationMaster.');
    add('spark.yarn.am.memory', `${config.amHeap}m`, input.amHeap === 512 || input.amHeap === '' ? 'spark-official' : 'manual', 'Heap del ApplicationMaster.');
    add('spark.yarn.am.memoryOverhead', `${am.overheadMiB}m`, config.amOverhead === undefined ? 'spark-official' : 'manual', 'Reserva fuera del heap del ApplicationMaster.');
  }
  if (input.manager === 'yarn' && config.queue?.name) {
    add('spark.yarn.queue', config.queue.name, 'manual', 'Cola YARN objetivo para la aplicación.');
  }
  if (dynamic) properties.push(...dynamic);
  else {
    add('spark.dynamicAllocation.enabled', 'false', 'manual', 'Asignación estática seleccionada.');
    add('spark.executor.instances', instances, input.instances === '' ? 'cluster-bound' : 'manual', 'Número de executors para el presupuesto y la ubicación declarados.');
  }
  if (shuffle) add(
    'spark.sql.shuffle.partitions',
    shuffle.partitions,
    'heuristic',
    versionInfo.supportsAqe
      ? 'Particiones iniciales de shuffle antes de los ajustes de AQE.'
      : 'Particiones fijas de shuffle (Spark 2.4 no dispone de AQE).',
  );
  return properties;
}

function dimensionNormalized(config: NormalizedSizingInput): SizingResult {
  const { input } = config;
  const base: SizingResult = { status: 'indeterminate', estimated: input.budget === 'vm', exportable: false, issues: [], properties: [] };
  const resolved = resolvePlacement(config);
  const issues = [...resolved.issues];
  const { placement } = resolved;
  if (!placement || issues.some((item) => item.severity === 'error')) {
    return { ...base, status: issues.some((item) => item.severity === 'error') ? 'no-fit' : 'indeterminate', issues };
  }

  const request = (heap: number) => effectiveRequest(config, 'executor', heap);
  const fit = (memory: RequestResult) => evaluateClusterFit({ workers: config.workers, worker: config.worker, executor: memory.request, placement });
  const smallest = request(autoHeapMinimum);
  const baseDensity = Math.max(1, Math.floor(config.worker.cpuMillis / smallest.request.cpuMillis));
  const autoInitial = config.executorHeap === undefined
    ? largestHeap(config.worker.memoryMiB / baseDensity, (heap) => {
        const candidate = request(heap);
        return !candidate.issues.length && candidate.request.memoryMiB * baseDensity <= config.worker.memoryMiB;
      })
    : undefined;
  let memory = request(config.executorHeap ?? autoInitial ?? autoHeapMinimum);
  let evaluated = fit(memory);
  if (config.executorHeap === undefined && evaluated.capacity === 0 && evaluated.coordinatorFits) {
    const reduced = largestHeap((autoInitial ?? config.worker.memoryMiB) - Number(autoInitial !== undefined), (heap) => {
      const candidate = request(heap);
      return !candidate.issues.length && fit(candidate).capacity > 0;
    });
    if (reduced !== undefined) {
      memory = request(reduced);
      evaluated = fit(memory);
      issues.push(issue('reduced-heap', 'info', `Heap automático ajustado a ${reduced} MiB para que quepa al menos un executor tras situar al coordinador.`));
    }
  } else if (config.executorHeap === undefined && autoInitial === undefined && evaluated.capacity > 0) {
    const viableHeap = largestHeap(config.worker.memoryMiB, (heap) => {
      const candidate = request(heap);
      return !candidate.issues.length && fit(candidate).capacity > 0;
    });
    if (viableHeap !== undefined) {
      memory = request(viableHeap);
      evaluated = fit(memory);
    }
  }
  issues.push(...memory.issues);
  const result = { ...base, issues, fit: evaluated, memory, workerCount: config.workers, workerBudget: config.worker };
  if (!evaluated.capacity || memory.issues.length) {
    const limiting = evaluated.limitingResources.map((limit) => limit === 'cpu' ? 'CPU' : 'memoria').join(' y ');
    issues.push(issue('no-fit', 'error', !evaluated.coordinatorFits
      ? `El coordinador no cabe en el presupuesto declarado (${limiting}).`
      : memory.issues.length ? 'La solicitud del executor supera las reglas declaradas del scheduler.'
      : `No cabe ningún executor con la RAM y CPU disponibles${limiting ? ` (límite de ${limiting})` : ''}.`));
    return { ...result, status: 'no-fit' };
  }
  const queue = hasQueueLimits(config.queue)
    ? applyYarnQueue({
        nodeCapacity: evaluated.capacity,
        coordinator: resolved.coordinatorRequest ?? { cpuMillis: 0, memoryMiB: 0 },
        executor: memory.request,
        queue: config.queue,
      })
    : undefined;

  if (queue) {
    issues.push(...queue.issues);
    if (!queue.amMemoryFits || queue.burstCapacity === 0) {
      return { ...result, queue, status: 'no-fit' };
    }
  }

  const unknown = [...new Set([...resolved.unknownRules, ...memory.unknownRules])];
  if (unknown.length) {
    issues.push(issue('unknown-yarn-rules', 'warning', `Reglas YARN pendientes: ${unknown.join(', ')}. Se calcula con los límites conocidos.`));
  }
  if (input.budget === 'total') issues.push(issue('theoretical-ceiling', 'info', 'Techo teórico tras las reservas declaradas. Descuenta las solicitudes existentes para estimar capacidad disponible.'));
  if (input.budget === 'vm') issues.push(issue('raw-vm', 'warning', 'Estimación desde una VM bruta. Verifica los recursos asignables del gestor.'));
  if (placement.kind === 'external') issues.push(issue('external-driver', 'info', 'El presupuesto del driver externo se comprueba fuera de esta calculadora.'));
  const versionInfo = sparkVersionInfo(input.version);
  if (input.manager === 'kubernetes') {
    issues.push(issue('k8s-scope', 'info', 'Se supone que el presupuesto ya recoge otros pods. El cálculo excluye sidecars, overhead de RuntimeClass, cuotas y restricciones de colocación adicionales.'));
    if (!versionInfo.supportsK8sDynamic) {
      issues.push(issue(
        'spark2-k8s-experimental',
        'warning',
        'El soporte de Kubernetes en Spark 2.4 es experimental y no admite Dynamic Allocation. Verifica la imagen o considera Spark 3+.',
      ));
    }
  }
  if (placement.kind === 'dedicated') issues.push(issue('declared-placement', 'info', 'Configura la colocación para que el coordinador use el nodo dedicado declarado.'));
  const effectiveCeiling = queue ? queue.burstCapacity : evaluated.capacity;
  const defaultStaticInstances = queue && queue.preemptionEnabled && queue.guaranteedCapacity > 0
    ? queue.guaranteedCapacity : effectiveCeiling;
  const instances = config.instances ?? defaultStaticInstances;
  const validInstances = instances <= effectiveCeiling;
  if (!validInstances) {
    issues.push(issue('instances-over-capacity', 'error', `Los executors elegidos superan el techo de ${effectiveCeiling}.`, 'instances'));
  } else if (input.allocation === 'static' && queue?.preemptionEnabled && instances > queue.guaranteedCapacity) {
    issues.push(issue(
      'queue-preemption-risk',
      'warning',
      `Los ${instances} executors estáticos superan la capacidad garantizada de la cola (${queue.guaranteedCapacity}) y quedan expuestos a preemption en YARN.`,
    ));
  }
  const dynamic = input.allocation === 'dynamic' ? resolveGeneratedAllocation(input, effectiveCeiling, input.manager) : undefined;
  if (dynamic) {
    issues.push(...dynamic.issues);
    issues.push(issue('inherited-instances', 'info', 'Revisa spark.executor.instances en la configuración existente. Un valor heredado puede elevar el número inicial de executors.'));
    if (queue?.preemptionEnabled && queue.burstCapacity > queue.guaranteedCapacity) {
      issues.push(issue(
        'queue-preemption-burst',
        'info',
        `Cola con preemption: hasta ${queue.guaranteedCapacity} executors garantizados y hasta ${queue.burstCapacity} en burst para un usuario.`,
      ));
    }
  }
  const validAllocation = validInstances && !dynamic?.issues.length;
  const shuffle = recommendShuffle(config.shuffleMiB, config.targetMiB, (dynamic?.executorCeiling ?? instances) * config.executorCores);
  if (shuffle?.warn) issues.push(issue(
    'many-shuffle-partitions',
    'warning',
    versionInfo.supportsAqe
      ? `${shuffle.partitions} particiones iniciales superan 20 veces los ${shuffle.slots} slots estimados, suponiendo un core por tarea. El shuffle puede tener más sobrecarga antes de la coalescencia.`
      : `${shuffle.partitions} particiones superan 20 veces los ${shuffle.slots} slots estimados, suponiendo un core por tarea. Sin AQE en Spark 2.4, este valor queda fijo toda la etapa.`,
  ));

  const status: ResultStatus = !validAllocation ? 'no-fit' : unknown.length && !input.acceptedEstimate ? 'indeterminate' : 'fits';
  return {
    ...result, queue, status, estimated: base.estimated || (unknown.length > 0 && input.acceptedEstimate),
    exportable: status === 'fits', shuffle, properties: describeProperties(config, memory, instances, dynamic?.properties, shuffle),
  };
}

export function dimension(input: DimensionInput): SizingResult {
  const base: SizingResult = { status: 'indeterminate', estimated: input.budget === 'vm', exportable: false, issues: [], properties: [] };
  const normalized = normalizeSizingInput(input);
  if (!normalized.ok) return { ...base, issues: normalized.issues };

  const minConfig = normalized.value;
  const hasRange = input.maxWorkers !== undefined && input.maxWorkers !== '';
  const maximum = hasRange ? Number(input.maxWorkers) : minConfig.workers;
  if (hasRange && (!/^\d+$/.test(String(input.maxWorkers).trim()) || maximum < minConfig.workers || maximum > 10000)) {
    return { ...base, estimated: true,
      issues: [issue('invalid-worker-range', 'error', 'El máximo de workers debe ser un entero entre el mínimo y 10.000.', 'maxWorkers')] };
  }

  let result = dimensionNormalized(hasRange ? { ...minConfig, workers: maximum } : minConfig);
  if (hasRange && result.fit && result.memory) {
    const resolvedFloor = resolvePlacement(minConfig);
    if (resolvedFloor.placement) {
      const floor = evaluateClusterFit({ workers: minConfig.workers, worker: minConfig.worker, executor: result.memory.request, placement: resolvedFloor.placement });
      const floorCapacity = hasQueueLimits(minConfig.queue)
        ? applyYarnQueue({
            nodeCapacity: floor.capacity,
            coordinator: resolvedFloor.coordinatorRequest ?? { cpuMillis: 0, memoryMiB: 0 },
            executor: result.memory.request,
            queue: minConfig.queue,
          }).burstCapacity
        : floor.capacity;
      const maxCapacity = result.queue ? result.queue.burstCapacity : result.fit.capacity;
      if (input.allocation === 'static' && minConfig.instances === undefined && floorCapacity > 0) {
        result = dimensionNormalized({ ...minConfig, workers: maximum, instances: floorCapacity });
      }
      const startup = input.allocation === 'dynamic'
        ? resolveInitialExecutors(
            input.dynamicMin === '' ? 0 : Number(input.dynamicMin),
            input.dynamicInitial === '' ? 1 : Number(input.dynamicInitial),
          )
        : minConfig.instances ?? floorCapacity;
      result.workerRange = { min: minConfig.workers, max: maximum, minCapacity: floorCapacity, maxCapacity };
      result.estimated = true;
      result.issues.push(issue('external-node-scaling', 'info', 'La capacidad máxima supone que el gestor añade los nodos previstos. Dynamic Allocation ajusta executors, no aprovisiona workers por sí sola.'));
      if ((!floorCapacity || startup > floorCapacity) && result.status !== 'no-fit') {
        result.status = 'no-fit';
        result.exportable = false;
        result.issues.push(issue('autoscale-start', 'error', 'El arranque no cabe con el mínimo de workers. Aumenta el mínimo o reduce los executors iniciales.'));
      }
    }
  }
  if (input.platform && input.platform !== 'oss') {
    if (input.manager !== 'yarn') {
      result.issues.push(issue('managed-yarn', 'error', 'El perfil gestionado seleccionado usa un clúster YARN.'));
      result.status = 'no-fit';
      result.exportable = false;
    }
    const detail = input.platform === 'emr'
      ? 'Comprueba la release de EMR, los valores efectivos de spark-defaults y si maximizeResourceAllocation está activo.'
      : 'Comprueba la imagen de Dataproc, las reglas de la cola YARN y que los grupos de workers evaluados sean homogéneos.';
    result.issues.push(issue('managed-defaults', 'warning', detail));
  }
  if (input.engine === 'gluten') {
    const missingOffHeap = !result.memory?.offHeapMiB;
    if (!sparkVersionInfo(input.version).supportsGluten || missingOffHeap) {
      result.issues.push(issue('gluten-prerequisite', 'error', 'Este perfil Gluten requiere Spark 3.3–3.5 y una reserva off-heap explícita.', missingOffHeap ? 'offHeap' : undefined));
      result.status = 'no-fit';
      result.exportable = false;
      result.properties = [];
    } else if (result.status !== 'no-fit') {
      result.properties.push({ key: 'spark.plugins', value: 'org.apache.gluten.GlutenPlugin', source: 'manual',
        rationale: 'Activa Gluten. Instala el artefacto Velox compatible en la distribución o imagen antes de ejecutar.' });
      result.issues.push(issue('gluten-runtime', 'warning', 'Verifica la distribución Gluten/Velox, ABI, arquitectura e imagen. La reserva off-heap se contabiliza en cada executor.'));
    }
  }
  if (input.workload === 'streaming') {
    const { stream } = minConfig;
    if (stream?.rowsPerSecond !== undefined && stream.triggerSeconds !== undefined) {
      const rows = Math.ceil(stream.rowsPerSecond * stream.triggerSeconds);
      result.microBatch = { rows, mib: stream.bytesPerRow === undefined ? undefined : rows * stream.bytesPerRow / 1048576 };
    }
    result.issues.push(issue('streaming-microbatch', 'info', 'Estimación para microlotes. Mide la duración del trigger, la tasa de procesamiento y el tamaño del estado. Configura un checkpoint duradero por consulta.'));
    if (result.shuffle) {
      result.issues.push(issue('streaming-shuffle-checkpoint', 'info', 'En consultas con estado, spark.sql.shuffle.partitions queda fijado en el checkpoint y no puede cambiarse sin reprocesar o migrar el estado.'));
    }
    if (input.allocation === 'dynamic') result.issues.push(issue('streaming-dynamic', 'warning', 'Valida la latencia al variar executors y evita reducir el mínimo sin medir el impacto sobre el estado.'));
  }
  return result;
}