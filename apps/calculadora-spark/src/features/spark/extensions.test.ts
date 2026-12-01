import { describe, expect, test } from 'vitest';
import { auditSparkDefaults } from './audit';
import { renderExports } from './export';
import { auditMetrics } from './metrics';
import { defaults } from './resources';
import { dimension } from './sizing';
import { readSubmit } from './submit';
import { makeSizingUrl, readSizingUrl } from './share';

describe('audit of literal spark-submit commands', () => {
  test('honours explicit launch flags over --conf and stops at application arguments', () => {
    const text = [
      '# Generated launch command',
      "spark-submit --master 'k8s://https://cluster' --deploy-mode cluster \\",
      "  --executor-memory=4g --conf 'spark.executor.memory=2g' job.py --executor-memory 99g",
    ].join('\n');
    const audit = auditSparkDefaults({ cluster: defaults, text, format: 'submit', assumeDefaults: true });
    expect(audit.fitStatus).toBe('fits');
    expect(audit.properties).toContainEqual(expect.objectContaining({ key: 'spark.executor.memory', value: '4096', source: 'command' }));
  });

  test('does not resolve external property files or accept shell expressions', () => {
    const audit = auditSparkDefaults({ cluster: defaults, format: 'submit', assumeDefaults: true,
      text: 'spark-submit --properties-file settings.conf job.py' });
    expect(audit.fitStatus).toBe('indeterminate');
    expect(audit.issues).toContainEqual(expect.objectContaining({ code: 'external-submit-properties' }));
    expect(readSubmit('spark-submit --executor-memory "$(program)" job.py').error).toBeTruthy();
    expect(readSubmit('spark-submit --executor-memory 4g').error).toBeTruthy();
  });
});

test('generates Spark Operator resources only for a valid Kubernetes cluster deployment', () => {
  const input = { ...defaults, allocation: 'dynamic' as const, version: '4.0.4' as const, executorRequest: '2500m' };
  const yaml = renderExports(input, dimension(input))?.operator;
  expect(yaml).toContain('apiVersion: sparkoperator.k8s.io/v1beta2');
  expect(yaml).toContain('sparkVersion: "4.0.4"');
  expect(yaml).toContain('coreRequest: "2500m"');
  expect(yaml).toContain('dynamicAllocation:\n    enabled: true');
  expect(yaml).not.toContain('    instances:');
  const client = { ...input, mode: 'client' as const, placement: 'external' as const };
  expect(renderExports(client, dimension(client))?.operator).toBeUndefined();
  expect(renderExports(defaults, dimension(defaults))?.operator).toContain('    instances:');
});

test('distinguishes Spark 4 minimum overhead from Spark 3 and explicit overhead', () => {
  const input = { ...defaults, version: '4.0.4' as const, executorHeap: 1024, executorMinimumOverhead: 900 };
  expect(dimension(input).memory?.overheadMiB).toBe(900);
  expect(dimension({ ...input, version: '3.4.4' }).memory?.overheadMiB).toBe(409);
  expect(dimension({ ...input, executorOverhead: 512 }).memory?.overheadMiB).toBe(512);
});

test('plans autoscaling with the same executor resources at both ends', () => {
  const input = { ...defaults, workers: 2, maxWorkers: 5 };
  const result = dimension(input);
  expect(result.workerRange).toEqual({ min: 2, max: 5, minCapacity: 7, maxCapacity: 19 });
  expect(result.properties).toContainEqual(expect.objectContaining({ key: 'spark.executor.instances', value: '7' }));
  expect(dimension({ ...input, allocation: 'dynamic', dynamicInitial: 8 }).exportable).toBe(false);
  expect(dimension({ ...input, maxWorkers: 1 }).exportable).toBe(false);
});

