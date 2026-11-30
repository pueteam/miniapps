interface Observation { label: string; value: string }
interface MetricsReport { kind: 'streaming' | 'stages'; observations: Observation[]; findings: string[] }

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function measure(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function auditMetrics(text: string): MetricsReport {
  const parsed: unknown = JSON.parse(text);
  const samples = (Array.isArray(parsed) ? parsed : [parsed]).map((value) => {
    const row = record(value);
    return record(row?.progress) ?? row;
  });
  if (!samples.length || samples.some((sample) => !sample)) {
    throw new Error('Pega un objeto JSON o una lista de muestras válidas.');
  }

  const observations: Observation[] = [];
  const findings: string[] = [];
  const format = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
  const collect = (read: (sample: Record<string, unknown>) => unknown) =>
    samples.flatMap((sample) => {
      const value = measure(read(sample!));
      return value === undefined ? [] : [value];
    });
  const add = (label: string, values: number[], unit = '') => {
    if (values.length) {
      const peak = values.reduce((maximum, value) => Math.max(maximum, value), 0);
      observations.push({ label, value: `${format.format(peak)}${unit ? ' ' + unit : ''} (${values.length}/${samples.length} muestras)` });
      return peak;
    }
  };

  if (samples.every((sample) => measure(sample?.batchId) !== undefined && 'numInputRows' in sample!)) {
    const duration = collect((sample) => record(sample.durationMs)?.triggerExecution ?? sample.batchDuration);
    add('Máximo tiempo de trigger', duration, 'ms');
    add('Máxima tasa de entrada', collect((sample) => sample.inputRowsPerSecond), 'filas/s');
    add('Máxima tasa de procesamiento', collect((sample) => sample.processedRowsPerSecond), 'filas/s');
    add('Máxima memoria de estado', collect((sample) => {
      if (!Array.isArray(sample.stateOperators) || !sample.stateOperators.length) return undefined;
      const values = sample.stateOperators.map((operator) => measure(record(operator)?.memoryUsedBytes));
      return values.every((value): value is number => value !== undefined)
        ? values.reduce((total, value) => total + value, 0) / 1048576 : undefined;
    }), 'MiB');
    const behind = samples.filter((sample) => {
      const input = measure(sample?.inputRowsPerSecond);
      const processed = measure(sample?.processedRowsPerSecond);
      return input !== undefined && processed !== undefined && input > processed;
    }).length;
    if (behind) findings.push(`En ${behind} de ${samples.length} microlotes la tasa de entrada superó la de procesamiento. Contrasta si se acumula retraso durante varios triggers.`);
    if (!duration.length) findings.push('No se ha informado de la duración de los triggers.');
    return { kind: 'streaming', observations, findings };
  }

  if (samples.every((sample) => measure(sample?.stageId) !== undefined &&
      ['executorRunTime', 'inputBytes', 'memoryBytesSpilled', 'diskBytesSpilled', 'jvmGcTime', 'shuffleWriteBytes']
        .some((key) => measure(sample?.[key]) !== undefined))) {
    add('Máximo tiempo acumulado de executors por etapa', collect((sample) => sample.executorRunTime), 'ms');
    add('Máximo tiempo de GC por etapa', collect((sample) => sample.jvmGcTime), 'ms');
    add('Máxima entrada por etapa', collect((sample) => measure(sample.inputBytes) === undefined ? undefined : Number(sample.inputBytes) / 1048576), 'MiB');
    add('Máxima escritura de shuffle por etapa', collect((sample) => measure(sample.shuffleWriteBytes) === undefined ? undefined : Number(sample.shuffleWriteBytes) / 1048576), 'MiB');
    add('Máximo spill de memoria por etapa', collect((sample) => measure(sample.memoryBytesSpilled) === undefined ? undefined : Number(sample.memoryBytesSpilled) / 1048576), 'MiB');
    const spill = add('Máximo spill a disco por etapa', collect((sample) => measure(sample.diskBytesSpilled) === undefined ? undefined : Number(sample.diskBytesSpilled) / 1048576), 'MiB');
    if (spill) findings.push('Se ha observado spill a disco. Revisa particiones y presión de memoria en las etapas afectadas.');
    const gcRatios = samples.flatMap((sample) => {
      const gc = measure(sample?.jvmGcTime);
      const run = measure(sample?.executorRunTime);
      return gc !== undefined && run !== undefined && run > 0 ? [gc / run] : [];
    });
    const highGc = gcRatios.filter((ratio) => ratio > 0.1).length;
    if (highGc) findings.push(`En ${highGc} de ${gcRatios.length} etapas el tiempo de GC superó el 10 % del tiempo de ejecución. Revisa el tamaño del heap y la presión de memoria.`);
    return { kind: 'stages', observations, findings };
  }

  throw new Error('El JSON debe contener progreso de Structured Streaming o métricas de etapas de la API REST de Spark. Usa un único tipo de muestra.');
}