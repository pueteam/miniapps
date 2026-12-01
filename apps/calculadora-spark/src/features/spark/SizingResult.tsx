import { useState } from 'preact/hooks';
import type { Exports } from './export';
import { formatMiB, MemoryBars } from './MemoryBars';
import { ResourceDials } from './ResourceDials';
import type { SizingResult as Result } from './sizing';
import type { SparkVersion } from './types';
import { DEFAULT_SPARK_VERSION, sparkVersionInfo } from './resources';

const labels: Record<Result['status'], string> = {
  fits: 'Encaja bajo los supuestos declarados',
  'no-fit': 'No encaja',
  indeterminate: 'Indeterminado',
};
const sources = {
  'spark-official': 'Spark OSS',
  'cluster-bound': 'Presupuesto',
  heuristic: 'Heurística',
  manual: 'Manual',
};
const severityLabels = { error: 'Error', warning: 'Aviso', info: 'Nota' };

export function SizingResult({ result, exports, invalidLink, acceptedEstimate, onEstimate, version }: {
  result: Result;
  exports?: Exports;
  invalidLink: boolean;
  acceptedEstimate: boolean;
  onEstimate: (accepted: boolean) => void;
  version?: SparkVersion;
}) {
  const [format, setFormat] = useState<keyof Exports>('defaults');
  const [feedback, setFeedback] = useState<{ value: string; message: string }>();
  const selectedFormat = format === 'operator' && !exports?.operator ? 'defaults' : format;
  const value = exports?.[selectedFormat];
  const exportFormats: { value: keyof Exports; label: string }[] = [
    { value: 'defaults', label: 'spark-defaults.conf' },
    { value: 'submit', label: 'spark-submit' },
    ...(exports?.operator ? [{ value: 'operator' as const, label: 'Spark Operator · YAML' }] : []),
  ];
  const fit = result.fit;
  const knownYarnRulesMissing = result.issues.some((item) => item.code === 'unknown-yarn-rules');
  const setupBlock = result.issues.find((item) => [
    'unconfirmed-ess',
    'gluten-prerequisite',
    'managed-yarn',
    'autoscale-start',
    'unsupported-k8s-dynamic',
    'unsupported-shuffle-tracking',
  ].includes(item.code));
  const alerts = result.issues.filter((item) => item.severity !== 'info');
  const notes = result.issues.filter((item) => item.severity === 'info');
  let exportBlock = '';
  if (!value) {
    if (invalidLink) exportBlock = 'Confirma las opciones del enlace en el aviso superior para continuar.';
    else if (result.issues.some(({ severity, field }) => severity === 'error' && field)) {
      exportBlock = 'Corrige los campos marcados para exportar la configuración.';
    } else if (setupBlock) {
      exportBlock = setupBlock.message;
    } else if (result.status === 'no-fit') {
      exportBlock = 'La configuración no cabe en el presupuesto o supera los límites del clúster. Revisa los recursos y los avisos.';
    } else if (knownYarnRulesMissing && !acceptedEstimate) {
      exportBlock = 'Confirma la estimación de YARN o completa las reglas del scheduler para habilitar la copia.';
    } else {
      exportBlock = 'Completa los datos que faltan para comprobar el encaje. Consulta los avisos del resultado.';
    }
  }
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setFeedback({ value, message: 'Configuración copiada.' });
    } catch {
      setFeedback({ value, message: 'No se pudo copiar. Puedes seleccionar el texto de la configuración.' });
    }
  }
  function handleTabKeys(event: KeyboardEvent) {
    const current = exportFormats.findIndex(({ value: candidate }) => candidate === selectedFormat);
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % exportFormats.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + exportFormats.length) % exportFormats.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = exportFormats.length - 1;
    else return;
    event.preventDefault();
    setFormat(exportFormats[next].value);
    document.getElementById(`spark-export-tab-${exportFormats[next].value}`)?.focus();
  }

  return <section class="card spark-panel spark-results" aria-labelledby="spark-result">
    <h2 id="spark-result">Resultado del dimensionamiento</h2>
    <p class={`spark-status spark-status-${result.status}`} role="status">{labels[result.status]}{result.estimated && ' · Estimación'}</p>
    {result.workerBudget && <p class="spark-detail">Presupuesto por worker: {result.workerBudget.cpuMillis / 1000} CPU y {formatMiB(result.workerBudget.memoryMiB)}</p>}
    {knownYarnRulesMissing && <label class="spark-check spark-estimate-check">
      <input type="checkbox" checked={acceptedEstimate} onChange={(event) => onEstimate(event.currentTarget.checked)} />
      Acepto la estimación con las reglas YARN disponibles
    </label>}
    {fit && <>
      <dl class="spark-metrics">
        {result.workerRange
          ? <div><dt>Capacidad con {result.workerRange.min}–{result.workerRange.max} workers</dt><dd>{result.workerRange.minCapacity}–{result.workerRange.maxCapacity}</dd></div>
          : result.queue
            ? <div>
                <dt>Capacidad en cola{result.queue.name ? ` (${result.queue.name})` : ''}</dt>
                <dd>
                  {result.queue.preemptionEnabled && result.queue.burstCapacity > result.queue.guaranteedCapacity
                    ? `${result.queue.guaranteedCapacity} / ${result.queue.burstCapacity}`
                    : result.queue.burstCapacity}
                </dd>
              </div>
            : <div><dt>Capacidad total</dt><dd>{fit.capacity}</dd></div>}
        {result.queue && <div><dt>Techo físico de nodos</dt><dd>{result.queue.nodeCapacity}</dd></div>}
        <div><dt>Solicitud por executor</dt><dd>
          {result.memory?.request.memoryMiB ?? '—'} <small>MiB</small>
          {result.memory && result.memory.request.memoryMiB >= 1024 && <small class="spark-metric-sub">
            {(result.memory.request.memoryMiB / 1024).toLocaleString('es-ES', { maximumFractionDigits: 2 })} GiB
          </small>}
        </dd></div>
        {result.shuffle && <div><dt>Particiones iniciales</dt><dd>{result.shuffle.partitions}</dd></div>}
      </dl>
      <ResourceDials result={result} />
      {fit.limitingResources.length > 0 && <p class="spark-detail">Recursos limitantes: {fit.limitingResources.map((resource) => resource === 'cpu' ? 'CPU' : 'memoria').join(' y ')}.</p>}
      {result.microBatch && <p class="spark-detail">Entrada estimada por microlote: {result.microBatch.rows.toLocaleString('es-ES')} filas
        {result.microBatch.mib !== undefined && ` · ${formatMiB(result.microBatch.mib)}`}.</p>}
      <ul class="spark-groups">
        {fit.nodeGroups.filter((group) => group.kind !== 'dedicated').map((group) => (
          <li key={group.kind}>{group.count} {group.count === 1 ? 'worker' : 'workers'} {group.kind === 'worker' ? 'sin coordinador' : 'en el grupo del coordinador'} · {group.executorCapacity} executors por nodo · {Math.max(0, group.remaining.cpuMillis)} millicores y {formatMiB(Math.max(0, group.remaining.memoryMiB))} restantes.</li>
        ))}
      </ul>
    </>}
    {alerts.length > 0 && <ul class="spark-issues">
      {alerts.map((item, index) => <li key={`${item.code}-${index}`} data-severity={item.severity}>
        <strong class="spark-issue-label">{severityLabels[item.severity]}</strong> {item.message}
      </li>)}
    </ul>}
    {notes.length > 0 && <details class="spark-details">
      <summary class="spark-summary">
        <span>Notas y supuestos</span>
        <span class="spark-summary-pill">{notes.length}</span>
      </summary>
      <ul class="spark-issues">
        {notes.map((item, index) => <li key={`${item.code}-${index}`} data-severity={item.severity}>
          <strong class="spark-issue-label">{severityLabels[item.severity]}</strong> {item.message}
        </li>)}
      </ul>
    </details>}
    {result.shuffle && (sparkVersionInfo(version).supportsAqe
      ? <p class="spark-detail">AQE puede fusionar particiones durante la ejecución. Con <code>parallelismFirst=true</code>, prioriza el paralelismo al fusionarlas y el tamaño objetivo no gobierna por sí solo el resultado.</p>
      : <p class="spark-detail">Spark 2.4 no dispone de AQE: <code>spark.sql.shuffle.partitions</code> permanece fijo durante toda la ejecución.</p>)}
    <MemoryBars result={result} />
    {result.properties.length > 0 && <details class="spark-details">
      <summary class="spark-summary">
        <span>Propiedades y justificación</span>
        <span class="spark-summary-pill">{result.properties.length}</span>
      </summary>
      <div class="spark-table">
        <table>
          <thead><tr><th>Propiedad</th><th>Valor</th><th>Procedencia</th><th>Justificación</th></tr></thead>
          <tbody>{result.properties.map(({ key, value: property, source, rationale }) => (
            <tr key={key}><th scope="row"><code>{key}</code></th><td>{property}</td><td>{source === 'spark-official' ? `Spark ${version ?? DEFAULT_SPARK_VERSION}` : sources[source]}</td><td>{rationale}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </details>}
    <div class="spark-export">
      <h3>Exportar configuración</h3>
      <div class="spark-toolbar">
        <div class="spark-format-tabs" role="tablist" aria-label="Formato de exportación">
          {exportFormats.map(({ value: formatValue, label }) => <button key={formatValue} type="button" role="tab"
            id={`spark-export-tab-${formatValue}`} aria-controls="spark-export-content"
            aria-selected={selectedFormat === formatValue} tabIndex={selectedFormat === formatValue ? 0 : -1}
            onKeyDown={handleTabKeys} onClick={() => setFormat(formatValue)}>{label}</button>)}
        </div>
        <button class="btn btn-primary" type="button" disabled={!value}
          aria-describedby={exportBlock ? 'spark-export-block' : undefined} onClick={() => void copy()}>
          {feedback?.value === value && feedback?.message === 'Configuración copiada.' ? 'Copiado' : 'Copiar configuración'}
        </button>
      </div>
      {exportBlock && <p id="spark-export-block" class="spark-detail" role="status">{exportBlock}</p>}
      <p class="spark-export-feedback" aria-live="polite">{value && feedback?.value === value ? feedback.message : ''}</p>
      {value && <pre id="spark-export-content" role="tabpanel" aria-labelledby={`spark-export-tab-${selectedFormat}`}
        aria-label="Configuración generada" tabIndex={0}><code>{value}</code></pre>}
    </div>
  </section>;
}
