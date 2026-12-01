import { useState } from 'preact/hooks';
import { auditSparkDefaults, type AuditInput } from './audit';
import { AuditPanel } from './AuditPanel';
import { ClusterForm } from './ClusterForm';
import { HelpModal } from './HelpModal';
import { renderExports } from './export';
import { MetricsPanel } from './MetricsPanel';
import { defaults } from './resources';
import { makeSizingUrl, readSizingUrl } from './share';
import { dimension } from './sizing';
import { SizingFields } from './SizingFields';
import { SizingResult } from './SizingResult';
import type { DimensionInput } from './types';
import { DEFAULT_SPARK_VERSION } from './resources';

function isDefaultInput(input: DimensionInput): boolean {
  const keys = new Set([...Object.keys(defaults), ...Object.keys(input)]) as Set<keyof DimensionInput>;
  for (const key of keys) {
    const current = input[key];
    const initial = defaults[key];
    if (current === initial || String(current) === String(initial)) continue;
    const currentEmpty = current === undefined || current === '' || current === false;
    const initialEmpty = initial === undefined || initial === '' || initial === false;
    if (!currentEmpty || !initialEmpty) return false;
  }
  return true;
}

export function SparkCalculator({ initialUrl = new URL(window.location.href), initialInput }: {
  initialUrl?: URL;
  initialInput?: DimensionInput;
}) {
  const [shared] = useState(() => readSizingUrl(initialUrl));
  const [invalidLink, setInvalidLink] = useState(shared.invalidOption);
  const [input, setInput] = useState(() => initialInput ?? { ...defaults, ...shared.fields });
  const [linkStatus, setLinkStatus] = useState('');
  const [manualLink, setManualLink] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [view, setView] = useState<'dimension' | 'audit' | 'metrics'>('dimension');
  const [auditFields, setAuditFields] = useState<Omit<AuditInput, 'cluster'>>({ text: '' });
  const result = dimension(input);
  const audit = view === 'audit' ? auditSparkDefaults({ ...auditFields, cluster: input }) : undefined;
  const exports = invalidLink ? undefined : renderExports(input, result);
  function update(next: DimensionInput) {
    setInput({ ...next, acceptedEstimate: false });
    setLinkStatus('');
    setManualLink('');
  }
  async function share() {
    if (invalidLink) return;
    const url = makeSizingUrl(initialUrl, input).href;
    try {
      await navigator.clipboard.writeText(url);
      setLinkStatus('Enlace copiado.');
      setManualLink('');
    } catch {
      setLinkStatus('No se pudo copiar. Puedes seleccionar el enlace.');
      setManualLink(url);
    }
  }
  const isPristine = !invalidLink
    && isDefaultInput(input)
    && auditFields.text.trim() === ''
    && (auditFields.format === undefined || auditFields.format === 'defaults')
    && !auditFields.assumeDefaults
    && (auditFields.ess === undefined || auditFields.ess === 'unknown')
    && fieldsHaveNoOverrides(auditFields.overrides);
  function reset() {
    setInput({ ...defaults });
    setAuditFields({ text: '' });
    setInvalidLink(false);
    setLinkStatus('');
    setManualLink('');
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }
  const form = { input, onChange: update, issues: audit?.issues ?? result.issues };
  return <div class="spark-app">
    <div class="spark-top">
      <p>Spark {input.version ?? DEFAULT_SPARK_VERSION} · YARN y Kubernetes</p>
      <div class="spark-toolbar spark-top-actions">
        <div class="spark-segmented spark-mode-switch" role="group" aria-label="Modo de la calculadora">
          <button type="button" class="btn btn-secondary" aria-pressed={view === 'dimension'} onClick={() => setView('dimension')}>Dimensionar</button>
          <button type="button" class="btn btn-secondary" aria-pressed={view === 'audit'} onClick={() => setView('audit')}>Auditar</button>
          <button type="button" class="btn btn-secondary" aria-pressed={view === 'metrics'} onClick={() => setView('metrics')}>Métricas</button>
        </div>
        <div class="spark-toolbar">
          <button type="button" class="btn btn-secondary" onClick={() => setHelpOpen(true)}>? Cómo usar</button>
          {view === 'dimension' && <button type="button" class="btn btn-secondary" disabled={invalidLink} onClick={() => void share()}>Copiar enlace</button>}
          <button type="button" class="btn btn-tertiary" disabled={isPristine} onClick={reset}>Restablecer</button>
        </div>
      </div>
    </div>
    {shared.unknownVersion && <p role="status">Este enlace usa una versión de formulario desconocida. Se han cargado los valores de inicio.</p>}
    {invalidLink && <div class="spark-toolbar">
      <p role="alert">El enlace contiene una opción inválida. Revisa el formulario para continuar.</p>
      <button type="button" class="btn btn-secondary" onClick={() => setInvalidLink(false)}>Usar opciones mostradas</button>
    </div>}
    {view === 'dimension' && linkStatus && <p role="status">{linkStatus}</p>}
    {view === 'dimension' && manualLink && <label class="spark-field">Enlace compartible<input readOnly value={manualLink} onFocus={(event) => event.currentTarget.select()} /></label>}
    {view === 'metrics' ? <div class="spark-single"><MetricsPanel version={input.version} /></div> : <div class="spark-layout">
      <div class="spark-form"><ClusterForm {...form} audit={view === 'audit'} />{view === 'dimension' && <SizingFields {...form} result={result} />}</div>
      {audit ? <AuditPanel fields={auditFields} result={audit} onChange={setAuditFields} acceptedEstimate={input.acceptedEstimate}
        version={input.version} platform={input.platform}
        onEstimate={(acceptedEstimate) => setInput({ ...input, acceptedEstimate })} /> :
        <SizingResult result={result} exports={exports} invalidLink={invalidLink} acceptedEstimate={input.acceptedEstimate} version={input.version}
          onEstimate={(acceptedEstimate) => setInput({ ...input, acceptedEstimate })} />}
    </div>}
    <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />
  </div>;
}

function fieldsHaveNoOverrides(overrides: AuditInput['overrides']): boolean {
  return !Object.values(overrides ?? {}).some((value) => value !== undefined);
}
