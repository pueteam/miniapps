import { useState } from 'preact/hooks';
import type { DimensionInput, Issue, Numeric, PlacementKind } from './types';
import { DEFAULT_SPARK_VERSION, SPARK_VERSIONS, sparkVersions } from './resources';
import { parseYarnQueueText } from './queue';
import { HelpTip, type HelpTopic } from './HelpTip';

const versionOptions = sparkVersions.map((version) => [version, SPARK_VERSIONS[version].label] as const);

type NumericField = { [K in keyof DimensionInput]-?: NonNullable<DimensionInput[K]> extends Numeric ? K : never }[keyof DimensionInput];
type OptionField = 'manager' | 'mode' | 'language' | 'budget' | 'placement' | 'allocation' | 'preservation' | 'version' | 'platform' | 'workload' | 'engine';

export interface FormProps {
  input: DimensionInput;
  onChange: (input: DimensionInput) => void;
  issues: Issue[];
}

export function NumberField({ input, onChange, issues, field, label, hint, help }: FormProps & {
  field: NumericField; label: string; hint?: string; help?: HelpTopic;
}) {
  const error = issues.find((item) => item.field === field && item.severity === 'error');
  const id = `spark-${field}`;
  return <div class="spark-field">
    <span class="spark-label-row">
      <label for={id}>{label}</label>
      {help && <HelpTip topic={help} label={label} />}
    </span>
    <input id={id} inputMode={field === 'executorRequest' || field === 'driverRequest' ? 'text' : 'decimal'}
      value={input[field] ?? ''} aria-invalid={error ? 'true' : undefined}
      aria-describedby={error || hint ? `${id}-hint` : undefined}
      onInput={(event) => onChange({ ...input, [field]: event.currentTarget.value })} />
    {(error || hint) && <small id={`${id}-hint`} class={error ? 'spark-field-error' : ''}>{error?.message ?? hint}</small>}
  </div>;
}

export function OptionFieldView<T extends OptionField>({ input, onChange, field, label, options, help }: FormProps & {
  field: T; label: string; options: readonly (readonly [DimensionInput[T], string])[]; help?: HelpTopic;
}) {
  const id = `spark-${field}`;
  return <div class="spark-field">
    <span class="spark-label-row">
      <label for={id}>{label}</label>
      {help && <HelpTip topic={help} label={label} />}
    </span>
    <select id={id} value={input[field]} onChange={(event) => onChange({ ...input, [field]: event.currentTarget.value })}>
      {options.map(([value, caption]) => <option key={value} value={value}>{caption}</option>)}
    </select>
  </div>;
}

