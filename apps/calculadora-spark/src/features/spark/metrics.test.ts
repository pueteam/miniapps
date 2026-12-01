import { describe, expect, test } from 'vitest';
import { auditMetrics } from './metrics';

describe('over-provisioning diagnostics', () => {
  test('flags a 20 GiB Spark 2 driver using less than 2 GiB from GC logs', () => {
    const gcLog = [
      '12.345: [GC (Allocation Failure) [PSYoungGen: 524288K->65536K(611840K)] 1823456K->412340K(19922944K), 0.0451230 secs]',
      '45.678: [Full GC (Ergonomics) [PSYoungGen: 65536K->0K(611840K)] [ParOldGen: 1500000K->900000K(19311104K)] 1565536K->900000K(19922944K), [Metaspace: 45000K->45000K(1091584K)], 0.312 secs]',
    ].join('\n');

    const report = auditMetrics(gcLog, { assignedDriverHeapMiB: 20480 });
    expect(report.kind).toBe('gc');
    expect(report.memoryAudit?.[0]).toMatchObject({
      role: 'driver',
      verdict: 'oversized',
      assignedHeapMiB: 20480,
      suggestedHeapMiB: 3072,
    });
    expect(report.findings[0]).toContain('Propuesta orientativa');
  });

  test('parses Java 8 G1GC and Java 11/17 unified GC logs', () => {
    const g1Java8 = '   [Eden: 512.0M(512.0M)->0.0B(512.0M) Survivors: 64.0M->64.0M Heap: 1850.5M(20480.0M)->420.2M(20480.0M)]';
    const first = auditMetrics(g1Java8);
    expect(first.kind).toBe('gc');
    expect(first.memoryAudit?.[0]).toMatchObject({ verdict: 'oversized', assignedHeapMiB: 20480 });

    const java17 = [
      '[12.345s][info][gc,metaspace] GC(14) Metaspace: 45123K->45123K(1091584K)',
      '[12.346s][info][gc] GC(14) Pause Young (Normal) (G1 Evacuation Pause) 1850M->420M(20480M) 15.234ms',
    ].join('\n');
    expect(auditMetrics(java17).memoryAudit?.[0]).toMatchObject({
      verdict: 'oversized',
      peakHeapMiB: 1850,
      retainedHeapMiB: 420,
      assignedHeapMiB: 20480,
    });
  });

  test('extracts SPARK_MEM_AUDIT lines embedded inside INFO logs', () => {
    const report = auditMetrics([
      '26/12/01 10:15:00 INFO DAGScheduler: Job 4 finished',
      'SPARK_MEM_AUDIT {"role":"driver","peakHeapMiB":1420.5,"maxHeapMiB":20480}',
      '26/12/01 10:15:01 INFO SparkContext: Successfully stopped',
    ].join('\n'));
    expect(report.kind).toBe('memory-audit');
    expect(report.memoryAudit?.[0]).toMatchObject({
      role: 'driver',
      verdict: 'oversized',
      peakHeapMiB: 1420.5,
      assignedHeapMiB: 20480,
      suggestedHeapMiB: 2560,
    });
  });

  test('separates oversized driver from balanced executors in Spark 3 allexecutors JSON', () => {
    const gib = 1024 ** 3;
    const report = auditMetrics(JSON.stringify([
      {
        id: 'driver',
        maxMemory: 11.8 * gib,
        memoryMetrics: { totalOnHeapStorageMemory: 11.8 * gib, totalOffHeapStorageMemory: 0 },
        peakMemoryMetrics: { JVMHeapMemory: 1.6 * gib, ProcessTreeJVMRSSMemory: 2.2 * gib },
      },
      {
        id: '1',
        maxMemory: 4.6 * gib,
        memoryMetrics: { totalOnHeapStorageMemory: 4.6 * gib, totalOffHeapStorageMemory: 0 },
        peakMemoryMetrics: { JVMHeapMemory: 5.2 * gib, ProcessTreeJVMRSSMemory: 6.1 * gib },
      },
    ]));
    expect(report.kind).toBe('executors');
    expect(report.memoryAudit).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'driver', verdict: 'oversized' }),
      expect.objectContaining({ role: 'executors', verdict: 'balanced' }),
    ]));
  });

  test('does not misclassify Spark 2 allexecutors without peakMemoryMetrics', () => {
    const report = auditMetrics(JSON.stringify([
      { id: 'driver', memoryUsed: 0, maxMemory: 12_000_000_000 },
      { id: '1', memoryUsed: 50_000_000, maxMemory: 4_000_000_000 },
    ]), { version: '2.4.8' });
    expect(report.kind).toBe('executors');
    expect(report.memoryAudit?.every((entry) => entry.verdict === 'unknown')).toBe(true);
    expect(report.findings[0]).toContain('peakMemoryMetrics');
  });
});
