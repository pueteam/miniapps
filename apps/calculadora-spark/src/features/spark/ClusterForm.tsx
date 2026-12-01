import { useState } from 'preact/hooks';
import type { DimensionInput, Issue, Numeric, PlacementKind } from './types';
import { DEFAULT_SPARK_VERSION, SPARK_VERSIONS, sparkVersionInfo, sparkVersions } from './resources';
import { parseYarnQueueText } from './queue';
import { HelpTip, type HelpTopic } from './HelpTip';
import { SegmentedField } from './SegmentedField';
import { StepperField } from './StepperField';
import { AutoField } from './AutoField';

const versionOptions = sparkVersions.map((version) => [version, SPARK_VERSIONS[version].label] as const);

type NumericField = {
  [K in keyof DimensionInput]-?: NonNullable<DimensionInput[K]> extends Numeric ? K : never;
}[keyof DimensionInput];
type OptionField =
  | 'manager'
  | 'mode'
  | 'language'
  | 'budget'
  | 'placement'
  | 'allocation'
  | 'preservation'
  | 'version'
  | 'platform'
  | 'workload'
  | 'engine';

export interface FormProps {
  input: DimensionInput;
  onChange: (input: DimensionInput) => void;
  issues: Issue[];
}

export function NumberField({
  input,
  onChange,
  issues,
  field,
  label,
  hint,
  help,
}: FormProps & { field: NumericField; label: string; hint?: string; help?: HelpTopic }) {
  const error = issues.find((item) => item.field === field && item.severity === 'error');
  const id = `spark-${field}`;
  return <div class="spark-field">
    <span class="spark-label-row">
      <label for={id}>{label}</label>
      {help && <HelpTip topic={help} label={label} />}
    </span>
    <input
      id={id}
      inputMode={field === 'executorRequest' || field === 'driverRequest' ? 'text' : 'decimal'}
      value={input[field] ?? ''}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error || hint ? `${id}-hint` : undefined}
      onInput={(event) => onChange({ ...input, [field]: event.currentTarget.value })}
    />
    {(error || hint) && <small id={`${id}-hint`} class={error ? 'spark-field-error' : ''}>
      {error?.message ?? hint}
    </small>}
  </div>;
}

export function OptionFieldView<T extends OptionField>({
  input,
  onChange,
  field,
  label,
  options,
  help,
}: FormProps & {
  field: T;
  label: string;
  options: readonly (readonly [DimensionInput[T], string])[];
  help?: HelpTopic;
}) {
  const id = `spark-${field}`;
  return <div class="spark-field">
    <span class="spark-label-row">
      <label for={id}>{label}</label>
      {help && <HelpTip topic={help} label={label} />}
    </span>
    <select
      id={id}
      value={input[field]}
      onChange={(event) => onChange({ ...input, [field]: event.currentTarget.value })}
    >
      {options.map(([value, caption]) => <option key={value} value={value}>{caption}</option>)}
    </select>
  </div>;
}

const BUDGET_SHORT: Record<DimensionInput['budget'], string> = {
  available: 'Disponible',
  total: 'Total nodo',
  vm: 'VM bruta',
};

const PLACEMENT_SHORT: Record<PlacementKind, string> = {
  shared: 'Comparte worker',
  dedicated: 'Nodo dedicado',
  accounted: 'Ya descontado',
  external: 'Externo',
};

const defaultPreservation = (
  version?: DimensionInput['version'],
  manager?: DimensionInput['manager'],
): DimensionInput['preservation'] =>
  !sparkVersionInfo(version).supportsShuffleTracking && manager === 'yarn' ? 'ess' : 'tracking';

