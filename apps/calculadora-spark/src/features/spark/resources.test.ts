import { expect, test } from 'vitest';
import { defaults, effectiveRequest, normalizeSizingInput, resolvePlacement } from './resources';
import type { DimensionInput } from './types';

function normalize(input: Partial<DimensionInput>) {
  const result = normalizeSizingInput({ ...defaults, ...input });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.value;
}

test('assignable resources are retained exactly', () => {
  const result = normalize({ workerCpu: 16, workerGiB: 64 });
  expect(result.worker).toEqual({ cpuMillis: 16000, memoryMiB: 65536 });
});

test('YARN client rounds the ApplicationMaster independently of the driver', () => {
  const input = normalize({ manager: 'yarn', mode: 'client', memoryMin: 1024, memoryStep: 1024 });
  expect(effectiveRequest(input, 'am', 512).totalMiB).toBe(896);
  expect(resolvePlacement(input).placement).toMatchObject({ kind: 'shared', request: { cpuMillis: 1000, memoryMiB: 1024 } });
});

test('a YARN queue limit rejects the normalized request', () => {
  const input = normalize({ manager: 'yarn', memoryStep: 1024, memoryMax: 1800, executorOverhead: 384 });
  const result = effectiveRequest(input, 'executor', 1116);
  expect(result.request.memoryMiB).toBe(2048);
  expect(result.issues.map((issue) => issue.code)).toContain('scheduler-max-memory');
});

test('the Kubernetes CPU request is independent of Spark executor cores', () => {
  const input = normalize({ manager: 'kubernetes', executorCores: 4, executorRequest: '2000m' });
  expect(input.executorCores).toBe(4);
  expect(effectiveRequest(input, 'executor', 1024).request.cpuMillis).toBe(2000);
});

test.each<Partial<DimensionInput>>([{ workers: 0 }, { workerGiB: Infinity }, { manager: 'yarn', workerCpu: 1.5 }, { budget: 'total', workerGiB: 8, reserveMiB: 8193 }])('rejects invalid inputs %o', (input) => {
  expect(normalizeSizingInput({ ...defaults, ...input }).ok).toBe(false);
});