test('treats managed defaults and native runtimes conservatively', () => {
  expect(dimension({ ...defaults, platform: 'emr' }).exportable).toBe(false);
  expect(auditSparkDefaults({ cluster: { ...defaults, manager: 'yarn', platform: 'dataproc' }, text: '', assumeDefaults: true }).fitStatus).toBe('indeterminate');
  expect(dimension({ ...defaults, engine: 'gluten' }).exportable).toBe(false);
  const native = dimension({ ...defaults, engine: 'gluten', offHeap: 1024 });
  expect(native.memory?.offHeapMiB).toBe(1024);
  expect(native.properties).toContainEqual(expect.objectContaining({ key: 'spark.plugins', value: 'org.apache.gluten.GlutenPlugin' }));
});

test('distinguishes observed streaming throughput and batch-stage spill', () => {
  const stream = auditMetrics(JSON.stringify({ batchId: 1, numInputRows: 100, durationMs: { triggerExecution: 450 },
    inputRowsPerSecond: 100, processedRowsPerSecond: 75, stateOperators: [{ memoryUsedBytes: 1048576 }] }));
  expect(stream.observations).toContainEqual({ label: 'Máximo tiempo de trigger', value: '450 ms (1/1 muestras)' });
  expect(stream.findings[0]).toContain('tasa de entrada superó');
  expect(auditMetrics('[{"stageId":1,"diskBytesSpilled":1048576}]').findings[0]).toContain('spill a disco');
  expect(() => auditMetrics('[{"stageId":1}]')).toThrow(/progreso de Structured Streaming/);
});

test('projects input volume per micro-batch independently of shuffle and export properties', () => {
  const result = dimension({ ...defaults, workload: 'streaming', streamRowsPerSecond: '12,5',
    streamTriggerSeconds: 2, streamBytesPerRow: 1024 });
  expect(result.microBatch).toEqual({ rows: 25, mib: 25 / 1024 });
  expect(result.shuffle).toBeUndefined();
  expect(result.properties).toEqual(dimension(defaults).properties);
  expect(dimension({ ...defaults, workload: 'streaming', streamTriggerSeconds: 0 }).exportable).toBe(false);
});

test('shares new sizing inputs and still resolves existing links', () => {
  const url = makeSizingUrl(new URL('https://example.test/miniapps/calculadora-spark/'), {
    ...defaults, maxWorkers: 8, version: '4.0.4', engine: 'gluten', workload: 'streaming',
  });
  expect(readSizingUrl(url).fields).toMatchObject({ maxWorkers: '8', version: '4.0.4', engine: 'gluten', workload: 'streaming' });
  expect(readSizingUrl(new URL('?v=1&workers=3', url)).fields).toEqual({ workers: '3' });
});

test('omits YARN shuffle service flag on Kubernetes dynamic allocation and Operator YAML', () => {
  const input = { ...defaults, allocation: 'dynamic' as const };
  const output = renderExports(input, dimension(input));
  expect(output?.defaults).not.toContain('spark.shuffle.service.enabled');
  expect(output?.operator).not.toContain('spark.shuffle.service.enabled');
});

test('Spark 3.3.2 defaults shuffleTracking to false during audit and captures --queue from submit', () => {
  const audit = auditSparkDefaults({
    cluster: { ...defaults, version: '3.3.2', manager: 'yarn', mode: 'cluster', placement: 'shared' },
    format: 'submit',
    assumeDefaults: true,
    text: 'spark-submit --master yarn --deploy-mode cluster --queue root.etl --executor-memory 4g --conf spark.dynamicAllocation.enabled=true job.py',
  });
  expect(audit.shuffleStatus).toBe('invalid');
  expect(audit.properties).toContainEqual(expect.objectContaining({ key: 'spark.yarn.queue', value: 'root.etl', source: 'command' }));
});

test('does not attach Gluten plugin properties when capacity fit fails and detects high GC in stage metrics', () => {
  const failed = dimension({ ...defaults, engine: 'gluten', offHeap: 1024, executorHeap: 100_000 });
  expect(failed.status).toBe('no-fit');
  expect(failed.properties).toEqual([]);

  const report = auditMetrics(JSON.stringify([
    { stageId: 1, executorRunTime: 10_000, jvmGcTime: 1_500, shuffleWriteBytes: 2_097_152 },
  ]));
  expect(report.observations).toContainEqual(expect.objectContaining({ label: 'Máximo tiempo de GC por etapa' }));
  expect(report.observations).toContainEqual(expect.objectContaining({ label: 'Máxima escritura de shuffle por etapa' }));
  expect(report.findings[0]).toContain('GC superó el 10 %');
});