export function ClusterForm(props: FormProps & { audit?: boolean }) {
  const { input, onChange, audit } = props;
  const isK8s = input.manager === 'kubernetes';
  const useAm = input.manager === 'yarn' && input.mode === 'client';
  const external = isK8s && input.mode === 'client';
  const coordinatorName = useAm ? 'ApplicationMaster' : 'driver';
  const placementOptions: [PlacementKind, string][] = [
    ['shared', 'Comparte un worker'], ['dedicated', 'Nodo dedicado'], ['accounted', 'Ya descontado de un worker'],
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
      queueName: '', queueMemMiB: '', queueCpu: '', queueMaxMemMiB: '', queueMaxCpu: '',
      queueUserLimitFactor: '', queueMinUserPct: '', queueAmMaxMemMiB: '', queueAmMaxCpu: '',
      queuePreemption: false,
    });
    setQueueDump('');
    setQueueImportStatus('');
  }
  return <section class="card spark-panel" aria-labelledby="spark-cluster">
    <h2 id="spark-cluster">Clúster y presupuesto</h2>
    <div class="spark-fields">
      <OptionFieldView {...props} onChange={(next) => onChange({ ...next, placement: next.placement === 'external' && next.manager === 'yarn' ? 'shared' : next.placement, preservation: 'tracking', essConfirmed: false })}
        field="manager" label="Gestor" options={ [['kubernetes', 'Kubernetes'], ['yarn', 'YARN']] } />
      <OptionFieldView {...props} onChange={(next) => onChange({ ...next, placement: next.placement === 'external' && next.mode === 'cluster' ? 'shared' : next.placement })}
        field="mode" label="Modo de despliegue" options={ [['cluster', 'Cluster'], ['client', 'Client']] } />
      <OptionFieldView {...props} field="language" label="Entorno de ejecución" options={ [['pyspark', 'PySpark'], ['jvm', 'JVM']] } />
      <NumberField {...props} field="workers" label="Número de workers" />
      <OptionFieldView {...props} field="budget" label="Origen del presupuesto" help="budget" options={ [
        ['available', 'Disponible para el job'], ['total', 'Total asignable del nodo'], ['vm', 'Tamaño bruto de la VM'],
      ] } />
      <NumberField {...props} field="workerCpu" label={isK8s ? 'CPU por worker (cores)' : 'vcores por worker'} hint={isK8s ? 'Admite hasta tres decimales.' : undefined} />
      <NumberField {...props} field="workerGiB" label="RAM por worker (GiB)" />
      {input.budget !== 'available' && <>
        <NumberField {...props} field="reserveCpu" label="Reserva común de CPU por worker" hint={input.budget === 'vm' ? 'Por defecto: 1 core.' : 'Por defecto: 0.'} />
        <NumberField {...props} field="reserveMiB" label="Reserva común de RAM por worker (MiB)" hint={input.budget === 'vm' ? 'Por defecto: 1024 MiB.' : 'Por defecto: 0.'} />
      </>}
      <OptionFieldView {...props} field="placement" label={`Ubicación del ${coordinatorName}`} help="placement" options={placementOptions} />
      {(input.placement === 'dedicated' || input.placement === 'accounted') && <>
        <NumberField {...props} field="coordinatorCpu" label={input.placement === 'accounted' ? 'CPU restante en el worker del coordinador' : 'CPU disponible del nodo dedicado'} />
        <NumberField {...props} field="coordinatorGiB" label={input.placement === 'accounted' ? 'RAM restante en el worker del coordinador (GiB)' : 'RAM disponible del nodo dedicado (GiB)'} />
      </>}
      {external && (input.placement === 'shared' || input.placement === 'dedicated') && <>
        <NumberField {...props} field="driverRequest" label="Request de CPU del pod existente" hint="En cores o millicores, por ejemplo 500m." />
        <NumberField {...props} field="clientPodMiB" label="Request de RAM del pod existente (MiB)" />
      </>}
    </div>
    <details class="spark-details">
      <summary>Versión, plataforma y carga</summary>
      <div class="spark-fields">
        <OptionFieldView {...props} input={{ ...input, version: input.version ?? DEFAULT_SPARK_VERSION }} field="version" label="Versión de Spark"
          options={versionOptions} />
        <OptionFieldView {...props} input={{ ...input, platform: input.platform ?? 'oss' }} field="platform" label="Plataforma"
          onChange={(next) => onChange(next.platform === 'oss' ? next : { ...next, manager: 'yarn', placement: next.placement === 'external' ? 'shared' : next.placement, preservation: 'tracking', essConfirmed: false })}
          options={ [['oss', 'Spark OSS'], ['dataproc', 'Google Dataproc · YARN'], ['emr', 'Amazon EMR en EC2 · YARN']] } />
        {!audit && <><OptionFieldView {...props} input={{ ...input, workload: input.workload ?? 'batch' }} field="workload" label="Carga"
          options={ [['batch', 'Lotes'], ['streaming', 'Structured Streaming · microlotes']] } />
        <OptionFieldView {...props} input={{ ...input, engine: input.engine ?? 'spark' }} field="engine" label="Motor"
          options={ [['spark', 'Spark'], ['gluten', 'Apache Gluten · Velox']] } />
        <NumberField {...props} field="maxWorkers" label="Máximo de workers" help="maxWorkers" hint="En blanco usa un tamaño fijo. Si indicas un máximo, Número de workers es el mínimo." />
        {input.workload === 'streaming' && <>
          <NumberField {...props} field="streamRowsPerSecond" label="Entrada estimada (filas/s)" />
          <NumberField {...props} field="streamTriggerSeconds" label="Intervalo del trigger (s)" />
          <NumberField {...props} field="streamBytesPerRow" label="Tamaño medio de una fila (bytes)" />
        </>}</>}
      </div>
    </details>
    {!isK8s && <details class="spark-details">
      <summary>Reglas del scheduler YARN</summary>
      <div class="spark-fields">
        <NumberField {...props} field="cpuMin" label="Mínimo por solicitud (vcores)" />
        <NumberField {...props} field="cpuStep" label="Incremento por solicitud (vcores)" />
        <NumberField {...props} field="cpuMax" label="Máximo por solicitud (vcores)" />
        <NumberField {...props} field="memoryMin" label="Mínimo por solicitud (MiB)" />
        <NumberField {...props} field="memoryStep" label="Incremento por solicitud (MiB)" />
        <NumberField {...props} field="memoryMax" label="Máximo por solicitud (MiB)" />
      </div>
    </details>}
    {!isK8s && <details class="spark-details">
      <summary>Cola YARN (CapacityScheduler)</summary>
      <div class="spark-form">
        <label class="spark-field">Pegar detalle de cola YARN (opcional)
          <textarea
            value={queueDump}
            spellcheck={false}
            autocomplete="off"
            placeholder="Effective Capacity: <memory:102400, vCores:64> (45.0%)"
            onInput={(event) => { setQueueDump(event.currentTarget.value); setQueueImportStatus(''); }}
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
            <input
              id="spark-queueName"
              value={input.queueName ?? ''}
              aria-invalid={props.issues.some((item) => item.field === 'queueName' && item.severity === 'error') ? 'true' : undefined}
              onInput={(event) => onChange({ ...input, queueName: event.currentTarget.value })}
            />
            <small class={props.issues.some((item) => item.field === 'queueName' && item.severity === 'error') ? 'spark-field-error' : ''}>
              {props.issues.find((item) => item.field === 'queueName' && item.severity === 'error')?.message ?? 'Opcional. Emite --queue / spark.yarn.queue.'}
            </small>
          </div>
          <NumberField {...props} field="queueMemMiB" label="Capacidad efectiva RAM (MiB)" />
          <NumberField {...props} field="queueCpu" label="Capacidad efectiva vCores" />
          <NumberField {...props} field="queueMaxMemMiB" label="Capacidad máxima RAM (MiB)" />
          <NumberField {...props} field="queueMaxCpu" label="Capacidad máxima vCores" />
          <NumberField {...props} field="queueUserLimitFactor" label="User Limit Factor" help="yarnQueue" hint="Por defecto: 1." />
          <NumberField {...props} field="queueMinUserPct" label="Minimum User Limit (%)" hint="Por defecto: 100." />
          <NumberField {...props} field="queueAmMaxMemMiB" label="Máx. RAM de AM por usuario (MiB)" />
          <NumberField {...props} field="queueAmMaxCpu" label="Máx. vCores de AM por usuario" />
          <label class="spark-check">
            <input
              type="checkbox"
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
