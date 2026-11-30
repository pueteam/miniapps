import { expect, test } from 'vitest';
import { auditSparkDefaults, parseSparkDefaults } from './audit';
import { defaults } from './resources';

const cluster = { ...defaults, mode: 'client', placement: 'external', workers: 3, workerCpu: 16 } as const;
const policy = [
  'spark.executor.cores 4',
  'spark.executor.memory=1g',
  'spark.dynamicAllocation.enabled true',
  'spark.dynamicAllocation.minExecutors 0',
  'spark.dynamicAllocation.initialExecutors 2',
].join('\n');

test('warns about an explicit max above capacity without rejecting a viable start', () => {
  const result = auditSparkDefaults({ cluster, text: policy + '\nspark.dynamicAllocation.maxExecutors 20', assumeDefaults: true });
  expect(result).toMatchObject({ fitStatus: 'fits', capacity: 12, effectiveInitial: 2 });
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'audit-max-over-capacity', severity: 'warning' }));
});

test('reports instances overriding the initial count and exceeding max', () => {
  const result = auditSparkDefaults({ cluster, text: policy + '\nspark.dynamicAllocation.maxExecutors 10\nspark.executor.instances 11', assumeDefaults: true });
  expect(result.effectiveInitial).toBe(11);
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'audit-initial-over-max', severity: 'error' }));
});

test('shows provable policy errors even when executor memory is unresolved', () => {
  const result = auditSparkDefaults({ cluster, text: policy.replace('spark.executor.memory=1g', '') + '\nspark.dynamicAllocation.maxExecutors 1' });
  expect(result.fitStatus).toBe('indeterminate');
  expect(result.properties).toContainEqual(expect.objectContaining({ key: 'spark.executor.memory', source: 'unknown' }));
  expect(result.issues.some((item) => item.code === 'audit-initial-over-max')).toBe(true);
});

test('unknown ESS operation makes shuffle preservation indeterminate', () => {
  const result = auditSparkDefaults({ cluster: { ...cluster, manager: 'yarn', mode: 'cluster', placement: 'shared' },
    text: policy + '\nspark.shuffle.service.enabled true\nspark.dynamicAllocation.shuffleTracking.enabled false', assumeDefaults: true });
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'audit-ess-unknown', severity: 'warning' }));
});

test('parses supported last values and never returns unknown values', () => {
  const text = '# Example\nspark.executor.memory 1g\nspark.executor.memory: 512m\ncustom.secret <img src=x>private';
  expect(parseSparkDefaults(text).entries).toEqual({ 'spark.executor.memory': { value: '512m', line: 3 } });
  expect(JSON.stringify(auditSparkDefaults({ cluster, text }))).not.toContain('private');
});

test('leaves the dynamic policy indeterminate when the file omits its effective limits', () => {
  const text = 'spark.executor.memory 1g\nspark.executor.cores 1\nspark.executor.memoryOverhead 384m\nspark.memory.offHeap.enabled false\nspark.dynamicAllocation.enabled true\nspark.dynamicAllocation.shuffleTracking.enabled true';
  const result = auditSparkDefaults({ cluster: { ...cluster, language: 'jvm', workers: 1, workerCpu: 1 }, text });
  expect(result).toMatchObject({ fitStatus: 'fits', capacity: 1, policyStatus: 'indeterminate' });
  expect(result.properties).toContainEqual(expect.objectContaining({ key: 'spark.dynamicAllocation.maxExecutors', source: 'unknown' }));
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'audit-policy-unresolved' }));
});

test('normalizes the documented long byte suffix and validates only the last definition', () => {
  const text = 'spark.executor.memory=\n' + policy.replace('1g', '1gb');
  const result = auditSparkDefaults({ cluster, text, assumeDefaults: true });
  expect(result.fitStatus).toBe('fits');
  expect(result.properties).toContainEqual(expect.objectContaining({ key: 'spark.executor.memory', value: '1024' }));
  expect(result.issues.some((item) => item.severity === 'error')).toBe(false);
});