test('warns about stateful checkpoint immutability when streaming defines shuffle partitions', () => {
  const result = dimension({ ...defaults, workload: 'streaming', shuffleGiB: 16 });
  expect(result.issues).toContainEqual(expect.objectContaining({ code: 'streaming-shuffle-checkpoint' }));
});

describe('Spark 2.4.8 profile', () => {
  test('requires ESS on YARN, omits shuffle tracking, and blocks Kubernetes dynamic allocation', () => {
    const yarnBase = {
      ...defaults,
      version: '2.4.8' as const,
      manager: 'yarn' as const,
      allocation: 'dynamic' as const,
      acceptedEstimate: true,
    };

    const withTracking = dimension({ ...yarnBase, preservation: 'tracking' });
    expect(withTracking.exportable).toBe(false);
    expect(withTracking.issues).toContainEqual(expect.objectContaining({
      code: 'unsupported-shuffle-tracking',
      severity: 'error',
    }));

    const withEss = dimension({ ...yarnBase, preservation: 'ess', essConfirmed: true });
    expect(withEss.status).toBe('fits');
    const exported = renderExports({ ...yarnBase, preservation: 'ess', essConfirmed: true }, withEss);
    expect(exported?.defaults).toContain('spark.shuffle.service.enabled=true');
    expect(exported?.defaults).not.toContain('spark.dynamicAllocation.shuffleTracking.enabled');

    const k8sDynamic = dimension({
      ...defaults,
      version: '2.4.8',
      manager: 'kubernetes',
      allocation: 'dynamic',
    });
    expect(k8sDynamic.exportable).toBe(false);
    expect(k8sDynamic.issues).toContainEqual(expect.objectContaining({
      code: 'unsupported-k8s-dynamic',
      severity: 'error',
    }));
  });

  test('ignores YARN overhead factors and accepts legacy overhead aliases during audit', () => {
    const yarn24 = {
      ...defaults,
      version: '2.4.8' as const,
      manager: 'yarn' as const,
      acceptedEstimate: true,
    };
    expect(dimension({ ...yarn24, executorHeap: 4096, executorFactor: 0.5 }).memory?.overheadMiB).toBe(409);

    const audited24 = auditSparkDefaults({
      cluster: { ...yarn24, mode: 'cluster', placement: 'shared' },
      assumeDefaults: false,
      text: [
        'spark.driver.cores 1',
        'spark.driver.memory 2g',
        'spark.yarn.driver.memoryOverhead 512',
        'spark.executor.cores 4',
        'spark.executor.memory 4g',
        'spark.yarn.executor.memoryOverhead 1024',
        'spark.memory.offHeap.enabled false',
        'spark.executor.pyspark.memory 0',
        'spark.dynamicAllocation.enabled false',
        'spark.executor.instances 2',
      ].join('\n'),
    });
    expect(audited24.fitStatus).toBe('fits');
    expect(audited24.issues).toContainEqual(expect.objectContaining({
      code: 'deprecated-yarn-overhead',
      severity: 'info',
    }));

    const audited35 = auditSparkDefaults({
      cluster: { ...defaults, version: '3.5.7', manager: 'yarn', acceptedEstimate: true },
      assumeDefaults: true,
      text: 'spark.executor.memory 4g\nspark.yarn.executor.memoryOverhead 1024\nspark.executor.instances 2',
    });
    expect(audited35.issues).toContainEqual(expect.objectContaining({
      code: 'removed-yarn-overhead',
      severity: 'warning',
    }));
  });

  test('shares the version and rejects Gluten', () => {
    const url = makeSizingUrl(new URL('https://example.test/miniapps/calculadora-spark/'), {
      ...defaults,
      version: '2.4.8',
    });
    expect(readSizingUrl(url).fields.version).toBe('2.4.8');
    expect(dimension({ ...defaults, version: '2.4.8', engine: 'gluten', offHeap: 1024 }).exportable).toBe(false);
  });
});