import { useState } from 'preact/hooks';
import { auditMetrics } from './metrics';

export function MetricsPanel() {
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<{ report: ReturnType<typeof auditMetrics> } | { error: string }>();
  function analyze() {
    try {
      setOutcome({ report: auditMetrics(text) });
    } catch (error) {
      setOutcome({ error: error instanceof SyntaxError ? 'El contenido no es JSON válido.' :
        error instanceof Error ? error.message : 'No se pudieron leer las métricas.' });
    }
  }
  return <section class="card spark-panel" aria-labelledby="spark-metrics-title">
    <h2 id="spark-metrics-title">Auditar métricas de ejecución</h2>
    <p>Pega el JSON de progreso de Structured Streaming o la respuesta de etapas de la API REST de Spark. Puedes pegar una muestra o una lista.</p>
    <label class="spark-field">JSON de métricas
      <textarea value={text} spellcheck={false} onInput={(event) => { setText(event.currentTarget.value); setOutcome(undefined); }} />
    </label>
    <div class="spark-toolbar"><button type="button" class="btn btn-primary" disabled={!text.trim()} onClick={analyze}>Analizar métricas</button></div>
    {outcome && ('error' in outcome ? <p role="alert">{outcome.error}</p> : <div role="status">
      {outcome.report.observations.length ? <dl class="spark-metrics">
        {outcome.report.observations.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl> : <p>Las muestras no contienen valores numéricos para las métricas analizadas.</p>}
      {outcome.report.findings.length > 0 && <ul class="spark-issues">{outcome.report.findings.map((finding) =>
        <li key={finding} data-severity="info"><strong class="spark-issue-label">Nota</strong> {finding}</li>)}</ul>}
    </div>)}
  </section>;
}
