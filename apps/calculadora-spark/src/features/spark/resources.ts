import {
  resources, type DimensionInput, type ExecutorMemory, type Issue, type Placement, type Resources, type SparkVersion,
} from './types';
import type { YarnQueueConfig } from './queue';

export interface SparkVersionInfo {
  label: string;
  supportsMinOverhead: boolean;
  supportsOverheadFactor: boolean;
  supportsShuffleTracking: boolean;
  defaultShuffleTracking: boolean;
  supportsK8sDynamic: boolean;
  supportsAqe: boolean;
  supportsDecommission: boolean;
  supportsGluten: boolean;
}

export const DEFAULT_SPARK_VERSION: SparkVersion = '3.5.7';

export const SPARK_VERSIONS: Record<SparkVersion, SparkVersionInfo> = {
  '2.4.8': {
    label: 'Spark 2.4.8',
    supportsMinOverhead: false,
    supportsOverheadFactor: false,
    supportsShuffleTracking: false,
    defaultShuffleTracking: false,
    supportsK8sDynamic: false,
    supportsAqe: false,
    supportsDecommission: false,
    supportsGluten: false,
  },
  '3.3.2': {
    label: 'Spark 3.3.2',
    supportsMinOverhead: false,
    supportsOverheadFactor: true,
    supportsShuffleTracking: true,
    defaultShuffleTracking: false,
    supportsK8sDynamic: true,
    supportsAqe: true,
    supportsDecommission: true,
    supportsGluten: true,
  },
  '3.4.4': {
    label: 'Spark 3.4.4',
    supportsMinOverhead: false,
    supportsOverheadFactor: true,
    supportsShuffleTracking: true,
    defaultShuffleTracking: true,
    supportsK8sDynamic: true,
    supportsAqe: true,
    supportsDecommission: true,
    supportsGluten: true,
  },
  '3.5.7': {
    label: 'Spark 3.5.7',
    supportsMinOverhead: false,
    supportsOverheadFactor: true,
    supportsShuffleTracking: true,
    defaultShuffleTracking: true,
    supportsK8sDynamic: true,
    supportsAqe: true,
    supportsDecommission: true,
    supportsGluten: true,
  },
  '4.0.4': {
    label: 'Spark 4.0.4',
    supportsMinOverhead: true,
    supportsOverheadFactor: true,
    supportsShuffleTracking: true,
    defaultShuffleTracking: true,
    supportsK8sDynamic: true,
    supportsAqe: true,
    supportsDecommission: true,
    supportsGluten: false,
  },
};

export const sparkVersions = Object.keys(SPARK_VERSIONS) as SparkVersion[];

export function sparkVersionInfo(version?: SparkVersion): SparkVersionInfo {
  return SPARK_VERSIONS[version ?? DEFAULT_SPARK_VERSION];
}

export const defaults: DimensionInput = {
  manager: 'kubernetes', mode: 'cluster', language: 'pyspark', budget: 'available', placement: 'shared',
  workers: 4, workerCpu: 16, workerGiB: 64, reserveCpu: '', reserveMiB: '', coordinatorCpu: '', coordinatorGiB: '',
  driverCores: 2, driverHeap: 2048, driverOverhead: '', driverFactor: '', driverRequest: '', clientPodMiB: '',
  amCores: '', amHeap: '', amOverhead: '', executorCores: '', executorRequest: '', executorHeap: '',
  executorOverhead: '', executorFactor: '', offHeap: '', pythonMemory: '', memoryMin: '', memoryStep: '',
  memoryMax: '', cpuMin: '', cpuStep: '', cpuMax: '', shuffleGiB: '', targetMiB: 128, instances: '',
  acceptedEstimate: false, allocation: 'static', dynamicMin: '', dynamicInitial: '', dynamicMax: '',
  preservation: 'tracking', essConfirmed: false,
};

export interface Rule {
  min?: number;
  step?: number;
  max?: number;
}

export interface NormalizedSizingInput {
  input: DimensionInput;
  workers: number;
  worker: Resources;
  coordinatorBudget?: Resources;
  driverCores: number;
  driverHeap: number;
  driverOverhead?: number;
  driverFactor?: number;
  driverMinimumOverhead?: number;
  driverRequest?: number;
  clientPodMiB?: number;
  amCores: number;
  amHeap: number;
  amOverhead?: number;
  executorCores: number;
  executorRequest: number;
  executorHeap?: number;
  executorOverhead?: number;
  executorFactor?: number;
  executorMinimumOverhead?: number;
  offHeap: number;
  pythonMemory: number;
  yarnCpu: Rule;
  yarnMemory: Rule;
  shuffleMiB?: number;
  targetMiB: number;
  instances?: number;
  stream?: { rowsPerSecond?: number; triggerSeconds?: number; bytesPerRow?: number };
  queue?: YarnQueueConfig;
}

