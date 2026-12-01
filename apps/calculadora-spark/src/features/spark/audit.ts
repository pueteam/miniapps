import { resolveInitialExecutors } from './allocation';
import { evaluateClusterFit } from './capacity';
import { defaultOverheadFactor, defaults, effectiveRequest, issue, normalizeSizingInput, resolvePlacement, sparkVersionInfo } from './resources';
import type { DimensionInput, Issue, ResultStatus } from './types';
import { readSubmit } from './submit';
import { applyYarnQueue, hasQueueLimits } from './queue';

const fields = {
  master: 'spark.master', mode: 'spark.submit.deployMode', queue: 'spark.yarn.queue',
  executorCores: 'spark.executor.cores', executorHeap: 'spark.executor.memory',
  executorOverhead: 'spark.executor.memoryOverhead', executorFactor: 'spark.executor.memoryOverheadFactor',
  yarnExecutorOverhead: 'spark.yarn.executor.memoryOverhead', yarnDriverOverhead: 'spark.yarn.driver.memoryOverhead',
  executorMinimum: 'spark.executor.minMemoryOverhead', driverMinimum: 'spark.driver.minMemoryOverhead',
  executorRequest: 'spark.kubernetes.executor.request.cores', kubernetesFactor: 'spark.kubernetes.memoryOverheadFactor',
  offHeapEnabled: 'spark.memory.offHeap.enabled', offHeapSize: 'spark.memory.offHeap.size', pythonMemory: 'spark.executor.pyspark.memory',
  driverCores: 'spark.driver.cores', driverHeap: 'spark.driver.memory', driverOverhead: 'spark.driver.memoryOverhead',
  driverFactor: 'spark.driver.memoryOverheadFactor', driverRequest: 'spark.kubernetes.driver.request.cores',
  amCores: 'spark.yarn.am.cores', amHeap: 'spark.yarn.am.memory', amOverhead: 'spark.yarn.am.memoryOverhead',
  enabled: 'spark.dynamicAllocation.enabled', min: 'spark.dynamicAllocation.minExecutors',
  initial: 'spark.dynamicAllocation.initialExecutors', max: 'spark.dynamicAllocation.maxExecutors',
  instances: 'spark.executor.instances', tracking: 'spark.dynamicAllocation.shuffleTracking.enabled',
  ess: 'spark.shuffle.service.enabled', decommission: 'spark.decommission.enabled',
  decommissionShuffle: 'spark.storage.decommission.shuffleBlocks.enabled', plugin: 'spark.shuffle.sort.io.plugin.class',
} as const;

export type AuditKey = typeof fields[keyof typeof fields];
export const auditKeys = Object.values(fields);
const supportedKeys: ReadonlySet<string> = new Set(auditKeys);
const resourceKeys: ReadonlySet<AuditKey> = new Set([
  fields.executorCores, fields.executorHeap, fields.executorOverhead, fields.executorRequest,
  fields.yarnExecutorOverhead, fields.yarnDriverOverhead,
  fields.executorFactor, fields.executorMinimum, fields.kubernetesFactor, fields.offHeapSize,
  fields.offHeapEnabled, fields.pythonMemory, fields.driverCores, fields.driverHeap,
  fields.driverOverhead, fields.driverRequest, fields.driverFactor, fields.driverMinimum,
  fields.amCores, fields.amHeap, fields.amOverhead,
]);

export interface ParsedDefaults {
  entries: Partial<Record<AuditKey, { value: string; line: number }>>;
  issues: Issue[];
}

function unescapeProperty(value: string): string {
  return value.replace(/\\(?:u([a-f\d]{4})|(.))/gi, (_, hex: string | undefined, escaped: string | undefined) => {
    if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
    if (escaped === 't') return '\t';
    if (escaped === 'r') return '\r';
    if (escaped === 'n') return '\n';
    if (escaped === 'f') return '\f';
    return escaped ?? '';
  });
}

