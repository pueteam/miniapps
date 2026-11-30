import { expect, test } from 'vitest';
import { defaults } from './resources';
import { dimension } from './sizing';

test('automatically reduces only an automatic heap after placing the coordinator', () => {
  const input = { ...defaults, workers: 1, workerCpu: 8, workerGiB: 8, driverCores: 2,
    driverHeap: 4736, driverOverhead: 384, executorCores: 4, executorOverhead: 384 };
  const automatic = dimension(input);
  expect(automatic.fit?.capacity).toBe(1);
  expect(automatic.memory?.heapMiB).toBe(2688);
  expect(automatic.issues.map((issue) => issue.code)).toContain('reduced-heap');
  const manual = dimension({ ...input, executorHeap: 3712 });
  expect(manual.status).toBe('no-fit');
  expect(manual.memory?.heapMiB).toBe(3712);
});

test('YARN requires acceptance of unknown scheduler limits before export', () => {
  const input = { ...defaults, manager: 'yarn' } as const;
  expect(dimension(input).exportable).toBe(false);
  expect(dimension({ ...input, acceptedEstimate: true })).toMatchObject({ status: 'fits', estimated: true, exportable: true });
  expect(dimension({ ...input, acceptedEstimate: true, executorHeap: 1500, memoryMax: 1000 }).exportable).toBe(false);
});

test('an already accounted driver is not subtracted again', () => {
  const result = dimension({ ...defaults, workers: 1, workerCpu: 8, workerGiB: 8, placement: 'accounted',
    coordinatorCpu: 6, coordinatorGiB: 3, executorCores: 4, executorHeap: 2688, executorOverhead: 384 });
  expect(result.fit?.capacity).toBe(1);
});

test('a YARN coordinator already subtracted from a worker still has to fit the scheduler limits', () => {
  const result = dimension({ ...defaults, manager: 'yarn', placement: 'accounted', coordinatorCpu: 8,
    coordinatorGiB: 16, driverHeap: 32000, memoryMax: 8192, cpuMax: 16, acceptedEstimate: true });
  expect(result).toMatchObject({ status: 'no-fit', exportable: false });
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'scheduler-max-memory' }));
});

test('Kubernetes placement uses effective requests while Spark retains its executor cores', () => {
  const result = dimension({ ...defaults, mode: 'client', placement: 'external', workers: 1,
    workerCpu: 16, executorCores: 4, executorRequest: '2', executorHeap: 1024 });
  expect(result.fit?.capacity).toBe(8);
  expect(result.properties.find((item) => item.key === 'spark.executor.cores')?.value).toBe('4');
});