export type NormalizedResult =
  | { ok: true; value: NormalizedSizingInput }
  | { ok: false; issues: Issue[] };

export function issue(code: string, severity: Issue['severity'], message: string, field?: Issue['field']): Issue {
  return { code, severity, message, field };
}

export function normalizeSizingInput(input: DimensionInput): NormalizedResult {
  const issues: Issue[] = [];
  const isK8s = input.manager === 'kubernetes';
  const versionInfo = sparkVersionInfo(input.version);

  function number(field: keyof DimensionInput, label: string, scale = 1, min = 1, fallback?: number): number | undefined {
    const raw = input[field];
    if (raw === undefined || raw === '' || (typeof raw === 'string' && !raw.trim())) return fallback;
    const text = String(raw).trim().replace(',', '.');
    const scaled = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) * scale : NaN;
    const rounded = Math.round(scaled);
    if (!Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > 1e-6 || scaled < min || scaled > 1e9) {
      issues.push(issue('invalid-input', 'error', `${label}: introduce un valor válido para la unidad indicada.`, field));
      return undefined;
    }
    return rounded;
  }
  function required(field: keyof DimensionInput, label: string, scale = 1, maximum = 1e9): number {
    const value = number(field, label, scale);
    if ((value === undefined && !issues.some((item) => item.field === field)) || (value !== undefined && value > maximum)) {
      issues.push(issue('invalid-input', 'error', `${label}: indica un valor entre ${1 / scale} y ${maximum / scale}.`, field));
    }
    return value ?? 0;
  }
  function podCpu(field: 'driverRequest' | 'executorRequest'): number | undefined {
    const raw = String(input[field]).trim();
    if (!raw) return undefined;
    if (!/^\d+(?:[.,]\d+)?$|^\d+m$/.test(raw)) {
      issues.push(issue('invalid-input', 'error', 'El request de CPU debe indicarse en cores o millicores.', field));
      return undefined;
    }
    if (!raw.endsWith('m')) return number(field, 'Request de CPU', 1000);
    const milli = Number(raw.slice(0, -1));
    if (!Number.isSafeInteger(milli) || milli < 1 || milli > 1e9) {
      issues.push(issue('invalid-input', 'error', 'El request de CPU en millicores debe ser positivo y válido.', field));
      return undefined;
    }
    return milli;
  }
  function factor(field: 'driverFactor' | 'executorFactor'): number | undefined {
    const raw = number(field, 'Factor de overhead', 10000, 1);
    if (raw !== undefined && raw > 100000) {
      issues.push(issue('invalid-input', 'error', 'El factor de overhead debe ser como máximo 10.', field));
    }
    return raw === undefined ? undefined : raw / 10000;
  }

  const workers = required('workers', 'Workers', 1, 10000);
  const cpu = isK8s ? required('workerCpu', 'CPU por worker', 1000) : required('workerCpu', 'vcores por worker') * 1000;
  const memory = required('workerGiB', 'RAM por worker', 1024);
  const reserveCpu = input.budget === 'available' ? 0
    : (isK8s ? number('reserveCpu', 'Reserva de CPU', 1000, 0) : (number('reserveCpu', 'Reserva de vcores', 1, 0) ?? (input.budget === 'vm' ? 1 : 0)) * 1000)
      ?? (input.budget === 'vm' ? 1000 : 0);
  const reserveMiB = input.budget === 'available' ? 0 : number('reserveMiB', 'Reserva de RAM', 1, 0, input.budget === 'vm' ? 1024 : 0) ?? 0;
  if (cpu > 0 && reserveCpu > cpu) issues.push(issue('invalid-reserve', 'error', 'La reserva de CPU supera el presupuesto.', 'reserveCpu'));
  if (memory > 0 && reserveMiB > memory) issues.push(issue('invalid-reserve', 'error', 'La reserva de RAM supera el presupuesto.', 'reserveMiB'));
  const worker = resources(cpu - reserveCpu, memory - reserveMiB);

  const coordinatorCpu = input.placement === 'dedicated' || input.placement === 'accounted'
    ? number('coordinatorCpu', 'CPU del nodo coordinador', isK8s ? 1000 : 1, 0) : undefined;
  const coordinatorMiB = input.placement === 'dedicated' || input.placement === 'accounted'
    ? number('coordinatorGiB', 'RAM del nodo coordinador', 1024, 0) : undefined;
  const coordinatorBudget = coordinatorCpu === undefined || coordinatorMiB === undefined ? undefined
    : resources(isK8s ? coordinatorCpu : coordinatorCpu * 1000, coordinatorMiB);
  if (input.placement === 'accounted' && coordinatorBudget
      && (coordinatorBudget.cpuMillis > worker.cpuMillis || coordinatorBudget.memoryMiB > worker.memoryMiB)) {
    issues.push(issue('invalid-coordinator-budget', 'error', 'El remanente del worker coordinador supera el presupuesto común.', 'coordinatorGiB'));
  }

  const driverCores = input.mode === 'cluster' ? required('driverCores', 'Cores del driver') : 1;
  const driverHeap = required('driverHeap', 'Heap del driver');
  const driverOverhead = input.mode === 'cluster' ? number('driverOverhead', 'Overhead del driver', 1, 0) : undefined;
  const allowFactor = versionInfo.supportsOverheadFactor || isK8s;
  const driverFactor = input.mode === 'cluster' && allowFactor && driverOverhead === undefined ? factor('driverFactor') : undefined;
  const driverMinimumOverhead = input.mode === 'cluster' && versionInfo.supportsMinOverhead && driverOverhead === undefined
    ? number('driverMinimumOverhead', 'Mínimo de overhead del driver', 1, 0) : undefined;
  const kubeDriverRequest = isK8s && (input.mode === 'cluster' || input.placement === 'shared' || input.placement === 'dedicated')
    ? podCpu('driverRequest') : undefined;
  const clientPodMiB = isK8s && input.mode === 'client' && (input.placement === 'shared' || input.placement === 'dedicated')
    ? number('clientPodMiB', 'Request de RAM del pod del driver') : undefined;
  const useAm = !isK8s && input.mode === 'client';
  const amCores = useAm ? number('amCores', 'vcores del ApplicationMaster', 1, 1, 1) ?? 1 : 1;
  const amHeap = useAm ? number('amHeap', 'Heap del ApplicationMaster', 1, 1, 512) ?? 512 : 512;
  const amOverhead = useAm ? number('amOverhead', 'Overhead del ApplicationMaster', 1, 0) : undefined;
  const executorCores = number('executorCores', 'Cores por executor')
    ?? Math.max(1, Math.min(input.language === 'pyspark' ? 4 : 5, Math.floor(worker.cpuMillis / 1000)));
  const executorRequest = (isK8s ? podCpu('executorRequest') : undefined) ?? executorCores * 1000;
  const executorHeap = number('executorHeap', 'Heap del executor');
  const executorOverhead = number('executorOverhead', 'Overhead del executor', 1, 0);
  const executorFactor = allowFactor && executorOverhead === undefined ? factor('executorFactor') : undefined;
  const executorMinimumOverhead = versionInfo.supportsMinOverhead && executorOverhead === undefined
    ? number('executorMinimumOverhead', 'Mínimo de overhead por executor', 1, 0) : undefined;
  const offHeap = number('offHeap', 'Off-heap', 1, 0) ?? 0;
  const pythonMemory = input.language === 'pyspark' ? number('pythonMemory', 'Memoria PySpark', 1, 0) ?? 0 : 0;

  const yarnCpu: Rule = !isK8s ? { min: number('cpuMin', 'Mínimo YARN de vcores'), step: number('cpuStep', 'Incremento YARN de vcores'), max: number('cpuMax', 'Máximo YARN de vcores') } : {};
  const yarnMemory: Rule = !isK8s ? { min: number('memoryMin', 'Mínimo YARN de RAM'), step: number('memoryStep', 'Incremento YARN de RAM'), max: number('memoryMax', 'Máximo YARN de RAM') } : {};
  if (yarnCpu.min !== undefined && yarnCpu.max !== undefined && yarnCpu.min > yarnCpu.max) issues.push(issue('invalid-yarn-rule', 'error', 'El máximo de vcores debe cubrir el mínimo.', 'cpuMax'));
  if (yarnMemory.min !== undefined && yarnMemory.max !== undefined && yarnMemory.min > yarnMemory.max) issues.push(issue('invalid-yarn-rule', 'error', 'El máximo de RAM debe cubrir el mínimo.', 'memoryMax'));
  let queue: YarnQueueConfig | undefined;
  if (!isK8s) {
    const rawQueueName = (input.queueName ?? '').trim();
    if (rawQueueName && (!/^[\w.-]+$/.test(rawQueueName) || rawQueueName.length > 128)) {
      issues.push(issue('invalid-input', 'error', 'Nombre de cola YARN: usa solo letras, números, puntos o guiones.', 'queueName'));
    }
    const effectiveMemoryMiB = number('queueMemMiB', 'Capacidad efectiva RAM de la cola');
    const effectiveVcores = number('queueCpu', 'Capacidad efectiva vCores de la cola');
    const maxMemoryMiB = number('queueMaxMemMiB', 'Capacidad máxima RAM de la cola');
    const maxVcores = number('queueMaxCpu', 'Capacidad máxima vCores de la cola');
    const maxAmMemoryMiB = number('queueAmMaxMemMiB', 'Máximo RAM de AM por usuario');
    const maxAmVcores = number('queueAmMaxCpu', 'Máximo vCores de AM por usuario');
    const rawUlf = number('queueUserLimitFactor', 'User Limit Factor', 10000, 1);
    if (rawUlf !== undefined && rawUlf > 1000000) {
      issues.push(issue('invalid-input', 'error', 'User Limit Factor debe ser como máximo 100.', 'queueUserLimitFactor'));
    }
    const rawMulp = number('queueMinUserPct', 'Minimum User Limit (%)', 100, 1);
    if (rawMulp !== undefined && rawMulp > 10000) {
      issues.push(issue('invalid-input', 'error', 'Minimum User Limit (%) debe estar entre 0,01 y 100.', 'queueMinUserPct'));
    }
    if (effectiveMemoryMiB !== undefined && maxMemoryMiB !== undefined && maxMemoryMiB < effectiveMemoryMiB) {
      issues.push(issue('invalid-queue-rule', 'error', 'La RAM máxima de la cola debe cubrir la capacidad efectiva.', 'queueMaxMemMiB'));
    }
    if (effectiveVcores !== undefined && maxVcores !== undefined && maxVcores < effectiveVcores) {
      issues.push(issue('invalid-queue-rule', 'error', 'Los vCores máximos de la cola deben cubrir la capacidad efectiva.', 'queueMaxCpu'));
    }
    const candidate: YarnQueueConfig = {
      name: rawQueueName || undefined,
      effectiveMemoryMiB,
      effectiveVcores,
      maxMemoryMiB,
      maxVcores,
      userLimitFactor: rawUlf === undefined ? 1 : rawUlf / 10000,
      minUserLimitPct: rawMulp === undefined ? 100 : rawMulp / 100,
      maxAmMemoryMiB,
      maxAmVcores,
      preemptionEnabled: Boolean(input.queuePreemption),
    };
    if (candidate.name || effectiveMemoryMiB !== undefined || effectiveVcores !== undefined
        || maxMemoryMiB !== undefined || maxVcores !== undefined
        || maxAmMemoryMiB !== undefined || maxAmVcores !== undefined) {
      queue = candidate;
    }
  }
  const shuffleMiB = number('shuffleGiB', 'Shuffle de una etapa', 1024, 0);
  const targetMiB = required('targetMiB', 'Tamaño objetivo de partición');
  const instances = input.allocation === 'static' ? number('instances', 'Executors estáticos') : undefined;

  const stream = input.workload === 'streaming' ? {
    rowsPerSecond: number('streamRowsPerSecond', 'Filas por segundo', 1000, 0),
    triggerSeconds: number('streamTriggerSeconds', 'Intervalo del trigger', 1000),
    bytesPerRow: number('streamBytesPerRow', 'Bytes por fila'),
  } : undefined;
  if (stream?.rowsPerSecond !== undefined) stream.rowsPerSecond /= 1000;
  if (stream?.triggerSeconds !== undefined) stream.triggerSeconds /= 1000;
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: {
    input, workers, worker, coordinatorBudget, driverCores, driverHeap, driverOverhead, driverFactor,
    driverMinimumOverhead, driverRequest: kubeDriverRequest, clientPodMiB, amCores, amHeap, amOverhead,
    executorCores, executorRequest, executorHeap, executorOverhead, executorFactor, executorMinimumOverhead,
    offHeap, pythonMemory, yarnCpu, yarnMemory, shuffleMiB, targetMiB, instances, stream, queue,
  } };
}

