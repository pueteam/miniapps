import type { SparkVersion } from './types';

export interface Observation {
  label: string;
  value: string;
}

export type SizingVerdict = 'oversized' | 'balanced' | 'tight' | 'unknown';

export interface MemoryAuditEntry {
  role: 'driver' | 'executors';
  count: number;
  peakHeapMiB?: number;
  retainedHeapMiB?: number;
  peakRssMiB?: number;
  assignedHeapMiB?: number;
  assignedEstimated?: boolean;
  utilizationPct?: number;
  suggestedHeapMiB?: number;
  verdict: SizingVerdict;
  detail: string;
}

export interface MetricsFinding {
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface MetricsReport {
  kind: 'streaming' | 'stages' | 'executors' | 'gc' | 'memory-audit';
  observations: Observation[];
  findings: string[];
  detailedFindings?: MetricsFinding[];
  memoryAudit?: MemoryAuditEntry[];
}

export interface MetricsAuditOptions {
  version?: SparkVersion;
  assignedDriverHeapMiB?: number;
  assignedExecutorHeapMiB?: number;
  gcRole?: 'driver' | 'executors';
}

const fmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
const fmt2 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function measure(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function toMiBFromUnit(rawValue: string, rawUnit: string): number | undefined {
  const value = Number(rawValue);
  if (!Number.isFinite(value) || value < 0) return undefined;
  switch (rawUnit.toUpperCase()) {
    case 'B':
      return value / 1048576;
    case 'K':
      return value / 1024;
    case 'M':
      return value;
    case 'G':
      return value * 1024;
    case 'T':
      return value * 1048576;
    default:
      return undefined;
  }
}

function formatMiBCompact(mib: number): string {
  const rounded = Math.round(mib);
  if (rounded < 1024) return `${fmt.format(mib)} MiB`;
  return `${fmt.format(mib)} MiB (${fmt2.format(mib / 1024)} GiB)`;
}

function suggestHeapMiB(peakMiB: number): number {
  const target = peakMiB * 1.5;
  const step = target >= 4096 ? 1024 : 512;
  return Math.max(1024, Math.ceil(target / step) * step);
}

function evaluateMemoryEntry(params: {
  role: 'driver' | 'executors';
  count: number;
  peakHeapMiB?: number;
  retainedHeapMiB?: number;
  peakRssMiB?: number;
  assignedHeapMiB?: number;
  assignedEstimated?: boolean;
}): MemoryAuditEntry {
  const {
    role,
    count,
    peakHeapMiB,
    retainedHeapMiB,
    peakRssMiB,
    assignedHeapMiB,
    assignedEstimated,
  } = params;
  const roleLabel = role === 'driver' ? 'Driver' : `Executors (${count})`;

  if (peakHeapMiB === undefined || assignedHeapMiB === undefined || assignedHeapMiB <= 0) {
    return {
      role,
      count,
      peakHeapMiB,
      retainedHeapMiB,
      peakRssMiB,
      assignedHeapMiB,
      assignedEstimated,
      verdict: 'unknown',
      detail: `${roleLabel}: faltan datos de pico real de heap o de heap asignado para evaluar el dimensionamiento.`,
    };
  }

  const utilizationPct = Math.round(peakHeapMiB / assignedHeapMiB * 1000) / 10;
  const candidate = suggestHeapMiB(peakHeapMiB);
  const savingsMiB = assignedHeapMiB - candidate;

  if (utilizationPct < 35 && savingsMiB >= 512) {
    return {
      role,
      count,
      peakHeapMiB,
      retainedHeapMiB,
      peakRssMiB,
      assignedHeapMiB,
      assignedEstimated,
      utilizationPct,
      suggestedHeapMiB: candidate,
      verdict: 'oversized',
      detail: `${roleLabel} al ${fmt.format(utilizationPct)} % de uso pico (${formatMiBCompact(peakHeapMiB)} de ${formatMiBCompact(assignedHeapMiB)}). Propuesta orientativa: reducir a ${formatMiBCompact(candidate)}.`,
    };
  }

  if (utilizationPct > 85) {
    const bumped = suggestHeapMiB(Math.max(peakHeapMiB, assignedHeapMiB));
    return {
      role,
      count,
      peakHeapMiB,
      retainedHeapMiB,
      peakRssMiB,
      assignedHeapMiB,
      assignedEstimated,
      utilizationPct,
      suggestedHeapMiB: bumped,
      verdict: 'tight',
      detail: `${roleLabel} al ${fmt.format(utilizationPct)} % de uso pico (${formatMiBCompact(peakHeapMiB)} de ${formatMiBCompact(assignedHeapMiB)}). Margen estrecho frente a picos o GC; valora ampliar hacia ${formatMiBCompact(bumped)}.`,
    };
  }

  return {
    role,
    count,
    peakHeapMiB,
    retainedHeapMiB,
    peakRssMiB,
    assignedHeapMiB,
    assignedEstimated,
    utilizationPct,
    verdict: 'balanced',
    detail: `${roleLabel} al ${fmt.format(utilizationPct)} % de uso pico (${formatMiBCompact(peakHeapMiB)} de ${formatMiBCompact(assignedHeapMiB)}). Rango saludable.`,
  };
}

function pushFinding(
  findings: string[],
  detailed: MetricsFinding[],
  severity: MetricsFinding['severity'],
  message: string,
) {
  findings.push(message);
  detailed.push({ severity, message });
}

function tryParseMemoryAuditLogs(text: string, options?: MetricsAuditOptions): MetricsReport | undefined {
  const matches = [...text.matchAll(/SPARK_MEM_AUDIT\s+(\{[^\r\n]+\})/g)];
  const rows: Record<string, unknown>[] = [];

  if (matches.length) {
    for (const match of matches) {
      try {
        const parsed = record(JSON.parse(match[1]));
        if (parsed) rows.push(parsed);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
  } else {
    try {
      const parsed: unknown = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const objects = list.map(record).filter((row): row is Record<string, unknown> => Boolean(row));
      if (
        objects.length
        && objects.every((row) => measure(row.peakHeapMiB) !== undefined && measure(row.maxHeapMiB) !== undefined)
      ) {
        rows.push(...objects);
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return undefined;
    }
  }

  if (!rows.length) return undefined;
  const observations: Observation[] = [];
  const findings: string[] = [];
  const detailedFindings: MetricsFinding[] = [];
  const memoryAudit: MemoryAuditEntry[] = [];

  for (const role of ['driver', 'executors'] as const) {
    const group = rows.filter((row) => {
      const rawRole = String(row.role ?? 'driver').toLowerCase();
      return role === 'driver' ? rawRole === 'driver' : rawRole === 'executor' || rawRole === 'executors';
    });
    if (!group.length) continue;
    const peaks = group.map((row) => measure(row.peakHeapMiB)).filter((value): value is number => value !== undefined);
    const maxes = group.map((row) => measure(row.maxHeapMiB)).filter((value): value is number => value !== undefined);
    if (!peaks.length) continue;

    const peakHeapMiB = Math.max(...peaks);
    const override = role === 'driver' ? options?.assignedDriverHeapMiB : options?.assignedExecutorHeapMiB;
    const assignedHeapMiB = override ?? (maxes.length ? Math.max(...maxes) : undefined);
    const entry = evaluateMemoryEntry({ role, count: group.length, peakHeapMiB, assignedHeapMiB });
    memoryAudit.push(entry);

    const prefix = role === 'driver' ? 'Driver' : 'Executors';
    observations.push({ label: `${prefix} · pico de heap`, value: `${formatMiBCompact(peakHeapMiB)} (${peaks.length} muestras)` });
    if (assignedHeapMiB !== undefined) {
      observations.push({ label: `${prefix} · heap máximo JVM`, value: formatMiBCompact(assignedHeapMiB) });
    }
    pushFinding(
      findings,
      detailedFindings,
      entry.verdict === 'balanced' ? 'info' : entry.verdict === 'unknown' ? 'info' : 'warning',
      entry.detail,
    );
  }

  return memoryAudit.length
    ? { kind: 'memory-audit', observations, findings, detailedFindings, memoryAudit }
    : undefined;
}

function tryParseGcLog(text: string, options?: MetricsAuditOptions): MetricsReport | undefined {
  const beforeValues: number[] = [];
  const afterValues: number[] = [];
  const totalValues: number[] = [];
  const pausesMs: number[] = [];
  const g1HeapRe = /\bHeap:\s*(\d+(?:\.\d+)?)([BKMGT])(?:\(\d+(?:\.\d+)?[BKMGT]\))?->(\d+(?:\.\d+)?)([BKMGT])\((\d+(?:\.\d+)?)([BKMGT])\)/i;
  const genericHeapRe = /(\d+(?:\.\d+)?)([BKMGT])->(\d+(?:\.\d+)?)([BKMGT])\((\d+(?:\.\d+)?)([BKMGT])\)/g;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || (/\b(Metaspace|CodeHeap|gc,metaspace)\b/i.test(line) && !/\bGC\b/.test(line))) continue;
    let beforeMiB: number | undefined;
    let afterMiB: number | undefined;
    let totalMiB: number | undefined;
    const g1Match = g1HeapRe.exec(line);
    if (g1Match) {
      beforeMiB = toMiBFromUnit(g1Match[1], g1Match[2]);
      afterMiB = toMiBFromUnit(g1Match[3], g1Match[4]);
      totalMiB = toMiBFromUnit(g1Match[5], g1Match[6]);
    } else if (/\bGC\b|\[gc\b/i.test(line)) {
      const cleaned = line.replace(/\[[A-Za-z0-9_ -]+:[^\]]*\]/g, ' ');
      const matches = [...cleaned.matchAll(genericHeapRe)];
      const last = matches.at(-1);
      if (last) {
        beforeMiB = toMiBFromUnit(last[1], last[2]);
        afterMiB = toMiBFromUnit(last[3], last[4]);
        totalMiB = toMiBFromUnit(last[5], last[6]);
      }
    }
    if (beforeMiB === undefined || afterMiB === undefined || totalMiB === undefined || totalMiB <= 0) continue;
    beforeValues.push(beforeMiB);
    afterValues.push(afterMiB);
    totalValues.push(totalMiB);
    const seconds = /,\s*(\d+(?:\.\d+)?)\s*secs\b/i.exec(line);
    const milliseconds = /\b(\d+(?:\.\d+)?)ms\b/i.exec(line);
    if (seconds) pausesMs.push(Number(seconds[1]) * 1000);
    else if (milliseconds) pausesMs.push(Number(milliseconds[1]));
  }

  if (!beforeValues.length) return undefined;
  const peakHeapMiB = Math.max(...beforeValues);
  const retainedHeapMiB = Math.max(...afterValues);
  const committedMaxMiB = Math.max(...totalValues);
  const role = options?.gcRole ?? 'driver';
  const override = role === 'driver' ? options?.assignedDriverHeapMiB : options?.assignedExecutorHeapMiB;
  const assignedHeapMiB = override ?? committedMaxMiB;
  const assignedEstimated = override === undefined;
  const entry = evaluateMemoryEntry({
    role,
    count: 1,
    peakHeapMiB,
    retainedHeapMiB,
    assignedHeapMiB,
    assignedEstimated,
  });
  const observations: Observation[] = [
    { label: 'Pico de heap antes de GC', value: `${formatMiBCompact(peakHeapMiB)} (${beforeValues.length} eventos)` },
    { label: 'Pico retenido tras GC (live set)', value: formatMiBCompact(retainedHeapMiB) },
    {
      label: override !== undefined ? 'Heap asignado (indicado)' : 'Heap máximo observado en GC',
      value: formatMiBCompact(assignedHeapMiB),
    },
  ];
  if (pausesMs.length) {
    observations.push({
      label: 'Pausa máxima de GC',
      value: `${fmt2.format(Math.max(...pausesMs))} ms (${pausesMs.length} pausas)`,
    });
  }
  const findings: string[] = [];
  const detailedFindings: MetricsFinding[] = [];
  pushFinding(
    findings,
    detailedFindings,
    entry.verdict === 'balanced' || entry.verdict === 'unknown' ? 'info' : 'warning',
    entry.detail,
  );
  if (assignedEstimated) {
    pushFinding(
      findings,
      detailedFindings,
      'info',
      'El total entre paréntesis del log de GC refleja el heap reservado en ese momento. Si -Xms es menor que -Xmx, indica el heap asignado en la referencia superior para un porcentaje exacto.',
    );
  }
  if (pausesMs.length && Math.max(...pausesMs) > 2000) {
    pushFinding(
      findings,
      detailedFindings,
      'warning',
      `Se han detectado pausas de GC de hasta ${fmt2.format(Math.max(...pausesMs))} ms. Revisa si hay presión de memoria o Full GCs evitables.`,
    );
  }
  return { kind: 'gc', observations, findings, detailedFindings, memoryAudit: [entry] };
}

function tryParseExecutors(samples: Record<string, unknown>[], options?: MetricsAuditOptions): MetricsReport | undefined {
  const looksLikeExecutors = samples.every((row) =>
    typeof row.id === 'string' && ('maxMemory' in row || 'peakMemoryMetrics' in row || 'memoryMetrics' in row),
  );
  if (!looksLikeExecutors) return undefined;

  const observations: Observation[] = [];
  const findings: string[] = [];
  const detailedFindings: MetricsFinding[] = [];
  const memoryAudit: MemoryAuditEntry[] = [];
  const hasAnyPeakMetrics = samples.some((row) => {
    const peak = record(row.peakMemoryMetrics);
    return peak !== undefined
      && (measure(peak.JVMHeapMemory) !== undefined || measure(peak.ProcessTreeJVMRSSMemory) !== undefined);
  });

  if (!hasAnyPeakMetrics) {
    const storageUsed = samples.map((row) => measure(row.memoryUsed)).filter((value): value is number => value !== undefined);
    const maxStorage = samples.map((row) => measure(row.maxMemory)).filter((value): value is number => value !== undefined);
    if (storageUsed.length) {
      observations.push({
        label: 'Máximo Storage usado (caché)',
        value: `${formatMiBCompact(Math.max(...storageUsed) / 1048576)} (${storageUsed.length}/${samples.length} muestras)`,
      });
    }
    if (maxStorage.length) {
      observations.push({ label: 'Máximo pool Storage reportado', value: formatMiBCompact(Math.max(...maxStorage) / 1048576) });
    }
    const driverCount = samples.filter((row) => row.id === 'driver').length;
    const executorCount = samples.length - driverCount;
    if (driverCount) memoryAudit.push(evaluateMemoryEntry({ role: 'driver', count: driverCount }));
    if (executorCount) memoryAudit.push(evaluateMemoryEntry({ role: 'executors', count: executorCount }));
    pushFinding(
      findings,
      detailedFindings,
      'warning',
      'Este JSON de /allexecutors no incluye peakMemoryMetrics (comportamiento habitual en Spark 2.4). El campo memoryUsed solo mide Storage/caché y no refleja el heap real usado; para medir sobredimensionamiento en Spark 2 usa logs de GC o el snippet SPARK_MEM_AUDIT.',
    );
    return { kind: 'executors', observations, findings, detailedFindings, memoryAudit };
  }

  let estimatedAny = false;
  let highPythonRssMiB = 0;
  for (const role of ['driver', 'executors'] as const) {
    const group = samples.filter((row) => role === 'driver' ? row.id === 'driver' : row.id !== 'driver');
    if (!group.length) continue;
    const heapPeaks = group
      .map((row) => measure(record(row.peakMemoryMetrics)?.JVMHeapMemory))
      .filter((value): value is number => value !== undefined)
      .map((bytes) => bytes / 1048576);
    const rssPeaks = group
      .map((row) => measure(record(row.peakMemoryMetrics)?.ProcessTreeJVMRSSMemory))
      .filter((value): value is number => value !== undefined)
      .map((bytes) => bytes / 1048576);
    const pythonRssPeaks = group
      .map((row) => measure(record(row.peakMemoryMetrics)?.ProcessTreePythonRSSMemory))
      .filter((value): value is number => value !== undefined)
      .map((bytes) => bytes / 1048576);
    if (pythonRssPeaks.length) highPythonRssMiB = Math.max(highPythonRssMiB, ...pythonRssPeaks);
    const peakHeapMiB = heapPeaks.length ? Math.max(...heapPeaks) : undefined;
    const peakRssMiB = rssPeaks.length ? Math.max(...rssPeaks) : undefined;
    const override = role === 'driver' ? options?.assignedDriverHeapMiB : options?.assignedExecutorHeapMiB;
    let assignedHeapMiB = override;
    let assignedEstimated = false;
    if (assignedHeapMiB === undefined) {
      const storagePools = group.map((row) => {
        const metrics = record(row.memoryMetrics);
        const onHeap = measure(metrics?.totalOnHeapStorageMemory);
        if (onHeap !== undefined && onHeap > 0) return onHeap / 1048576;
        const offHeap = measure(metrics?.totalOffHeapStorageMemory) ?? 0;
        const maxMemory = measure(row.maxMemory);
        return offHeap === 0 && maxMemory !== undefined && maxMemory > 0
          ? maxMemory / 1048576
          : undefined;
      }).filter((value): value is number => value !== undefined);
      if (storagePools.length) {
        assignedHeapMiB = Math.round(300 + Math.max(...storagePools) / 0.6);
        assignedEstimated = true;
        estimatedAny = true;
      }
    }
    const entry = evaluateMemoryEntry({
      role,
      count: group.length,
      peakHeapMiB,
      peakRssMiB,
      assignedHeapMiB,
      assignedEstimated,
    });
    memoryAudit.push(entry);
    const prefix = role === 'driver' ? 'Driver' : `Executors (${group.length})`;
    if (peakHeapMiB !== undefined) observations.push({ label: `${prefix} · pico JVM Heap`, value: formatMiBCompact(peakHeapMiB) });
    if (peakRssMiB !== undefined) observations.push({ label: `${prefix} · pico RSS JVM`, value: formatMiBCompact(peakRssMiB) });
    if (assignedHeapMiB !== undefined) {
      observations.push({
        label: `${prefix} · heap asignado${assignedEstimated ? ' (est.)' : ''}`,
        value: formatMiBCompact(assignedHeapMiB),
      });
    }
    pushFinding(
      findings,
      detailedFindings,
      entry.verdict === 'oversized' || entry.verdict === 'tight' ? 'warning' : 'info',
      entry.detail,
    );
  }
  if (estimatedAny) {
    pushFinding(
      findings,
      detailedFindings,
      'info',
      'El heap asignado se estimó a partir de totalOnHeapStorageMemory asumiendo spark.memory.fraction=0,6. Si usas otro valor, introduce el heap asignado real en la referencia opcional.',
    );
  }
  if (highPythonRssMiB > 0) {
    observations.push({ label: 'Pico RSS de procesos Python', value: formatMiBCompact(highPythonRssMiB) });
    pushFinding(
      findings,
      detailedFindings,
      'info',
      `Se registró un pico de ${formatMiBCompact(highPythonRssMiB)} en procesos Python (fuera del heap JVM). Tenlo en cuenta al dimensionar memoryOverhead o spark.executor.pyspark.memory.`,
    );
  }
  return { kind: 'executors', observations, findings, detailedFindings, memoryAudit };
}

export function auditMetrics(text: string, options?: MetricsAuditOptions): MetricsReport {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Pega métricas JSON, un log de GC o líneas SPARK_MEM_AUDIT.');

  const memoryAudit = tryParseMemoryAuditLogs(trimmed, options);
  if (memoryAudit) return memoryAudit;

  if (trimmed.startsWith('{') || /^\[\s*\{/.test(trimmed)) {
    const parsed: unknown = JSON.parse(trimmed);
    const samples = (Array.isArray(parsed) ? parsed : [parsed]).map((value) => {
      const row = record(value);
      return record(row?.progress) ?? row;
    });
    if (!samples.length || samples.some((sample) => !sample)) {
      throw new Error('Pega un objeto JSON o una lista de muestras válidas.');
    }
    const validSamples = samples as Record<string, unknown>[];
    const executorsReport = tryParseExecutors(validSamples, options);
    if (executorsReport) return executorsReport;

    const observations: Observation[] = [];
    const findings: string[] = [];
    const collect = (read: (sample: Record<string, unknown>) => unknown) =>
      validSamples.flatMap((sample) => {
        const value = measure(read(sample));
        return value === undefined ? [] : [value];
      });
    const add = (label: string, values: number[], unit = '') => {
      if (!values.length) return undefined;
      const peak = values.reduce((maximum, value) => Math.max(maximum, value), 0);
      observations.push({
        label,
        value: `${fmt2.format(peak)}${unit ? ` ${unit}` : ''} (${values.length}/${validSamples.length} muestras)`,
      });
      return peak;
    };

    if (validSamples.every((sample) => measure(sample.batchId) !== undefined && 'numInputRows' in sample)) {
      const duration = collect((sample) => record(sample.durationMs)?.triggerExecution ?? sample.batchDuration);
      add('Máximo tiempo de trigger', duration, 'ms');
      add('Máxima tasa de entrada', collect((sample) => sample.inputRowsPerSecond), 'filas/s');
      add('Máxima tasa de procesamiento', collect((sample) => sample.processedRowsPerSecond), 'filas/s');
      add('Máxima memoria de estado', collect((sample) => {
        if (!Array.isArray(sample.stateOperators) || !sample.stateOperators.length) return undefined;
        const values = sample.stateOperators.map((operator) => measure(record(operator)?.memoryUsedBytes));
        return values.every((value): value is number => value !== undefined)
          ? values.reduce((total, value) => total + value, 0) / 1048576
          : undefined;
      }), 'MiB');
      const behind = validSamples.filter((sample) => {
        const input = measure(sample.inputRowsPerSecond);
        const processed = measure(sample.processedRowsPerSecond);
        return input !== undefined && processed !== undefined && input > processed;
      }).length;
      if (behind) {
        findings.push(
          `En ${behind} de ${validSamples.length} microlotes la tasa de entrada superó la de procesamiento. Contrasta si se acumula retraso durante varios triggers.`,
        );
      }
      if (!duration.length) findings.push('No se ha informado de la duración de los triggers.');
      return { kind: 'streaming', observations, findings };
    }

    if (validSamples.every((sample) =>
      measure(sample.stageId) !== undefined
      && ['executorRunTime', 'inputBytes', 'memoryBytesSpilled', 'diskBytesSpilled', 'jvmGcTime', 'shuffleWriteBytes']
        .some((key) => measure(sample[key]) !== undefined),
    )) {
      add('Máximo tiempo acumulado de executors por etapa', collect((sample) => sample.executorRunTime), 'ms');
      add('Máximo tiempo de GC por etapa', collect((sample) => sample.jvmGcTime), 'ms');
      add('Máxima entrada por etapa', collect((sample) =>
        measure(sample.inputBytes) === undefined ? undefined : Number(sample.inputBytes) / 1048576,
      ), 'MiB');
      add('Máxima escritura de shuffle por etapa', collect((sample) =>
        measure(sample.shuffleWriteBytes) === undefined ? undefined : Number(sample.shuffleWriteBytes) / 1048576,
      ), 'MiB');
      add('Máximo spill de memoria por etapa', collect((sample) =>
        measure(sample.memoryBytesSpilled) === undefined ? undefined : Number(sample.memoryBytesSpilled) / 1048576,
      ), 'MiB');
      const spill = add('Máximo spill a disco por etapa', collect((sample) =>
        measure(sample.diskBytesSpilled) === undefined ? undefined : Number(sample.diskBytesSpilled) / 1048576,
      ), 'MiB');
      if (spill) findings.push('Se ha observado spill a disco. Revisa particiones y presión de memoria en las etapas afectadas.');
      const gcRatios = validSamples.flatMap((sample) => {
        const gc = measure(sample.jvmGcTime);
        const run = measure(sample.executorRunTime);
        return gc !== undefined && run !== undefined && run > 0 ? [gc / run] : [];
      });
      const highGc = gcRatios.filter((ratio) => ratio > 0.1).length;
      if (highGc) {
        findings.push(
          `En ${highGc} de ${gcRatios.length} etapas el tiempo de GC superó el 10 % del tiempo de ejecución. Revisa el tamaño del heap y la presión de memoria.`,
        );
      }
      return { kind: 'stages', observations, findings };
    }
    throw new Error(
      'El JSON debe contener progreso de Structured Streaming, métricas de etapas (/stages) o de executors (/allexecutors) de la API REST de Spark. Usa un único tipo de muestra.',
    );
  }

  const gcReport = tryParseGcLog(trimmed, options);
  if (gcReport) return gcReport;
  throw new Error(
    'No se reconoció el formato. Pega progreso de Structured Streaming, /stages o /allexecutors (JSON), logs de GC JVM o líneas SPARK_MEM_AUDIT.',
  );
}