export function parseSparkDefaults(text: string): ParsedDefaults {
  const entries: ParsedDefaults['entries'] = {};
  const issues: Issue[] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  for (let index = 0; index < lines.length; index++) {
    const line = index + 1;
    let record = lines[index].trimStart();
    if (!record || record.startsWith('#') || record.startsWith('!')) continue;
    while ((record.match(/\\+$/)?.[0].length ?? 0) % 2 === 1 && index + 1 < lines.length) {
      record = record.slice(0, -1) + lines[++index].trimStart();
    }
    const entry = /^(?<key>(?:\\.|[^\s=:\\])+)(?:\s*[=:]\s*|\s+)?(?<value>.*)$/.exec(record)?.groups;
    if (!entry) continue;
    const key = unescapeProperty(entry.key);
    if (!supportedKeys.has(key)) continue;
    const value = unescapeProperty(entry.value.trim());
    entries[key as AuditKey] = { value, line };
  }
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry.value) issues.push(issue('audit-empty-property', 'error', `Línea ${entry.line}: ${key} no tiene valor.`));
  }
  return { entries, issues };
}

type AuditSource = 'file' | 'command' | 'manual' | 'spark-default' | 'unknown';
export interface AuditedProperty {
  key: AuditKey;
  source: AuditSource;
  value?: string;
  line?: number;
}

export interface AuditInput {
  text: string;
  format?: 'defaults' | 'submit';
  cluster: DimensionInput;
  overrides?: Partial<Record<AuditKey, string>>;
  assumeDefaults?: boolean;
  ess?: 'unknown' | 'enabled' | 'disabled';
}

export interface AuditResult {
  fitStatus: ResultStatus;
  capacity?: number;
  effectiveInitial?: number;
  policyStatus?: 'confirmed' | 'invalid' | 'indeterminate';
  shuffleStatus?: 'confirmed' | 'invalid' | 'indeterminate';
  properties: AuditedProperty[];
  issues: Issue[];
}