export type RequestResult = ExecutorMemory & { request: Resources; issues: Issue[]; unknownRules: string[] };

export function defaultOverheadFactor(input: DimensionInput): number {
  return input.manager === 'kubernetes' && input.language === 'pyspark' ? 0.4 : 0.1;
}

export function effectiveRequest(config: NormalizedSizingInput, role: 'executor' | 'driver' | 'am', heapMiB: number): RequestResult {
  const executor = role === 'executor';
  const am = role === 'am';
  const factor = am ? 0.1 : (executor ? config.executorFactor : config.driverFactor) ?? defaultOverheadFactor(config.input);
  const explicit = am ? config.amOverhead : executor ? config.executorOverhead : config.driverOverhead;
  const minimum = sparkVersionInfo(config.input.version).supportsMinOverhead && !am
    ? (executor ? config.executorMinimumOverhead : config.driverMinimumOverhead) ?? 384 : 384;
  const overheadMiB = explicit ?? Math.max(minimum, Math.floor(heapMiB * factor));
  const offHeapMiB = executor ? config.offHeap : 0;
  const pythonMiB = executor ? config.pythonMemory : 0;
  const totalMiB = heapMiB + overheadMiB + offHeapMiB + pythonMiB;
  const issues: Issue[] = [];
  const unknownRules: string[] = [];
  let request = resources(executor ? config.executorRequest : am ? config.amCores * 1000 : (config.driverRequest ?? config.driverCores * 1000), totalMiB);

  if (config.input.manager === 'yarn') {
    const normalize = (value: number, rule: Rule, dimension: 'vcores' | 'memoria') => {
      if (rule.min === undefined) unknownRules.push(`mínimo de ${dimension}`);
      if (rule.step === undefined) unknownRules.push(`incremento de ${dimension}`);
      if (rule.max === undefined) unknownRules.push(`máximo de ${dimension}`);
      const step = rule.step ?? 1;
      const effective = Math.ceil(Math.max(value, rule.min ?? 0) / step) * step;
      if (rule.max !== undefined && effective > rule.max) {
        issues.push(issue(dimension === 'memoria' ? 'scheduler-max-memory' : 'scheduler-max-cpu', 'error',
          `La solicitud de ${dimension} de ${role === 'am' ? 'ApplicationMaster' : role} supera el máximo YARN (${effective} > ${rule.max}).`));
      }
      return effective;
    };
    request = resources(normalize(request.cpuMillis / 1000, config.yarnCpu, 'vcores') * 1000, normalize(totalMiB, config.yarnMemory, 'memoria'));
  }
  return { request, heapMiB, overheadMiB, offHeapMiB, pythonMiB, totalMiB, issues, unknownRules };
}