export function ClusterForm(props: FormProps & { audit?: boolean }) {
  const { input, onChange, issues, audit } = props;
  const isK8s = input.manager === 'kubernetes';
  const useAm = input.manager === 'yarn' && input.mode === 'client';
  const external = isK8s && input.mode === 'client';
  const coordinatorName = useAm ? 'ApplicationMaster' : 'driver';
  const placementOptions: [PlacementKind, string][] = [
    ['shared', 'Comparte un worker'],
    ['dedicated', 'Nodo dedicado'],
    ['accounted', 'Ya descontado de un worker'],
  ];
  if (external) placementOptions.push(['external', 'Driver fuera de la infraestructura evaluada']);

  const [queueDump, setQueueDump] = useState('');
  const [queueImportStatus, setQueueImportStatus] = useState('');

  function importQueue() {
    const parsed = parseYarnQueueText(queueDump);
    if (!parsed.found) {
      setQueueImportStatus('No se detectaron campos de CapacityScheduler en el texto pegado.');
      return;
    }
    onChange({ ...input, ...parsed.fields });
    setQueueImportStatus(`Importados ${parsed.found} campo(s)${parsed.fields.queueName ? ` de ${parsed.fields.queueName}` : ''}.`);
  }

  function clearQueue() {
    onChange({
      ...input,
      queueName: '',
      queueMemMiB: '',
      queueCpu: '',
      queueMaxMemMiB: '',
      queueMaxCpu: '',
      queueUserLimitFactor: '',
      queueMinUserPct: '',
      queueAmMaxMemMiB: '',
      queueAmMaxCpu: '',
      queuePreemption: false,
    });
    setQueueDump('');
    setQueueImportStatus('');
  }

  const version = input.version ?? DEFAULT_SPARK_VERSION;
  const platform = input.platform ?? 'oss';
  const workload = input.workload ?? 'batch';
  const engine = input.engine ?? 'spark';
  const platformBadge = [
    `Spark ${version}`,
    platform === 'oss' ? 'OSS' : platform === 'dataproc' ? 'Dataproc' : 'EMR',
    !audit && (workload === 'streaming' ? 'Streaming' : 'Lotes'),
    !audit && engine === 'gluten' && 'Gluten',
    !audit && String(input.maxWorkers ?? '').trim() !== '' && `hasta ${input.maxWorkers}w`,
  ].filter(Boolean).join(' · ');
  const budgetNeedsAttention =
    input.budget !== 'available'
    || input.placement === 'dedicated'
    || input.placement === 'accounted'
    || (external && input.placement !== 'external')
    || issues.some((item) => item.severity === 'error' && [
      'reserveCpu',
      'reserveMiB',
      'coordinatorCpu',
      'coordinatorGiB',
      'driverRequest',
      'clientPodMiB',
      'placement',
    ].includes(String(item.field)));
  const yarnRuleFields = ['cpuMin', 'cpuStep', 'cpuMax', 'memoryMin', 'memoryStep', 'memoryMax'] as const;
  const yarnRulesCount = yarnRuleFields.filter((key) => String(input[key] ?? '').trim() !== '').length;
  const hasQueueConfig = Boolean(
    input.queueName?.trim()
    || [
      input.queueMemMiB,
      input.queueCpu,
      input.queueMaxMemMiB,
      input.queueMaxCpu,
      input.queueAmMaxMemMiB,
      input.queueAmMaxCpu,
    ].some((value) => String(value ?? '').trim() !== ''),
  );

  return <section class="card spark-panel" aria-labelledby="spark-cluster">
    <h2 id="spark-cluster">Clúster y presupuesto</h2>
    <div class="spark-context-strip">
      <SegmentedField
        label="Gestor"
        value={input.manager}
        options={[{ value: 'kubernetes', label: 'Kubernetes' }, { value: 'yarn', label: 'YARN' }]}
        onChange={(manager) => onChange({
          ...input,
          manager,
          placement: input.placement === 'external' && manager === 'yarn' ? 'shared' : input.placement,
          preservation: defaultPreservation(input.version, manager),
          essConfirmed: false,
        })}
      />
      <SegmentedField
        label="Modo de despliegue"
        help="deployMode"
        value={input.mode}
        options={[{ value: 'cluster', label: 'Cluster' }, { value: 'client', label: 'Client' }]}
        onChange={(mode) => onChange({
          ...input,
          mode,
          placement: input.placement === 'external' && mode === 'cluster' ? 'shared' : input.placement,
        })}
      />
      <SegmentedField
        label="Entorno"
        value={input.language}
        options={[{ value: 'pyspark', label: 'PySpark' }, { value: 'jvm', label: 'JVM' }]}
        onChange={(language) => onChange({ ...input, language })}
      />
    </div>

    <div class="spark-fields spark-fields-nodes">
      <StepperField {...props} field="workers" label="Número de workers" min={1} max={10000} presets={[
        { value: 2 }, { value: 4 }, { value: 8 }, { value: 16 },
      ]} />
      <StepperField {...props}
        field="workerCpu"
        label={isK8s ? 'CPU por worker' : 'vcores por worker'}
        unit={isK8s ? 'cores' : 'vcores'}
        min={1}
        step={2}
        presets={[{ value: 4 }, { value: 8 }, { value: 16 }, { value: 32 }]}
        hint={isK8s ? 'Admite hasta tres decimales.' : undefined}
      />
      <StepperField
        {...props}
        field="workerGiB"
        label="RAM por worker"
        unit="GiB"
        min={1}
        step={8}
        presets={[{ value: 16 }, { value: 32 }, { value: 64 }, { value: 128 }]}
      />
    </div>

    <details class="spark-details" open={budgetNeedsAttention || undefined}>
      <summary class="spark-summary">
        <span>Presupuesto y ubicación del {coordinatorName}</span>
        <span class="spark-summary-pill">{BUDGET_SHORT[input.budget]} · {PLACEMENT_SHORT[input.placement]}</span>
      </summary>
      <div class="spark-fields">
        <SegmentedField
          spanFull
          label="Origen del presupuesto"
          help="budget"
          value={input.budget}
          options={[
            { value: 'available', label: 'Disponible para el job' },
            { value: 'total', label: 'Total asignable' },
            { value: 'vm', label: 'VM bruta' },
          ]}
          onChange={(budget) => onChange({ ...input, budget })}
        />
        {input.budget !== 'available' && <>
          <AutoField {...props} field="reserveCpu" label="Reserva de CPU por worker" unit={isK8s ? 'cores' : 'vcores'}
            autoDisplay={input.budget === 'vm' ? '1 core' : '0'} />
          <AutoField {...props} field="reserveMiB" label="Reserva de RAM por worker" unit="MiB"
            autoDisplay={input.budget === 'vm' ? '1.024 MiB' : '0 MiB'} />
        </>}
        <OptionFieldView {...props}
          field="placement"
          label={`Ubicación del ${coordinatorName}`}
          help="placement"
          options={placementOptions}
        />
        {(input.placement === 'dedicated' || input.placement === 'accounted') && <>
          <NumberField {...props}
            field="coordinatorCpu"
            label={input.placement === 'accounted' ? 'CPU restante en el worker del coordinador' : 'CPU disponible del nodo dedicado'}
          />
          <NumberField {...props}
            field="coordinatorGiB"
            label={input.placement === 'accounted' ? 'RAM restante en el worker del coordinador (GiB)' : 'RAM disponible del nodo dedicado (GiB)'}
          />
        </>}
        {external && (input.placement === 'shared' || input.placement === 'dedicated') && <>
          <NumberField {...props} field="driverRequest" label="Request de CPU del pod existente"
            hint="En cores o millicores, por ejemplo 500m." />
          <NumberField {...props} field="clientPodMiB" label="Request de RAM del pod existente (MiB)" />
        </>}
      </div>
    </details>

    <details class="spark-details">
      <summary class="spark-summary">
        <span>Versión, plataforma y carga</span>
        <span class="spark-summary-pill">{platformBadge}</span>
      </summary>
      <div class="spark-fields">
        <OptionFieldView
          {...props}
          input={{ ...input, version }}
          field="version"
          label="Versión de Spark"
          options={versionOptions}
          onChange={(next) => {
            const capabilities = sparkVersionInfo(next.version);
            onChange({
              ...next,
              preservation: !capabilities.supportsShuffleTracking && next.manager === 'yarn' ? 'ess' : next.preservation,
              essConfirmed: !capabilities.supportsShuffleTracking ? next.essConfirmed : false,
              engine: capabilities.supportsGluten ? next.engine : 'spark',
            });
          }}
        />
        <OptionFieldView {...props} input={{ ...input, platform }}
          field="platform"
          label="Plataforma"
          onChange={(next) => onChange(next.platform === 'oss' ? next : {
            ...next,
            manager: 'yarn',
            placement: next.placement === 'external' ? 'shared' : next.placement,
            preservation: defaultPreservation(next.version, 'yarn'),
            essConfirmed: false,
          })}
          options={[
            ['oss', 'Spark OSS'],
            ['dataproc', 'Google Dataproc · YARN'],
            ['emr', 'Amazon EMR en EC2 · YARN'],
          ]}
        />
        {!audit && <>
          <SegmentedField
            label="Tipo de carga"
            value={workload}
            options={[{ value: 'batch', label: 'Lotes' }, { value: 'streaming', label: 'Streaming' }]}
            onChange={(nextWorkload) => onChange({ ...input, workload: nextWorkload })}
          />
          <SegmentedField
            label="Motor"
            value={engine}
            options={sparkVersionInfo(version).supportsGluten
              ? [{ value: 'spark', label: 'Spark' }, { value: 'gluten', label: 'Gluten · Velox' }]
              : [{ value: 'spark', label: 'Spark' }]}
            onChange={(nextEngine) => onChange({ ...input, engine: nextEngine })}
          />
          <AutoField {...props} field="maxWorkers" label="Máximo de workers (autoscale)" help="maxWorkers"
            autoBadge="Opcional" autoDisplay={`Fijo (${input.workers || 1})`} />
          {workload === 'streaming' && <>
            <AutoField {...props} field="streamRowsPerSecond" label="Entrada estimada (filas/s)" autoBadge="Opcional" autoDisplay="Sin estimar" />
            <AutoField {...props} field="streamTriggerSeconds" label="Intervalo del trigger" unit="s" autoBadge="Opcional" autoDisplay="Sin estimar" />
            <AutoField {...props} field="streamBytesPerRow" label="Tamaño medio de fila" unit="bytes" autoBadge="Opcional" autoDisplay="Sin estimar" />
          </>}
        </>}
      </div>
    </details>

    {!isK8s && <details class="spark-details">
      <summary class="spark-summary">
        <span>Reglas del scheduler YARN</span>
        <span class="spark-summary-pill">{yarnRulesCount > 0 ? `${yarnRulesCount}/6 definidas` : 'Sin definir'}</span>
      </summary>
      <div class="spark-fields">
        <AutoField {...props} field="cpuMin" label="Mínimo de CPU por solicitud" unit="vcores" autoBadge="Opcional" autoDisplay="Sin definir" />
        <AutoField {...props} field="cpuStep" label="Incremento de CPU por solicitud" unit="vcores" autoBadge="Opcional" autoDisplay="Sin definir" />
        <AutoField {...props} field="cpuMax" label="Máximo de CPU por solicitud" unit="vcores" autoBadge="Opcional" autoDisplay="Sin definir" />
        <AutoField {...props} field="memoryMin" label="Mínimo de RAM por solicitud" unit="MiB" autoBadge="Opcional" autoDisplay="Sin definir" />
        <AutoField {...props} field="memoryStep" label="Incremento de RAM por solicitud" unit="MiB" autoBadge="Opcional" autoDisplay="Sin definir" />
        <AutoField {...props} field="memoryMax" label="Máximo de RAM por solicitud" unit="MiB" autoBadge="Opcional" autoDisplay="Sin definir" />
      </div>
    </details>}

    {!isK8s && <details class="spark-details">
      <summary class="spark-summary">
        <span>Cola YARN (CapacityScheduler)</span>
        <span class="spark-summary-pill">{input.queueName?.trim() || (hasQueueConfig ? 'Límites activos' : 'Sin cola')}</span>
      </summary>
      <div class="spark-form">
        <label class="spark-field">Pegar detalle de cola YARN (opcional)
          <textarea
            value={queueDump}
            spellcheck={false}
            autocomplete="off"
            placeholder="Effective Capacity: <memory:102400, vCores:64> (45.0%)"
            onInput={(event) => {
              setQueueDump(event.currentTarget.value);
              setQueueImportStatus('');
            }}
          />
          <small>No se guarda ni se incluye en enlaces compartibles.</small>
        </label>
        <div class="spark-toolbar">
          <button type="button" class="btn btn-secondary" disabled={!queueDump.trim()} onClick={importQueue}>Aplicar texto de cola</button>
          <button type="button" class="btn btn-secondary" onClick={clearQueue}>Limpiar cola</button>
        </div>
        {queueImportStatus && <p class="spark-detail" role="status">{queueImportStatus}</p>}
        <div class="spark-fields">
          <div class="spark-field">
            <label for="spark-queueName">Nombre de la cola</label>
            <input id="spark-queueName"
              value={input.queueName ?? ''}
              aria-invalid={issues.some((item) => item.field === 'queueName' && item.severity === 'error') ? 'true' : undefined}
              onInput={(event) => onChange({ ...input, queueName: event.currentTarget.value })}
            />
            <small class={issues.some((item) => item.field === 'queueName' && item.severity === 'error') ? 'spark-field-error' : ''}>
              {issues.find((item) => item.field === 'queueName' && item.severity === 'error')?.message
                ?? 'Opcional. Emite --queue / spark.yarn.queue.'}
            </small>
          </div>
          <AutoField {...props} field="queueMemMiB" label="Capacidad efectiva RAM (MiB)" unit="MiB" autoBadge="Opcional" autoDisplay="Sin límite" />
          <AutoField {...props} field="queueCpu" label="Capacidad efectiva vCores" unit="vcores" autoBadge="Opcional" autoDisplay="Sin límite" />
          <AutoField {...props} field="queueMaxMemMiB" label="Capacidad máxima RAM (MiB)" unit="MiB" autoBadge="Opcional" autoDisplay="Sin límite" />
          <AutoField {...props} field="queueMaxCpu" label="Capacidad máxima vCores" unit="vcores" autoBadge="Opcional" autoDisplay="Sin límite" />
          <AutoField {...props} field="queueUserLimitFactor" label="User Limit Factor" help="yarnQueue" autoDisplay="1" />
          <AutoField {...props} field="queueMinUserPct" label="Minimum User Limit" unit="%" autoDisplay="100 %" />
          <AutoField {...props} field="queueAmMaxMemMiB" label="Máx. RAM de AM por usuario (MiB)" unit="MiB" autoBadge="Opcional" autoDisplay="Sin límite" />
          <AutoField {...props} field="queueAmMaxCpu" label="Máx. vCores de AM por usuario" unit="vcores" autoBadge="Opcional" autoDisplay="Sin límite" />
          <label class="spark-check">
            <input type="checkbox"
              checked={input.queuePreemption ?? false}
              onChange={(event) => onChange({ ...input, queuePreemption: event.currentTarget.checked })}
            />
            Preemption habilitada en la cola
          </label>
        </div>
      </div>
    </details>}
  </section>;
}
