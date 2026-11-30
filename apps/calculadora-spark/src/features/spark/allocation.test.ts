import { expect, test } from 'vitest';
import { resolveGeneratedAllocation, resolveInitialExecutors } from './allocation';
import { renderExports } from './export';
import { defaults } from './resources';
import { dimension } from './sizing';

test('exports dynamic options and no static instances in either format', () => {
  const input = { ...defaults, mode: 'client', placement: 'external', workers: 3, workerCpu: 16, executorCores: 4,
    allocation: 'dynamic', dynamicMin: 0, dynamicInitial: 2, dynamicMax: 10 } as const;
  const result = dimension(input);
  expect(result.fit?.capacity).toBe(12);
  const output = renderExports(input, result);
  for (const text of [output?.defaults, output?.submit]) {
    expect(text).toContain('spark.dynamicAllocation.enabled=true');
    expect(text).toContain('spark.dynamicAllocation.minExecutors=0');
    expect(text).toContain('spark.dynamicAllocation.initialExecutors=2');
    expect(text).toContain('spark.dynamicAllocation.maxExecutors=10');
    expect(text).toContain('spark.dynamicAllocation.shuffleTracking.enabled=true');
    expect(text).not.toMatch(/--num-executors|spark.executor.instances/);
  }
  const excessive = { ...input, dynamicMax: 13 };
  expect(renderExports(excessive, dimension(excessive))).toBeUndefined();
});

test('rejects zero max and proposes 0, 1 and the capacity by default', () => {
  const input = { ...defaults, allocation: 'dynamic' } as const;
  expect(resolveGeneratedAllocation(input, 12, 'kubernetes')).toMatchObject({ min: 0, initial: 1, max: 12, issues: [] });
  expect(resolveGeneratedAllocation({ ...input, dynamicMax: 0 }, 12, 'kubernetes').issues).toHaveLength(1);
});

test('YARN ESS requires confirmation and disables tracking when selected', () => {
  const input = { ...defaults, allocation: 'dynamic', preservation: 'ess' } as const;
  expect(resolveGeneratedAllocation(input, 12, 'yarn').issues.map((issue) => issue.code)).toContain('unconfirmed-ess');
  const output = resolveGeneratedAllocation({ ...input, essConfirmed: true }, 12, 'yarn');
  expect(output.issues).toEqual([]);
  expect(output.properties).toContainEqual(expect.objectContaining({ key: 'spark.dynamicAllocation.shuffleTracking.enabled', value: 'false' }));
});

test('instances can raise the effective start above the configured initial count', () => {
  expect(resolveInitialExecutors(0, 2, 11)).toBe(11);
});
