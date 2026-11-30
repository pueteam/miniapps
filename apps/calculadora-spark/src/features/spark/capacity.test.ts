import { expect, test } from 'vitest';
import { evaluateClusterFit } from './capacity';
import { resources } from './types';

test('returns zero and both limiting resources after placing the driver', () => {
  const result = evaluateClusterFit({
    workers: 1, worker: resources(4000, 8192), executor: resources(3000, 7168),
    placement: { kind: 'shared', request: resources(2000, 3642) },
  });
  expect(result.capacity).toBe(0);
  expect(result.limitingResources).toEqual(['cpu', 'memory']);
});

test('accounts for the shared or dedicated coordinator budget', () => {
  const base = { workers: 2, worker: resources(17000, 131072), executor: resources(3000, 24117) };
  const request = resources(4000, 22107);
  const shared = evaluateClusterFit({ ...base, placement: { kind: 'shared', request } });
  expect(shared.capacity).toBe(9);
  expect(shared.nodeGroups.map((group) => group.executorCapacity)).toEqual([4, 5]);
  expect(evaluateClusterFit({ ...base, placement: { kind: 'dedicated', request, budget: resources(4000, 24000) } }).capacity).toBe(10);
  expect(evaluateClusterFit({ ...base, placement: { kind: 'dedicated', request, budget: resources(4000, 20000) } }).coordinatorFits).toBe(false);
});
