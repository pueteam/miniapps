import { useState } from 'preact/hooks';
import { auditMetrics, type MemoryAuditEntry, type SizingVerdict } from './metrics';
import { DEFAULT_SPARK_VERSION } from './resources';
import { formatMiB } from './MemoryBars';
import type { SparkVersion } from './types';

const VERDICT_META: Record<SizingVerdict, { label: string; tone: 'fits' | 'warn' | 'error' | 'muted' }> = {
  balanced: { label: 'Bien dimensionado', tone: 'fits' },
  oversized: { label: 'Sobredimensionado', tone: 'warn' },
  tight: { label: 'Presión de memoria', tone: 'error' },
  unknown: { label: 'Sin dato de pico', tone: 'muted' },
};

const SEVERITY_LABELS = { error: 'Error', warning: 'Aviso', info: 'Nota' } as const;

const PYSPARK_SNIPPET = `import json
pools = spark._jvm.java.lang.management.ManagementFactory.getMemoryPoolMXBeans()
heap = [p for p in pools if str(p.getType()) == "HEAP"]
peak = round(sum(p.getPeakUsage().getUsed() for p in heap) / 1048576, 1)
mx = round(spark._jvm.java.lang.Runtime.getRuntime().maxMemory() / 1048576, 1)
print("SPARK_MEM_AUDIT " + json.dumps({"role": "driver", "peakHeapMiB": peak, "maxHeapMiB": mx}))`;

const SCALA_SNIPPET = `import java.lang.management.{ManagementFactory, MemoryType}
import scala.collection.JavaConverters._
val peak = ManagementFactory.getMemoryPoolMXBeans.asScala
  .filter(_.getType == MemoryType.HEAP).map(_.getPeakUsage.getUsed).sum / 1048576.0
val mx = Runtime.getRuntime.maxMemory() / 1048576.0
println(f"""SPARK_MEM_AUDIT {"role":"driver","peakHeapMiB":$peak%.1f,"maxHeapMiB":$mx%.1f}""")`;