type PlacementResult = { placement?: Placement; coordinatorRequest?: Resources; issues: Issue[]; unknownRules: string[] };

export function resolvePlacement(config: NormalizedSizingInput): PlacementResult {
  const { input, coordinatorBudget } = config;
  const selected = input.placement;
  const canBeExternal = input.manager === 'kubernetes' && input.mode === 'client';
  if (selected === 'external') {
    return canBeExternal ? { placement: { kind: 'external' }, issues: [], unknownRules: [] }
      : { issues: [issue('invalid-placement', 'error', 'Este coordinador requiere un nodo compartido o dedicado.', 'placement')], unknownRules: [] };
  }
  if (selected === 'accounted' && coordinatorBudget) {
    if (input.manager === 'kubernetes') {
      return { placement: { kind: 'accounted', remaining: coordinatorBudget }, issues: [], unknownRules: [] };
    }
    const isAm = input.mode === 'client';
    const { request, issues, unknownRules } = effectiveRequest(config, isAm ? 'am' : 'driver', isAm ? config.amHeap : config.driverHeap);
    return { placement: { kind: 'accounted', remaining: coordinatorBudget }, coordinatorRequest: request, issues, unknownRules };
  }
  if ((selected === 'accounted' || selected === 'dedicated') && !coordinatorBudget) {
    return { issues: [issue('unknown-coordinator-budget', 'warning', 'Indica el presupuesto de CPU y RAM del nodo coordinador.')], unknownRules: [] };
  }

  const am = input.manager === 'yarn' && input.mode === 'client';
  const role = am ? 'am' : 'driver';
  const result = effectiveRequest(config, role, am ? config.amHeap : config.driverHeap);
  let { request } = result;
  if (canBeExternal) {
    if (config.driverRequest === undefined || config.clientPodMiB === undefined) {
      return { issues: [issue('unknown-driver-pod', 'warning', 'Indica los requests efectivos de CPU y RAM del pod existente del driver.')], unknownRules: [] };
    }
    request = resources(config.driverRequest, config.clientPodMiB);
  }
  const placement: Placement = selected === 'dedicated' && coordinatorBudget
    ? { kind: 'dedicated', request, budget: coordinatorBudget } : { kind: 'shared', request };
  return { placement, coordinatorRequest: request, issues: result.issues, unknownRules: result.unknownRules };
}