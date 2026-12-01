import { issue, sparkVersionInfo } from './resources';
import type { DimensionInput, Issue, Manager, Numeric, SparkProperty } from './types';

export interface AllocationResult {
  min: number;
  initial: number;
  max: number;
  executorCeiling: number;
  issues: Issue[];
  properties: SparkProperty[];
}

export function resolveInitialExecutors(min: number, initial: number, instances = 0): number {
  return Math.max(min, initial, instances);
}

export function resolveGeneratedAllocation(input: DimensionInput, capacity: number, manager: Manager): AllocationResult {
  const issues: Issue[] = [];
  const versionInfo = sparkVersionInfo(input.version);
  function count(field: 'dynamicMin' | 'dynamicInitial' | 'dynamicMax', fallback: number): number {
    const raw: Numeric = input[field];
    if (raw === '') return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(String(raw).trim()) || !Number.isSafeInteger(value)) {
      issues.push(issue('dynamic-invalid-count', 'error', 'Introduce un número entero de executors.', field));
      return fallback;
    }
    return value;
  }
  const min = count('dynamicMin', 0);
  const initial = count('dynamicInitial', 1);
  const max = count('dynamicMax', capacity);
  if (max < 1 || max > capacity) {
    issues.push(issue('dynamic-max-capacity', 'error', `El máximo dinámico debe estar entre 1 y el techo de ${capacity} executors.`, 'dynamicMax'));
  } else if (min > initial || initial > max) {
    issues.push(issue('dynamic-invalid-order', 'error', 'Los valores deben respetar mínimo ≤ inicial ≤ máximo.', 'dynamicInitial'));
  }
  const ess = input.preservation === 'ess';
  if (manager === 'kubernetes' && !versionInfo.supportsK8sDynamic) {
    issues.push(issue(
      'unsupported-k8s-dynamic',
      'error',
      'Spark 2.4 no soporta Dynamic Allocation en Kubernetes (carece de shuffle tracking y ESS). Usa asignación estática o Spark 3+.',
    ));
  } else if (!versionInfo.supportsShuffleTracking && !ess) {
    issues.push(issue(
      'unsupported-shuffle-tracking',
      'error',
      'Spark 2.4 no dispone de Shuffle Tracking. Selecciona External Shuffle Service (ESS) y confirma que está habilitado en YARN.',
    ));
  } else if (ess && (manager !== 'yarn' || !input.essConfirmed)) {
    issues.push(issue('unconfirmed-ess', 'error', 'ESS requiere YARN y confirmación de que el servicio está instalado y habilitado.'));
  }
  const properties: SparkProperty[] = issues.length ? [] : [
    { key: 'spark.dynamicAllocation.enabled', value: 'true', source: 'manual', rationale: 'Asignación dinámica seleccionada sobre nodos fijos.' },
    { key: 'spark.dynamicAllocation.minExecutors', value: String(min), source: input.dynamicMin === '' ? 'spark-official' : 'manual', rationale: 'Mínimo de executors de la política.' },
    { key: 'spark.dynamicAllocation.initialExecutors', value: String(initial), source: input.dynamicInitial === '' ? 'heuristic' : 'manual', rationale: 'Executors al iniciar el job.' },
    { key: 'spark.dynamicAllocation.maxExecutors', value: String(max), source: input.dynamicMax === '' ? 'cluster-bound' : 'manual', rationale: 'Máximo de executors de la política.' },
    ...(versionInfo.supportsShuffleTracking
      ? [{ key: 'spark.dynamicAllocation.shuffleTracking.enabled', value: String(!ess), source: 'manual' as const, rationale: 'Seguimiento de bloques de shuffle sin ESS.' }]
      : []),
    ...(manager === 'yarn' ? [{ key: 'spark.shuffle.service.enabled', value: String(ess), source: 'manual' as const, rationale: ess ? 'Servicio externo de shuffle confirmado en YARN.' : 'ESS desactivado al usar shuffle tracking.' }] : []),
  ];
  return { min, initial, max, executorCeiling: max, issues, properties };
}
