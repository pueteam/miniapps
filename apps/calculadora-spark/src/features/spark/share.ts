import { defaults, sparkVersions } from './resources';
import type { DimensionInput } from './types';

const numericFields = [
  'workers', 'workerCpu', 'workerGiB', 'reserveCpu', 'reserveMiB', 'coordinatorCpu', 'coordinatorGiB',
  'driverCores', 'driverHeap', 'driverOverhead', 'driverFactor', 'driverMinimumOverhead', 'driverRequest', 'clientPodMiB',
  'amCores', 'amHeap', 'amOverhead', 'executorCores', 'executorRequest', 'executorHeap',
  'executorOverhead', 'executorFactor', 'executorMinimumOverhead', 'offHeap', 'pythonMemory', 'memoryMin', 'memoryStep', 'memoryMax',
  'cpuMin', 'cpuStep', 'cpuMax', 'shuffleGiB', 'targetMiB', 'instances',
  'dynamicMin', 'dynamicInitial', 'dynamicMax', 'maxWorkers', 'streamRowsPerSecond', 'streamTriggerSeconds', 'streamBytesPerRow',
] as const satisfies readonly (keyof DimensionInput)[];

const options = {
  manager: ['yarn', 'kubernetes'],
  mode: ['client', 'cluster'],
  language: ['jvm', 'pyspark'],
  budget: ['available', 'total', 'vm'],
  placement: ['shared', 'dedicated', 'accounted', 'external'],
  allocation: ['static', 'dynamic'],
  preservation: ['tracking', 'ess'],
  version: sparkVersions,
  platform: ['oss', 'dataproc', 'emr'],
  workload: ['batch', 'streaming'],
  engine: ['spark', 'gluten'],
} as const;

type NumericKey = typeof numericFields[number];
const numericValue = (key: NumericKey, value: string) =>
  (key === 'driverRequest' || key === 'executorRequest' ? /^\d+m$|^-?\d+(?:[.,]\d+)?$/ : /^-?\d+(?:[.,]\d+)?$/).test(value)
  && value.length <= 30;

export type SharedSizingFields = Partial<DimensionInput>;

export function makeSizingUrl(base: URL, input: DimensionInput): URL {
  const url = new URL(base.pathname, base.origin);
  url.searchParams.set('v', '1');
  for (const key of numericFields) {
    const value = String(input[key] ?? '');
    if (value === String(defaults[key] ?? '')) continue;
    if (value === '' || numericValue(key, value)) url.searchParams.set(key, value);
    else url.searchParams.set(key, '-');
  }
  for (const [key, values] of Object.entries(options) as [keyof typeof options, readonly string[]][]) {
    const value = input[key];
    if (value !== undefined && value !== defaults[key] && values.includes(value)) url.searchParams.set(key, value);
  }
  return url;
}

export function readSizingUrl(url: URL): { fields: SharedSizingFields; invalidOption: boolean; unknownVersion: boolean } {
  const fields: SharedSizingFields = {};
  const search = url.searchParams;
  if (!search.has('v')) return { fields, invalidOption: false, unknownVersion: false };
  if (search.get('v') !== '1') return { fields, invalidOption: false, unknownVersion: true };
  for (const key of numericFields) {
    const value = search.get(key);
    if (value !== null) fields[key] = value === '' || numericValue(key, value) ? value : '-';
  }
  let invalidOption = false;
  for (const [key, values] of Object.entries(options) as [keyof typeof options, readonly string[]][]) {
    const value = search.get(key);
    if (value === null) continue;
    if (values.includes(value)) Object.assign(fields, { [key]: value });
    else invalidOption = true;
  }
  return { fields, invalidOption, unknownVersion: false };
}
