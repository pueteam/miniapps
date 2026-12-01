export type Manager = 'yarn' | 'kubernetes';
export type Mode = 'client' | 'cluster';
export type Language = 'jvm' | 'pyspark';
export type PlacementKind = 'shared' | 'dedicated' | 'accounted' | 'external';
export type BudgetKind = 'available' | 'total' | 'vm';
export type Numeric = number | string;
export type SparkVersion = '2.4.8' | '3.3.2' | '3.4.4' | '3.5.7' | '4.0.4';

export interface Resources {
  cpuMillis: number;
  memoryMiB: number;
}

export function resources(cpuMillis: number, memoryMiB: number): Resources {
  return { cpuMillis, memoryMiB };
}

export type Placement =
  | { kind: 'shared'; request: Resources }
  | { kind: 'dedicated'; request: Resources; budget: Resources }
  | { kind: 'accounted'; remaining: Resources }
  | { kind: 'external' };

export interface DimensionInput {
  version?: SparkVersion;
  maxWorkers?: Numeric;
  workload?: 'batch' | 'streaming';
  streamRowsPerSecond?: Numeric;
  streamTriggerSeconds?: Numeric;
  streamBytesPerRow?: Numeric;
  engine?: 'spark' | 'gluten';
  platform?: 'oss' | 'dataproc' | 'emr';
  executorMinimumOverhead?: Numeric;
  driverMinimumOverhead?: Numeric;
  manager: Manager;
  mode: Mode;
  language: Language;
  budget: BudgetKind;
  placement: PlacementKind;
  workers: Numeric;
  workerCpu: Numeric;
  workerGiB: Numeric;
  reserveCpu: Numeric;
  reserveMiB: Numeric;
  coordinatorCpu: Numeric;
  coordinatorGiB: Numeric;
  driverCores: Numeric;
  driverHeap: Numeric;
  driverOverhead: Numeric;
  driverFactor: Numeric;
  driverRequest: Numeric;
  clientPodMiB: Numeric;
  amCores: Numeric;
  amHeap: Numeric;
  amOverhead: Numeric;
  executorCores: Numeric;
  executorRequest: Numeric;
  executorHeap: Numeric;
  executorOverhead: Numeric;
  executorFactor: Numeric;
  offHeap: Numeric;
  pythonMemory: Numeric;
  memoryMin: Numeric;
  memoryStep: Numeric;
  memoryMax: Numeric;
  cpuMin: Numeric;
  cpuStep: Numeric;
  cpuMax: Numeric;
  shuffleGiB: Numeric;
  targetMiB: Numeric;
  instances: Numeric;
  acceptedEstimate: boolean;
  allocation: 'static' | 'dynamic';
  dynamicMin: Numeric;
  dynamicInitial: Numeric;
  dynamicMax: Numeric;
  preservation: 'tracking' | 'ess';
  essConfirmed: boolean;
  queueName?: string;
  queueMemMiB?: Numeric;
  queueCpu?: Numeric;
  queueMaxMemMiB?: Numeric;
  queueMaxCpu?: Numeric;
  queueUserLimitFactor?: Numeric;
  queueMinUserPct?: Numeric;
  queueAmMaxMemMiB?: Numeric;
  queueAmMaxCpu?: Numeric;
  queuePreemption?: boolean;
}

export interface Issue {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  field?: keyof DimensionInput;
}

export type ResultStatus = 'fits' | 'no-fit' | 'indeterminate';
export type Source = 'spark-official' | 'cluster-bound' | 'heuristic' | 'manual';

export interface SparkProperty {
  key: string;
  value: string;
  source: Source;
  rationale: string;
}

export interface ExecutorMemory {
  heapMiB: number;
  overheadMiB: number;
  offHeapMiB: number;
  pythonMiB: number;
  totalMiB: number;
}