function parseOptionalMiB(raw: string): number | undefined {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function AuditCard({ entry }: { entry: MemoryAuditEntry }) {
  const meta = VERDICT_META[entry.verdict];
  const percent = entry.utilizationPct === undefined
    ? undefined
    : Math.max(0, Math.min(100, entry.utilizationPct));
  const roleLabel = entry.role === 'driver' ? 'driver' : 'executors';
  return <article class="spark-audit-card" data-tone={meta.tone}>
    <header class="spark-audit-card__head">
      <strong>{entry.role === 'driver' ? 'Driver' : `Executors (${entry.count})`}</strong>
      <span class="spark-audit-badge" data-tone={meta.tone}>{meta.label}</span>
    </header>
    {percent !== undefined && <div class="spark-audit-meter">
      <div
        class="spark-audit-meter__track"
        role="progressbar"
        aria-label={`Uso pico de heap en ${roleLabel}`}
        aria-valuenow={Math.round(percent)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span class="spark-audit-meter__fill" data-tone={meta.tone} style={{ width: `${percent}%` }} />
      </div>
      <span class="spark-audit-meter__pct">
        {entry.utilizationPct?.toLocaleString('es-ES', { maximumFractionDigits: 1 })} %
      </span>
    </div>}
    <dl class="spark-audit-stats">
      {entry.peakHeapMiB !== undefined && <div>
        <dt>Pico heap</dt><dd>{formatMiB(Math.round(entry.peakHeapMiB))}</dd>
      </div>}
      {entry.retainedHeapMiB !== undefined && <div>
        <dt>Retenido tras GC</dt><dd>{formatMiB(Math.round(entry.retainedHeapMiB))}</dd>
      </div>}
      {entry.assignedHeapMiB !== undefined && <div>
        <dt>Heap asignado{entry.assignedEstimated ? ' (est.)' : ''}</dt>
        <dd>{formatMiB(Math.round(entry.assignedHeapMiB))}</dd>
      </div>}
      {entry.peakRssMiB !== undefined && <div>
        <dt>Pico RSS JVM</dt><dd>{formatMiB(Math.round(entry.peakRssMiB))}</dd>
      </div>}
      {entry.suggestedHeapMiB !== undefined && <div>
        <dt>Propuesta orientativa</dt><dd>{formatMiB(entry.suggestedHeapMiB)}</dd>
      </div>}
    </dl>
  </article>;
}

export function MetricsPanel({ version }: { version?: SparkVersion } = {}) {
  const activeVersion = version ?? DEFAULT_SPARK_VERSION;
  const isSpark2 = activeVersion.startsWith('2.');
  const isSpark4 = activeVersion.startsWith('4.');
  const [text, setText] = useState('');
  const [driverRef, setDriverRef] = useState('');
  const [executorRef, setExecutorRef] = useState('');
  const [gcRole, setGcRole] = useState<'driver' | 'executors'>('driver');
  const [copiedId, setCopiedId] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [outcome, setOutcome] = useState<{ report: ReturnType<typeof auditMetrics> } | { error: string }>();
  const gcFlag = isSpark2
    ? '--conf "spark.driver.extraJavaOptions=-XX:+PrintGCDetails -XX:+PrintGCTimeStamps"'
    : '--conf "spark.driver.extraJavaOptions=-Xlog:gc*:stderr:time,level,tags"';

  function analyze() {
    try {
      setOutcome({
        report: auditMetrics(text, {
          version: activeVersion,
          assignedDriverHeapMiB: parseOptionalMiB(driverRef),
          assignedExecutorHeapMiB: parseOptionalMiB(executorRef),
          gcRole,
        }),
      });
    } catch (error) {
      setOutcome({
        error: error instanceof SyntaxError
          ? 'El contenido no es JSON válido.'
          : error instanceof Error
            ? error.message
            : 'No se pudieron leer las métricas.',
      });
    }
  }

  async function copySnippet(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setCopyStatus('Fragmento copiado al portapapeles.');
    } catch {
      setCopiedId('');
      setCopyStatus('No se pudo copiar. Puedes seleccionar el fragmento.');
    }
  }

  const detailedFindings = outcome && 'report' in outcome
    ? outcome.report.detailedFindings
      ?? outcome.report.findings.map((message) => ({ severity: 'info' as const, message }))
    : [];

  return <section class="card spark-panel" aria-labelledby="spark-metrics-title">
    <h2 id="spark-metrics-title">Auditar métricas de ejecución y sobredimensionamiento</h2>
    <p>
      Pega JSON de <code>/allexecutors</code> (Spark 3+), <code>/stages</code> o Structured Streaming;
      logs de GC JVM; o líneas <code>SPARK_MEM_AUDIT</code>.
    </p>
    <details class="spark-details">
      <summary class="spark-summary">
        <span>Cómo obtener el consumo real de memoria (Spark {activeVersion})</span>
        <span class="spark-summary-pill">{isSpark2 ? 'GC log / MXBean' : 'REST / GC log / MXBean'}</span>
      </summary>
      <div class="spark-form">
        {isSpark2
          ? <p class="spark-detail">
              En <strong>Spark 2.4</strong> <code>/allexecutors</code> no incluye <code>peakMemoryMetrics</code>:
              solo reporta Storage/caché, no el pico real de heap. Usa GC o una línea
              <code> SPARK_MEM_AUDIT</code> sin activar DEBUG.
            </p>
          : <p class="spark-detail">
              En <strong>Spark {activeVersion}</strong> puedes usar <code>/allexecutors</code> con
              <code> peakMemoryMetrics</code>, logs de GC ({isSpark4 ? 'Java 17/21' : 'Java 11/17+'}) o MXBean.
            </p>}
        <Snippet
          title={`1. Flag de GC en el driver (${isSpark2 ? 'Java 8' : 'Java 11/17+'})`}
          value={gcFlag}
          copied={copiedId === 'gc'}
          onCopy={() => void copySnippet('gc', gcFlag)}
        />
        <Snippet
          title="2. Línea única al terminar (PySpark · Spark 2 y 3+)"
          value={PYSPARK_SNIPPET}
          copied={copiedId === 'py'}
          onCopy={() => void copySnippet('py', PYSPARK_SNIPPET)}
        />
        <Snippet
          title="3. Equivalente en Scala (antes de spark.stop())"
          value={SCALA_SNIPPET}
          copied={copiedId === 'scala'}
          onCopy={() => void copySnippet('scala', SCALA_SNIPPET)}
        />
        <p class="spark-export-feedback" aria-live="polite">{copyStatus}</p>
      </div>
    </details>

    <label class="spark-field">
      JSON de métricas
      <textarea
        value={text}
        spellcheck={false}
        placeholder={isSpark2
          ? '12.345: [GC ... 1823456K->412340K(19922944K), 0.045 secs]\nó\nSPARK_MEM_AUDIT {"role":"driver","peakHeapMiB":1420.5,"maxHeapMiB":20480}'
          : '[{"id":"driver","maxMemory":12000000000,"peakMemoryMetrics":{"JVMHeapMemory":1800000000}}]'}
        onInput={(event) => {
          setText(event.currentTarget.value);
          setOutcome(undefined);
        }}
      />
    </label>

    <details class="spark-details">
      <summary class="spark-summary">
        <span>Referencia de heap asignado (opcional)</span>
        <span class="spark-summary-pill">{driverRef || executorRef ? 'Personalizada' : 'Automática'}</span>
      </summary>
      <div class="spark-fields">
        <label class="spark-field">
          Heap asignado del driver (MiB)
          <input
            inputMode="decimal"
            value={driverRef}
            placeholder="Ej. 20480 (para 20g)"
            onInput={(event) => {
              setDriverRef(event.currentTarget.value);
              setOutcome(undefined);
            }}
          />
          <small>Útil si -Xms es menor que -Xmx o spark.memory.fraction ≠ 0,6.</small>
        </label>
        <label class="spark-field">
          Heap asignado por executor (MiB)
          <input
            inputMode="decimal"
            value={executorRef}
            placeholder="Ej. 8192 (para 8g)"
            onInput={(event) => {
              setExecutorRef(event.currentTarget.value);
              setOutcome(undefined);
            }}
          />
        </label>
        <label class="spark-field">
          El log de GC pegado pertenece a
          <select
            value={gcRole}
            onChange={(event) => {
              setGcRole(event.currentTarget.value === 'executors' ? 'executors' : 'driver');
              setOutcome(undefined);
            }}
          >
            <option value="driver">Driver</option>
            <option value="executors">Executor</option>
          </select>
        </label>
      </div>
    </details>

    <div class="spark-toolbar">
      <button type="button" class="btn btn-primary" disabled={!text.trim()} onClick={analyze}>Analizar métricas</button>
    </div>

    {outcome && ('error' in outcome
      ? <p class="spark-status spark-status-no-fit" role="alert">{outcome.error}</p>
      : <div class="spark-form" role="status">
          {outcome.report.memoryAudit?.length
            ? <div class="spark-audit-grid">
                {outcome.report.memoryAudit.map((entry) => <AuditCard key={entry.role} entry={entry} />)}
              </div>
            : null}
          {outcome.report.observations.length
            ? <dl class="spark-metrics">
                {outcome.report.observations.map(({ label, value }) =>
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>,
                )}
              </dl>
            : <p>Las muestras no contienen valores numéricos para las métricas analizadas.</p>}
          {detailedFindings.length > 0 && <ul class="spark-issues">
            {detailedFindings.map(({ severity, message }, index) =>
              <li key={`${severity}-${index}`} data-severity={severity}>
                <strong class="spark-issue-label">{SEVERITY_LABELS[severity]}</strong> {message}
              </li>,
            )}
          </ul>}
        </div>)}
  </section>;
}

function Snippet({
  title,
  value,
  copied,
  onCopy,
}: {
  title: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return <div class="spark-snippet-block">
    <div class="spark-snippet-head">
      <strong>{title}</strong>
      <button type="button" class="btn btn-secondary spark-btn-sm" onClick={onCopy}>
        {copied ? 'Copiado' : 'Copiar'}
      </button>
    </div>
    <pre><code>{value}</code></pre>
  </div>;
}