const integer = (raw: string) => {
  if (!/^\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value <= 2147483647 ? value : undefined;
};

const positive = (raw: string) => {
  const value = integer(raw);
  return value !== undefined && value > 0 ? value : undefined;
};

const sizeScales = { b: 2 ** -20, k: 2 ** -10, m: 1, g: 2 ** 10, t: 2 ** 20, p: 2 ** 30 } as const;
function sparkMemory(raw: string, unit: 'm' | 'b' = 'm'): number | undefined {
  const match = /^(\d+)(b|[kmgtp]b?)?$/i.exec(raw);
  if (!match) return undefined;
  const suffix = (match[2]?.[0].toLowerCase() ?? unit) as keyof typeof sizeScales;
  const value = Math.floor(Number(match[1]) * sizeScales[suffix]);
  return Number.isSafeInteger(value) && value <= 1e9 ? value : undefined;
}

function positiveMemory(raw: string): number | undefined {
  const value = sparkMemory(raw);
  return value !== undefined && value > 0 ? value : undefined;
}

const bool = (raw: string) => /^true$/i.test(raw) ? true : /^false$/i.test(raw) ? false : undefined;
const factor = (raw: string) => /^\d+(?:\.\d+)?$/.test(raw) && Number(raw) > 0 && Number(raw) <= 10 ? Number(raw) : undefined;
const cpuRequest = (raw: string) => /^(?:\d+(?:\.\d{1,3})?|\d+m)$/.test(raw) && Number.parseFloat(raw) > 0 ? raw : undefined;
const deployMode = (raw: string) => raw === 'client' || raw === 'cluster' ? raw : undefined;
const manager = (raw: string) => raw === 'yarn' ? 'yarn' : raw.startsWith('k8s://') ? 'kubernetes' : 'otro';
const nonEmpty = (raw: string) => raw ? raw : undefined;

export function auditSparkDefaults(input: AuditInput): AuditResult {
  const command = input.format === 'submit' && input.text.trim() ? readSubmit(input.text) : undefined;
  const parsed = command ? { entries: {} as ParsedDefaults['entries'], issues: [] as Issue[] } : parseSparkDefaults(input.text);
  const issues = [...parsed.issues];
  if (command?.error) return { fitStatus: 'indeterminate', properties: [], issues: [issue('invalid-submit', 'error', command.error)] };
  if (command?.external) {
    issues.push(issue('external-submit-properties', 'warning', 'Hay un archivo de propiedades externo. Los valores que no figuren en el comando requieren confirmación.'));
  }
  const records = new Map<AuditKey, AuditedProperty>();
  const missing = new Set<AuditKey>();
  const invalidKeys = new Set<AuditKey>();
  let physicalInvalid = false;
  const canAssume = Boolean(
    input.assumeDefaults
    && !command?.external
    && input.cluster.platform !== 'dataproc'
    && input.cluster.platform !== 'emr',
  );

  function read<T extends string | number | boolean>(
    key: AuditKey, parse: (raw: string) => T | undefined, fallback?: T, needed = false,
  ): T | undefined {
    const manual = input.overrides?.[key];
    const file = parsed.entries[key];
    const cli = command?.entries[key];
    const raw = manual ?? cli ?? file?.value;
    let value: T | undefined;
    let source: AuditSource = 'unknown';
    if (raw !== undefined) {
      value = parse(raw.trim());
      source = manual !== undefined ? 'manual' : cli !== undefined ? 'command' : 'file';
      if (value === undefined) {
        invalidKeys.add(key);
        if (needed) physicalInvalid = true;
        if (!(source === 'file' && raw === '')) {
          issues.push(issue('audit-invalid-property', 'error', `${key}: valor inválido.`));
        }
      }
    } else if (canAssume && fallback !== undefined) {
      value = fallback;
      source = 'spark-default';
    }
    if (needed && value === undefined && raw === undefined) missing.add(key);
    records.set(key, { key, source, value: value === undefined ? undefined : value === Infinity ? 'Sin límite' : String(value),
      line: source === 'file' ? file?.line : undefined });
    return value;
  }

  const { cluster } = input;
  const versionInfo = sparkVersionInfo(cluster.version);
  if (!versionInfo.supportsMinOverhead && [fields.executorMinimum, fields.driverMinimum]
    .some((key) => (input.overrides?.[key] ?? command?.entries[key] ?? parsed.entries[key]?.value) !== undefined)) {
    issues.push(issue('unsupported-overhead-minimum', 'warning', 'Las propiedades minMemoryOverhead son de Spark 4. El perfil Spark 3 usa el mínimo fijo cuando no hay overhead explícito.'));
  }
  const detectedManager = read(fields.master, manager);
  const detectedMode = read(fields.mode, deployMode);
  const declaredQueue = read(fields.queue, nonEmpty);
  if (cluster.manager === 'yarn' && declaredQueue && cluster.queueName?.trim()
      && declaredQueue !== cluster.queueName.trim()) {
    issues.push(issue('audit-queue-mismatch', 'warning', 'La cola spark.yarn.queue del archivo o comando difiere de la cola configurada en el formulario.'));
  }
  if ((detectedManager && detectedManager !== cluster.manager) || (detectedMode && detectedMode !== cluster.mode)) {
    physicalInvalid = true;
    issues.push(issue('audit-context-conflict', 'error', 'El gestor o modo del archivo difiere del contexto elegido. Corrige el contexto o confirma el valor efectivo.'));
  }

  const k8s = cluster.manager === 'kubernetes';
  const am = !k8s && cluster.mode === 'client';
  const coordinatorDriver = cluster.mode === 'cluster' && (!k8s || cluster.placement !== 'accounted');
  const executorHeap = read(fields.executorHeap, positiveMemory, 1024, true);
  const coresNeeded = !k8s || (command?.entries[fields.executorRequest] === undefined && parsed.entries[fields.executorRequest] === undefined && input.overrides?.[fields.executorRequest] === undefined);
  const executorCores = read(fields.executorCores, positive, 1, coresNeeded);
  const executorRequest = k8s ? read(fields.executorRequest, cpuRequest) : undefined;
  const executorOverhead = read(fields.executorOverhead, sparkMemory);
  const legacyYarnExecOverhead = read(fields.yarnExecutorOverhead, sparkMemory);
  if (legacyYarnExecOverhead !== undefined) {
    issues.push(issue(
      versionInfo.supportsOverheadFactor ? 'removed-yarn-overhead' : 'deprecated-yarn-overhead',
      versionInfo.supportsOverheadFactor ? 'warning' : 'info',
      versionInfo.supportsOverheadFactor
        ? 'spark.yarn.executor.memoryOverhead fue eliminada en Spark 3; Spark la ignorará. Usa spark.executor.memoryOverhead.'
        : 'spark.yarn.executor.memoryOverhead está deprecada desde Spark 2.3; conviene migrar a spark.executor.memoryOverhead.',
    ));
  }
  const effectiveExecutorOverhead = executorOverhead
    ?? (!k8s && !versionInfo.supportsOverheadFactor ? legacyYarnExecOverhead : undefined);
  const executorMinimumOverhead = versionInfo.supportsMinOverhead && effectiveExecutorOverhead === undefined
    ? read(fields.executorMinimum, sparkMemory, 384, true) : undefined;
  const declaredCalibration = defaultOverheadFactor(cluster);
  const driverOverhead = coordinatorDriver ? read(fields.driverOverhead, sparkMemory) : undefined;
  const legacyYarnDriverOverhead = coordinatorDriver ? read(fields.yarnDriverOverhead, sparkMemory) : undefined;
  if (legacyYarnDriverOverhead !== undefined) {
    issues.push(issue(
      versionInfo.supportsOverheadFactor ? 'removed-yarn-overhead' : 'deprecated-yarn-overhead',
      versionInfo.supportsOverheadFactor ? 'warning' : 'info',
      versionInfo.supportsOverheadFactor
        ? 'spark.yarn.driver.memoryOverhead fue eliminada en Spark 3; Spark la ignorará. Usa spark.driver.memoryOverhead.'
        : 'spark.yarn.driver.memoryOverhead está deprecada desde Spark 2.3; conviene migrar a spark.driver.memoryOverhead.',
    ));
  }
  const effectiveDriverOverhead = driverOverhead
    ?? (!k8s && !versionInfo.supportsOverheadFactor ? legacyYarnDriverOverhead : undefined);
  const needsK8sLegacyFactor = k8s && !versionInfo.supportsOverheadFactor
    && (effectiveExecutorOverhead === undefined || (coordinatorDriver && effectiveDriverOverhead === undefined));
  const legacyFactor = k8s
    ? read(fields.kubernetesFactor, factor, needsK8sLegacyFactor ? declaredCalibration : undefined, needsK8sLegacyFactor)
    : undefined;
  let executorFactor: number | undefined;
  if (versionInfo.supportsOverheadFactor) {
    executorFactor = effectiveExecutorOverhead === undefined
      ? read(fields.executorFactor, factor, legacyFactor ?? declaredCalibration, legacyFactor === undefined) ?? legacyFactor
      : undefined;
  } else {
    const rawExecFactor = read(fields.executorFactor, factor);
    if (rawExecFactor !== undefined || invalidKeys.has(fields.executorFactor)) {
      issues.push(issue(
        'unsupported-overhead-factor',
        'warning',
        'spark.executor.memoryOverheadFactor se introdujo en Spark 3.3. En Spark 2.4 se ignora; usa spark.executor.memoryOverhead en MiB.',
      ));
    }
    executorFactor = k8s && effectiveExecutorOverhead === undefined ? legacyFactor : undefined;
    if (!k8s && effectiveExecutorOverhead === undefined && !canAssume
        && !invalidKeys.has(fields.executorOverhead) && !invalidKeys.has(fields.yarnExecutorOverhead)) {
      missing.add(fields.executorOverhead);
    }
  }
  const offHeapEnabled = read(fields.offHeapEnabled, bool, false, true);
  const offHeapSize = offHeapEnabled ? read(fields.offHeapSize, (raw) => sparkMemory(raw, 'b'), undefined, true) : 0;
  if (offHeapEnabled && offHeapSize === 0) {
    physicalInvalid = true;
    issues.push(issue('audit-zero-offheap', 'error', 'Off-heap activado requiere un tamaño mayor que cero.'));
  }
  const pythonMemory = cluster.language === 'pyspark' ? read(fields.pythonMemory, sparkMemory, 0, true) : 0;
  const driverRequest = k8s && coordinatorDriver ? read(fields.driverRequest, cpuRequest) : cluster.driverRequest;
  const needsDriver = coordinatorDriver && (!k8s || driverRequest === undefined || driverRequest === '');
  const driverCores = coordinatorDriver ? read(fields.driverCores, positive, 1, needsDriver) : undefined;
  const driverHeap = coordinatorDriver ? read(fields.driverHeap, positiveMemory, 1024, true) : undefined;
  const driverMinimumOverhead = versionInfo.supportsMinOverhead && coordinatorDriver && effectiveDriverOverhead === undefined
    ? read(fields.driverMinimum, sparkMemory, 384, true) : undefined;
  let driverFactor: number | undefined;
  if (coordinatorDriver) {
    if (versionInfo.supportsOverheadFactor) {
      driverFactor = effectiveDriverOverhead === undefined
        ? read(fields.driverFactor, factor, legacyFactor ?? declaredCalibration, legacyFactor === undefined) ?? legacyFactor
        : undefined;
    } else {
      const rawDriverFactor = read(fields.driverFactor, factor);
      if (rawDriverFactor !== undefined || invalidKeys.has(fields.driverFactor)) {
        issues.push(issue(
          'unsupported-overhead-factor',
          'warning',
          'spark.driver.memoryOverheadFactor se introdujo en Spark 3.3. En Spark 2.4 se ignora; usa spark.driver.memoryOverhead en MiB.',
        ));
      }
      driverFactor = k8s && effectiveDriverOverhead === undefined ? legacyFactor : undefined;
      if (!k8s && effectiveDriverOverhead === undefined && !canAssume
          && !invalidKeys.has(fields.driverOverhead) && !invalidKeys.has(fields.yarnDriverOverhead)) {
        missing.add(fields.driverOverhead);
      }
    }
  }
  const amHeap = am ? read(fields.amHeap, positiveMemory, 512, true) : undefined;
  const amCores = am ? read(fields.amCores, positive, 1, true) : undefined;
  const amOverhead = am ? read(fields.amOverhead, sparkMemory) : undefined;
  const enabled = read(fields.enabled, bool, false);
  const instances = read(fields.instances, integer, enabled ? 0 : 2);
  let capacity: number | undefined;
  let fitStatus: ResultStatus = 'indeterminate';
  let effectiveInitial: number | undefined;
  let policyStatus: AuditResult['policyStatus'];
  const unresolvedPolicy: AuditKey[] = [];
  let shuffleStatus: AuditResult['shuffleStatus'];

  const invalidResource = [...invalidKeys].some((key) => resourceKeys.has(key));
  if (!physicalInvalid && !invalidResource && !missing.size && executorHeap !== undefined) {
    const normalized = normalizeSizingInput({
      ...cluster, allocation: 'static', instances: '', shuffleGiB: '', targetMiB: defaults.targetMiB, workload: 'batch',
      executorMinimumOverhead, driverMinimumOverhead,
      executorCores: executorCores ?? 1, executorRequest: executorRequest ?? '', executorHeap,
      executorOverhead: effectiveExecutorOverhead ?? '', executorFactor: executorFactor ?? '',
      driverCores: driverCores ?? defaults.driverCores, driverHeap: driverHeap ?? defaults.driverHeap,
      driverOverhead: effectiveDriverOverhead ?? '', driverFactor: driverFactor ?? '', driverRequest: driverRequest ?? '',
      offHeap: offHeapSize ?? 0, pythonMemory: pythonMemory ?? 0, amHeap: amHeap ?? '',
      amCores: amCores ?? '', amOverhead: amOverhead ?? '',
    });
    if (!normalized.ok) issues.push(...normalized.issues);
    else {
      const config = normalized.value;
      const coordinator = resolvePlacement(config);
      const executor = effectiveRequest(config, 'executor', executorHeap);
      issues.push(...coordinator.issues, ...executor.issues);
      if (coordinator.issues.some((item) => item.severity === 'error') || executor.issues.length) {
        fitStatus = 'no-fit';
      } else if (coordinator.placement) {
        const fit = evaluateClusterFit({ workers: config.workers, worker: config.worker, executor: executor.request, placement: coordinator.placement });
        let effectiveCapacity = fit.capacity;
        if (fit.capacity > 0 && hasQueueLimits(config.queue)) {
          const queueFit = applyYarnQueue({
            nodeCapacity: fit.capacity,
            coordinator: coordinator.coordinatorRequest ?? { cpuMillis: 0, memoryMiB: 0 },
            executor: executor.request,
            queue: config.queue,
          });
          issues.push(...queueFit.issues);
          effectiveCapacity = queueFit.burstCapacity;
        }
        capacity = effectiveCapacity;
        const rules = [...new Set([...coordinator.unknownRules, ...executor.unknownRules])];
        if (!effectiveCapacity) {
          fitStatus = 'no-fit';
          if (!fit.capacity) {
            issues.push(issue('audit-no-fit', 'error', fit.coordinatorFits ? 'No cabe ningún executor en el presupuesto declarado.' : 'El coordinador no cabe en su nodo.'));
          }
        } else if (rules.length && !cluster.acceptedEstimate) {
          issues.push(issue('unknown-yarn-rules', 'warning', `Reglas YARN pendientes para confirmar el encaje: ${rules.join(', ')}.`));
        } else {
          fitStatus = 'fits';
          if (rules.length) issues.push(issue('audit-yarn-estimated', 'warning', `Encaje estimado con reglas YARN pendientes: ${rules.join(', ')}.`));
        }
      }
    }
  }
  for (const key of missing) issues.push(issue('audit-missing-property', 'warning', `Falta resolver ${key} para evaluar el encaje.`));

  if (enabled) {
    const issuesBeforePolicy = issues.length;
    const min = read(fields.min, integer, 0);
    const initial = read(fields.initial, integer, min);
    const max = read(fields.max, positive, Infinity);
    if (min === undefined) unresolvedPolicy.push(fields.min);
    if (initial === undefined) unresolvedPolicy.push(fields.initial);
    if (max === undefined) unresolvedPolicy.push(fields.max);
    if (instances === undefined) unresolvedPolicy.push(fields.instances);
    if (min !== undefined && initial !== undefined && instances !== undefined) {
      effectiveInitial = resolveInitialExecutors(min, initial, instances);
    }
    const lowerBound = resolveInitialExecutors(min ?? 0, initial ?? 0, instances ?? 0);
    if (max !== undefined && lowerBound > max) {
      const start = effectiveInitial === undefined ? `de al menos ${lowerBound}` : String(effectiveInitial);
      issues.push(issue('audit-initial-over-max', 'error', `El número inicial ${start} supera el máximo configurado de ${max} executors.`));
    }
    if (unresolvedPolicy.length) {
      issues.push(issue('audit-policy-unresolved', 'warning', `Falta resolver la política dinámica: ${unresolvedPolicy.join(', ')}.`));
    }
    const invalidInstances = invalidKeys.has(fields.instances);
    policyStatus = invalidInstances || issues.slice(issuesBeforePolicy).some((item) => item.severity === 'error')
      ? 'invalid' : unresolvedPolicy.length ? 'indeterminate' : 'confirmed';
    if (capacity !== undefined) {
      if (max !== undefined && Number.isFinite(max) && max > capacity) {
        issues.push(issue('audit-max-over-capacity', 'warning', `El máximo configurado de ${max} supera el techo de ${capacity} executors.`));
      }
      if (lowerBound > capacity) {
        issues.push(issue('audit-start-over-capacity', 'warning', `El mínimo o inicio efectivo supera el techo de ${capacity} executors.`));
      }
    }
    if (!versionInfo.supportsShuffleTracking) {
      const rawTracking = read(fields.tracking, bool);
      if (rawTracking) {
        issues.push(issue(
          'unsupported-shuffle-tracking',
          'warning',
          'spark.dynamicAllocation.shuffleTracking.enabled no existe en Spark 2.4; Dynamic Allocation requiere ESS en YARN.',
        ));
      }
      const ess = read(fields.ess, bool, false);
      if (k8s) {
        shuffleStatus = 'invalid';
        issues.push(issue('unsupported-k8s-dynamic', 'error', 'Spark 2.4 no soporta Dynamic Allocation en Kubernetes.'));
      } else if (ess && input.ess === 'enabled') {
        shuffleStatus = 'confirmed';
      } else if (ess && input.ess !== 'disabled') {
        shuffleStatus = 'indeterminate';
        issues.push(issue('audit-ess-unknown', 'warning', 'La preservación del shuffle depende de ESS. Confirma que funciona en YARN.'));
      } else if (ess === undefined) {
        shuffleStatus = 'indeterminate';
        issues.push(issue('audit-shuffle-indeterminate', 'warning', 'Falta confirmar spark.shuffle.service.enabled para comprobar ESS en Spark 2.4.'));
      } else {
        shuffleStatus = 'invalid';
        issues.push(issue('audit-shuffle-missing', 'error', 'Dynamic Allocation en Spark 2.4 requiere External Shuffle Service (ESS) habilitado en YARN.'));
      }
    } else {
      const tracking = read(fields.tracking, bool, versionInfo.defaultShuffleTracking);
      const ess = read(fields.ess, bool, false);
      const decommission = read(fields.decommission, bool, false);
      const decommissionShuffle = read(fields.decommissionShuffle, bool, true);
      const customPlugin = read(fields.plugin, (raw) => raw ? raw !== 'org.apache.spark.shuffle.sort.io.LocalDiskShuffleDataIO' : undefined, false);
      if (tracking || (ess && !k8s && input.ess === 'enabled')) shuffleStatus = 'confirmed';
      else if (ess && !k8s && input.ess !== 'disabled') {
        shuffleStatus = 'indeterminate';
        issues.push(issue('audit-ess-unknown', 'warning', 'La preservación del shuffle depende de ESS. Confirma que funciona en YARN.'));
      } else if (tracking === undefined || (ess === undefined && !k8s)
          || (decommission !== false && decommissionShuffle !== false) || customPlugin !== false) {
        shuffleStatus = 'indeterminate';
        issues.push(issue('audit-shuffle-indeterminate', 'warning', 'Faltan datos para comprobar el mecanismo de preservación del shuffle.'));
      } else {
        shuffleStatus = 'invalid';
        issues.push(issue('audit-shuffle-missing', 'error', 'Dynamic Allocation requiere un mecanismo compatible de preservación del shuffle.'));
      }
    }
  } else if (enabled === false && capacity !== undefined) {
    if (instances === 0 || (instances !== undefined && instances > capacity)) {
      fitStatus = 'no-fit';
      issues.push(issue('audit-static-count', 'error', `El número estático de executors debe estar entre 1 y ${capacity}.`));
    } else if (instances === undefined && fitStatus === 'fits') {
      fitStatus = 'indeterminate';
      issues.push(issue('audit-static-unknown', 'warning', 'Falta resolver el número de executors estáticos.'));
    }
  } else if (enabled === undefined) {
    issues.push(issue('audit-policy-unknown', 'warning', 'Falta resolver si Spark usa asignación estática o dinámica.'));
  }
  if (cluster.budget === 'vm') issues.push(issue('audit-raw-vm', 'warning', 'Capacidad estimada desde el tamaño bruto de la VM.'));
  if (cluster.budget === 'total') issues.push(issue('audit-theoretical', 'info', 'Capacidad teórica sobre el presupuesto total declarado menos las reservas.'));
  return { fitStatus, capacity, effectiveInitial, policyStatus, shuffleStatus,
    properties: [...records.values()].filter(({ value, source, key }) => value !== undefined || source !== 'unknown' || missing.has(key) || unresolvedPolicy.includes(key)), issues };
}