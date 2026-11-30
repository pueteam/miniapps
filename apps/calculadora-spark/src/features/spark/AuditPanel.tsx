import { useState } from 'preact/hooks';
import { auditKeys, type AuditInput, type AuditKey, type AuditResult } from './audit';
import type { DimensionInput } from './types';
import { DEFAULT_SPARK_VERSION } from './resources';

const origins = { file: 'Archivo', command: 'Comando', manual: 'Confirmado', 'spark-default': 'Spark OSS asumido', unknown: 'Sin resolver' };
const fitLabels = { fits: 'Encaja bajo los supuestos declarados', 'no-fit': 'No encaja', indeterminate: 'Indeterminado' };
const shuffleLabels = { confirmed: 'Mecanismo compatible', invalid: 'Mecanismo ausente', indeterminate: 'Indeterminado' };
const severityLabels = { error: 'Error', warning: 'Aviso', info: 'Nota' };
type AuditFields = Pick<AuditInput, 'text' | 'format' | 'overrides' | 'assumeDefaults' | 'ess'>;

export function AuditPanel({ fields, result, onChange, acceptedEstimate, onEstimate, version, platform }: {
  fields: AuditFields;
  result: AuditResult;
  onChange: (fields: AuditFields) => void;
  acceptedEstimate: boolean;
  onEstimate: (accepted: boolean) => void;
  version?: DimensionInput['version'];
  platform?: DimensionInput['platform'];
}) {
  const [selected, setSelected] = useState<AuditKey>(auditKeys[0]);
  const activeOverrides = Object.entries(fields.overrides ?? {}).filter(
    (entry): entry is [AuditKey, string] => entry[1] !== undefined && entry[1] !== '',
  );
  const hasAudit = fields.text.trim() !== '' || activeOverrides.length > 0;
  const schedulerUnknown = result.issues.some((item) => item.code === 'unknown-yarn-rules' || item.code === 'audit-yarn-estimated');
  function updateOverride(key: AuditKey, value: string) {
    onChange({ ...fields, overrides: { ...fields.overrides, [key]: value.trim() === '' ? undefined : value } });
  }

  const submit = fields.format === 'submit';
  const managed = platform === 'dataproc' || platform === 'emr';
  return <div class="spark-form"><section class="card spark-panel" aria-labelledby="spark-audit-title">
    <h2 id="spark-audit-title">Auditar configuración</h2>
    <label class="spark-field">Formato de entrada
      <select value={fields.format ?? 'defaults'} onChange={(event) => onChange({ ...fields, format: event.currentTarget.value === 'submit' ? 'submit' : 'defaults' })}>
        <option value="defaults">spark-defaults.conf</option><option value="submit">spark-submit</option>
      </select>
    </label>
    <label class="spark-field">{submit ? 'Comando spark-submit' : 'Contenido de spark-defaults.conf'}
      <textarea value={fields.text} onInput={(event) => onChange({ ...fields, text: event.currentTarget.value })}
        spellcheck={false} autocomplete="off" placeholder={submit ? 'spark-submit --executor-memory 4g job.py' : 'spark.executor.memory 4g'} />
    </label>
    {managed ? <p class="spark-detail">Confirma los valores efectivos que no estén en tu configuración. Los perfiles gestionados pueden diferir de Spark OSS.</p> :
    <label class="spark-check">
      <input type="checkbox" checked={fields.assumeDefaults ?? false}
        onChange={(event) => onChange({ ...fields, assumeDefaults: event.currentTarget.checked })} />
      Asumir valores por defecto de Spark OSS {version ?? DEFAULT_SPARK_VERSION} para propiedades ausentes
    </label>}
    <details class="spark-details">
      <summary>Valores efectivos y servicio de shuffle{activeOverrides.length > 0 && ` (${activeOverrides.length})`}</summary>
      <div class="spark-form">
        <div class="spark-fields">
          <label class="spark-field">Propiedad que quieres confirmar
            <select value={selected} onChange={(event) => setSelected(event.currentTarget.value as AuditKey)}>
              {auditKeys.map((key) => <option key={key} value={key}>{key}</option>)}
            </select>
          </label>
          <label class="spark-field">Valor efectivo confirmado
            <input value={fields.overrides?.[selected] ?? ''} autocomplete="off" onInput={(event) => updateOverride(selected, event.currentTarget.value)} />
            <small>Vacío: usar el archivo o los valores asumidos.</small>
          </label>
          <label class="spark-field">External Shuffle Service en YARN
            <select value={fields.ess ?? 'unknown'} onChange={(event) => onChange({ ...fields, ess: event.currentTarget.value as AuditInput['ess'] })}>
              <option value="unknown">Sin confirmar</option>
              <option value="enabled">Instalado y habilitado</option>
              <option value="disabled">Deshabilitado o ausente</option>
            </select>
          </label>
        </div>
        {activeOverrides.length > 0 && <ul class="spark-chips" aria-label="Valores efectivos confirmados">
          {activeOverrides.map(([key, value]) => <li key={key} class="spark-chip">
            <button type="button" class="spark-chip-select" onClick={() => setSelected(key)} title={`Editar ${key}`}>
              <code>{key}</code>={value}
            </button>
            <button type="button" class="spark-chip-remove" aria-label={`Quitar confirmación de ${key}`}
              onClick={() => updateOverride(key, '')}>×</button>
          </li>)}
        </ul>}
      </div>
    </details>
    {!hasAudit && <p class="spark-detail">Pega {submit ? 'un comando spark-submit' : 'spark-defaults.conf'} o confirma el valor de una propiedad para ver el diagnóstico al instante.</p>}
    {hasAudit && <>
      <p class={`spark-status spark-status-${result.fitStatus}`} role="status">Encaje físico · {fitLabels[result.fitStatus]}</p>
      {schedulerUnknown && <label class="spark-check spark-estimate-check">
        <input type="checkbox" checked={acceptedEstimate} onChange={(event) => onEstimate(event.currentTarget.checked)} />
        Acepto la estimación con las reglas YARN disponibles
      </label>}
      <dl class="spark-metrics">
        {result.capacity !== undefined && <div><dt>Capacidad total</dt><dd>{result.capacity}</dd></div>}
        {result.effectiveInitial !== undefined && <div><dt>Executors iniciales efectivos</dt><dd>{result.effectiveInitial}</dd></div>}
        {result.policyStatus && <div><dt>Política dinámica</dt><dd><small>{{ confirmed: 'Confirmada', invalid: 'Inválida', indeterminate: 'Indeterminada' }[result.policyStatus]}</small></dd></div>}
        {result.shuffleStatus && <div><dt>Preservación del shuffle</dt><dd><small>{shuffleLabels[result.shuffleStatus]}</small></dd></div>}
      </dl>
      {result.issues.length > 0 && <ul class="spark-issues">
        {result.issues.map((item, index) => <li key={`${item.code}-${index}`} data-severity={item.severity}>
          <strong class="spark-issue-label">{severityLabels[item.severity]}</strong> {item.message}
        </li>)}
      </ul>}
      {result.properties.length > 0 && <details class="spark-details">
        <summary>Propiedades auditadas</summary>
        <div class="spark-table"><table>
          <thead><tr><th>Propiedad</th><th>Valor interpretado</th><th>Procedencia</th></tr></thead>
          <tbody>{result.properties.map(({ key, value, source, line }) => <tr key={key}>
            <th scope="row"><code>{key}</code></th><td>{value ?? '—'}</td><td>{origins[source]}{line !== undefined && ` · línea ${line}`}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
    </>}
  </section></div>;
}
