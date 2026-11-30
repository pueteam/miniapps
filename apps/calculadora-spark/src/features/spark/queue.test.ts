import { expect, test } from 'vitest';
import { auditSparkDefaults } from './audit';
import { renderExports } from './export';
import { parseYarnQueueText } from './queue';
import { defaults } from './resources';
import { makeSizingUrl } from './share';
import { dimension } from './sizing';

const sampleEtlQueueDump = `### root.etl
Configured Capacity:\t<memory:0, vCores:0>
Configured Max Capacity:\tunlimited
Effective Capacity:\t<memory:34000, vCores:20> (40.0%)
Effective Max Capacity:\t<memory:68000, vCores:40> (80.0%)
Max Application Master Resources:\t<memory:34816, vCores:1>
Max Application Master Resources Per User:\t<memory:26624, vCores:1>
Configured Minimum User Limit Percent:\t100.0%
Configured User Limit Factor:\t1.5
Preemption:\tenabled
Intra-queue Preemption:\tdisabled`;

const clusterBase = {
  ...defaults,
  version: '3.3.2' as const,
  manager: 'yarn' as const,
  mode: 'cluster' as const,
  placement: 'shared' as const,
  workers: 7,
  workerCpu: 32,
  workerGiB: 54,
  driverCores: 1,
  driverHeap: 2048,
  driverOverhead: 384,
  executorCores: 4,
  executorHeap: 6144,
  executorOverhead: 1024,
  cpuMin: 1,
  cpuStep: 1,
  cpuMax: 32,
  memoryMin: 1024,
  memoryStep: 1024,
  memoryMax: 55296,
};

test('parses standard Cloudera/YARN CapacityScheduler dump without confusing intra-queue preemption', () => {
  const parsed = parseYarnQueueText(sampleEtlQueueDump);
  expect(parsed.found).toBe(10);
  expect(parsed.fields).toEqual({
    queueName: 'root.etl',
    queueMemMiB: '34000',
    queueCpu: '20',
    queueMaxMemMiB: '68000',
    queueMaxCpu: '40',
    queueAmMaxMemMiB: '26624',
    queueAmMaxCpu: '1',
    queueUserLimitFactor: '1.5',
    queueMinUserPct: '100',
    queuePreemption: true,
  });
});

test('root.analytics with ULF=1.0 caps a single user at effective capacity (18 executors, not 49 physical)', () => {
  const result = dimension({
    ...clusterBase,
    queueName: 'root.analytics',
    queueMemMiB: 135000,
    queueCpu: 80,
    queueMaxMemMiB: 212000,
    queueMaxCpu: 120,
    queueUserLimitFactor: 1.0,
    queueMinUserPct: 100,
    queueAmMaxMemMiB: 68608,
    queueAmMaxCpu: 1,
    queuePreemption: true,
  });

  expect(result.status).toBe('fits');
  expect(result.queue?.nodeCapacity).toBe(49);
  expect(result.queue?.guaranteedCapacity).toBe(18);
  expect(result.queue?.burstCapacity).toBe(18);
  expect(result.properties).toContainEqual(expect.objectContaining({ key: 'spark.executor.instances', value: '18' }));
  expect(result.properties).toContainEqual(expect.objectContaining({ key: 'spark.yarn.queue', value: 'root.analytics' }));
});

test('root.etl with ULF=1.5 separates guaranteed (23) from burst (34) and exports --queue cleanly', () => {
  const input = {
    ...clusterBase,
    queueName: 'root.etl',
    queueMemMiB: 174000,
    queueCpu: 100,
    queueMaxMemMiB: 250000,
    queueMaxCpu: 140,
    queueUserLimitFactor: 1.5,
    queueMinUserPct: 100,
    queueAmMaxMemMiB: 125952,
    queueAmMaxCpu: 1,
    queuePreemption: true,
  };

  const safeStatic = dimension(input);
  expect(safeStatic.queue).toMatchObject({ nodeCapacity: 49, guaranteedCapacity: 23, burstCapacity: 34 });
  expect(safeStatic.properties).toContainEqual(expect.objectContaining({ key: 'spark.executor.instances', value: '23' }));

  const exported = renderExports(input, safeStatic);
  expect(exported?.defaults).toContain('spark.yarn.queue=root.etl');
  expect(exported?.submit).toContain("--queue 'root.etl'");
  expect(exported?.submit).not.toContain("--conf 'spark.yarn.queue=");

  const burstStatic = dimension({ ...input, instances: 30 });
  expect(burstStatic.status).toBe('fits');
  expect(burstStatic.issues).toContainEqual(expect.objectContaining({ code: 'queue-preemption-risk', severity: 'warning' }));

  expect(dimension({ ...input, instances: 35 }).status).toBe('no-fit');

  const dynamic = dimension({ ...input, allocation: 'dynamic', preservation: 'ess', essConfirmed: true });
  expect(dynamic.status).toBe('fits');
  expect(dynamic.properties).toContainEqual(expect.objectContaining({ key: 'spark.dynamicAllocation.maxExecutors', value: '34' }));
});

test('enforces AM memory limit, warns on AM vCores > 1, and excludes private queue names from shared URLs', () => {
  const devParsed = parseYarnQueueText(sampleEtlQueueDump).fields;
  const devBase = { ...clusterBase, workers: 3, workerCpu: 18, workerGiB: 28, memoryMax: 28672, cpuMax: 18, ...devParsed };

  const amTooBig = dimension({ ...devBase, driverHeap: 26000, driverOverhead: 1024 });
  expect(amTooBig.status).toBe('no-fit');
  expect(amTooBig.exportable).toBe(false);
  expect(amTooBig.issues).toContainEqual(expect.objectContaining({ code: 'queue-am-memory', severity: 'error' }));

  const amTwoCores = dimension({ ...devBase, driverCores: 2 });
  expect(amTwoCores.issues).toContainEqual(expect.objectContaining({ code: 'queue-am-vcores', severity: 'warning' }));

  const sharedUrl = makeSizingUrl(new URL('https://example.test/miniapps/calculadora-spark/'), devBase);
  expect(sharedUrl.search).not.toContain('etl');
  expect(sharedUrl.search).not.toContain('queue');

  const audited = auditSparkDefaults({
    cluster: devBase,
    format: 'submit',
    assumeDefaults: true,
    text: 'spark-submit --master yarn --deploy-mode cluster --queue root.default --executor-cores 4 --executor-memory 4g --num-executors 5 job.py',
  });
  expect(audited.issues).toContainEqual(expect.objectContaining({ code: 'audit-queue-mismatch', severity: 'warning' }));
});