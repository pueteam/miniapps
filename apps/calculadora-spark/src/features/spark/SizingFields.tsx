import type { FormProps } from './ClusterForm';
import { AutoField } from './AutoField';
import { SegmentedField } from './SegmentedField';
import { StepperField } from './StepperField';
import { DEFAULT_SPARK_VERSION, defaultOverheadFactor, sparkVersionInfo } from './resources';
import { formatMiB } from './MemoryBars';
import type { SizingResult } from './sizing';

function propOf(result: SizingResult | undefined, key: string): string | undefined {
  return result?.properties.find((item) => item.key === key)?.value;
}

function formatPropMiB(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const match = /^(\d+)m$/i.exec(raw.trim());
  return match ? formatMiB(Number(match[1])) : raw;
}

export function SizingFields(props: FormProps & { result?: SizingResult }) {
  const { input, onChange, result } = props;
  const version = input.version ?? DEFAULT_SPARK_VERSION;
  const { supportsMinOverhead, supportsOverheadFactor, supportsShuffleTracking } = sparkVersionInfo(version);
  const showOverheadFactor = supportsOverheadFactor || input.manager === 'kubernetes';
  const gluten = input.engine === 'gluten';
  const factorText = defaultOverheadFactor(input).toLocaleString('es-ES', { minimumFractionDigits: 2 });
  const autoInstances = propOf(result, 'spark.executor.instances')
    ?? (result?.queue
      ? String(result.queue.preemptionEnabled && result.queue.guaranteedCapacity > 0
        ? result.queue.guaranteedCapacity
        : result.queue.burstCapacity)
      : result?.fit?.capacity !== undefined ? String(result.fit.capacity) : undefined);
  const autoDynamicMax = propOf(result, 'spark.dynamicAllocation.maxExecutors')
    ?? (result?.queue
      ? String(result.queue.burstCapacity)
      : result?.fit?.capacity !== undefined ? String(result.fit.capacity) : undefined);
  const autoExecCores = propOf(result, 'spark.executor.cores') ?? (input.language === 'pyspark' ? '4' : '5');
  const autoExecHeap = result?.memory?.heapMiB !== undefined
    ? formatMiB(result.memory.heapMiB)
    : 'Propuesta automática';
  const autoExecOverhead = result?.memory?.overheadMiB !== undefined
    ? formatMiB(result.memory.overheadMiB)
    : `Factor ${factorText}`;
  const autoDriverOverhead = formatPropMiB(
    propOf(result, 'spark.driver.memoryOverhead'),
    `Factor ${factorText}`,
  );
  const autoAmOverhead = formatPropMiB(propOf(result, 'spark.yarn.am.memoryOverhead'), '384 MiB');
  const advancedKeys: (keyof typeof input)[] = [
    ...(input.mode === 'cluster' ? ['driverOverhead'] as const : []),
    ...(input.mode === 'cluster' && input.driverOverhead === '' ? [
      ...(showOverheadFactor ? ['driverFactor'] as const : []),
      ...(supportsMinOverhead ? ['driverMinimumOverhead'] as const : []),
    ] as (keyof typeof input)[] : []),
    ...(input.mode === 'cluster' && input.manager === 'kubernetes' ? ['driverRequest'] as const : []),
    ...(input.manager === 'yarn' && input.mode === 'client' ? ['amCores', 'amHeap', 'amOverhead'] as const : []),
    ...(input.manager === 'kubernetes' ? ['executorRequest'] as const : []),
    'executorOverhead',
    ...(input.executorOverhead === '' ? [
      ...(showOverheadFactor ? ['executorFactor'] as const : []),
      ...(supportsMinOverhead ? ['executorMinimumOverhead'] as const : []),
    ] as (keyof typeof input)[] : []),
    ...(!gluten ? ['offHeap'] as const : []),
    ...(input.language === 'pyspark' ? ['pythonMemory'] as const : []),
  ];
  const manualAdvancedCount = advancedKeys.filter((key) => String(input[key] ?? '').trim() !== '').length;
  const hasShuffle = String(input.shuffleGiB ?? '').trim() !== '';

  return <section class="card spark-panel" aria-labelledby="spark-sizing">
    <h2 id="spark-sizing">Driver y executors</h2>
    <fieldset class="spark-group">
      <legend>Asignación</legend>
      <div class="spark-fields">
        <SegmentedField
          label="Política de executors"
          help="allocation"
          value={input.allocation}
          options={[{ value: 'static', label: 'Estática' }, { value: 'dynamic', label: 'Dinámica' }]}
          onChange={(allocation) => onChange({ ...input, allocation })}
        />
        {input.allocation === 'static'
          ? <AutoField {...props} field="instances" label="Executors estáticos"
              autoDisplay={autoInstances ? `${autoInstances} executors` : 'Capacidad calculada'} />
          : <>
              <div class="spark-triple-row">
                <AutoField {...props} field="dynamicMin" label="Mínimos" autoDisplay="0" />
                <AutoField {...props} field="dynamicInitial" label="Iniciales" autoDisplay="1" />
                <AutoField {...props} field="dynamicMax" label="Máximos" autoDisplay={autoDynamicMax ?? 'Capacidad'} />
              </div>
              {input.manager === 'yarn' && <>
                <SegmentedField
                  spanFull
                  label="Preservación del shuffle"
                  help="preservation"
                  value={supportsShuffleTracking ? input.preservation : 'ess'}
                  options={supportsShuffleTracking
                    ? [
                        { value: 'tracking', label: 'Shuffle tracking' },
                        { value: 'ess', label: 'External Shuffle Service (ESS)' },
                      ]
                    : [{ value: 'ess', label: 'ESS · obligatorio en Spark 2.4' }]}
                  onChange={(preservation) => onChange({ ...input, preservation })}
                />
                {(input.preservation === 'ess' || !supportsShuffleTracking) && <label class="spark-check">
                  <input
                    type="checkbox"
                    checked={input.essConfirmed}
                    onChange={(event) => onChange({
                      ...input,
                      preservation: 'ess',
                      essConfirmed: event.currentTarget.checked,
                    })}
                  />
                  ESS está instalado y habilitado
                </label>}
              </>}
            </>}
      </div>
    </fieldset>

    <fieldset class="spark-group">
      <legend>Recursos de driver y executors</legend>
      <div class="spark-fields">
        {input.mode === 'cluster' && <StepperField {...props}
          field="driverCores"
          label="Cores del driver"
          unit="cores"
          min={1}
          presets={[{ value: 1 }, { value: 2 }, { value: 4 }]}
        />}
        <StepperField {...props}
          field="driverHeap"
          label="Heap del driver"
          unit="MiB"
          min={512}
          step={512}
          presets={[
            { value: 1024, label: '1 GiB' },
            { value: 2048, label: '2 GiB' },
            { value: 4096, label: '4 GiB' },
            { value: 8192, label: '8 GiB' },
          ]}
        />
        <AutoField {...props} field="executorCores" label="Cores por executor" help="executorCores" unit="cores"
          autoDisplay={`${autoExecCores} cores`} />
        <AutoField {...props} field="executorHeap" label="Heap por executor" unit="MiB" autoDisplay={autoExecHeap} />
        {gluten && <StepperField {...props}
          field="offHeap"
          label="Reserva off-heap"
          help="offHeap"
          unit="MiB"
          min={512}
          step={512}
          presets={[{ value: 1024, label: '1 GiB' }, { value: 2048, label: '2 GiB' }, { value: 4096, label: '4 GiB' }]}
          hint="Obligatoria para Apache Gluten · Velox."
        />}
      </div>
    </fieldset>

    <details class="spark-details" open={hasShuffle || undefined} role="group" aria-labelledby="spark-shuffle-heading">
      <summary class="spark-summary">
        <span id="spark-shuffle-heading">Shuffle por etapa</span>
        <span class="spark-summary-pill">{result?.shuffle ? `${result.shuffle.partitions} particiones` : 'Opcional'}</span>
      </summary>
      <div class="spark-fields">
        <AutoField {...props} field="shuffleGiB" label="Shuffle por etapa" help="shuffle" unit="GiB"
          autoBadge="Opcional" autoDisplay="Sin estimar" />
        <StepperField {...props}
          field="targetMiB"
          label="Tamaño objetivo de partición"
          help="targetMiB"
          unit="MiB"
          min={16}
          step={32}
          presets={[{ value: 64 }, { value: 128 }, { value: 256 }]}
        />
      </div>
    </details>

    <details class="spark-details">
      <summary class="spark-summary">
        <span>Overheads, requests y memoria avanzada</span>
        <span class="spark-summary-pill">
          {manualAdvancedCount > 0
            ? `${manualAdvancedCount} ${manualAdvancedCount === 1 ? 'ajuste manual' : 'ajustes manuales'}`
            : 'Todo en auto'}
        </span>
      </summary>
      <div class="spark-fields">
        {input.mode === 'cluster' && <>
          <AutoField {...props} field="driverOverhead" label="Overhead del driver" unit="MiB"
            autoDisplay={autoDriverOverhead} />
          {input.driverOverhead === '' && <>
            {showOverheadFactor && <AutoField {...props} field="driverFactor" label="Factor de overhead del driver"
              autoDisplay={`${factorText} (Spark ${version})`} />}
            {supportsMinOverhead && <AutoField {...props} field="driverMinimumOverhead"
              label="Mínimo overhead del driver" unit="MiB" autoDisplay="384 MiB" />}
          </>}
          {input.manager === 'kubernetes' && <AutoField {...props}
            field="driverRequest"
            label="Request CPU del driver (K8s)"
            inputMode="text"
            autoDisplay={`${input.driverCores || 1} cores`}
            hint="Admite cores o millicores (ej. 500m)."
          />}
        </>}
        {input.manager === 'yarn' && input.mode === 'client' && <>
          <AutoField {...props} field="amCores" label="vcores del ApplicationMaster" autoDisplay="1 vcore" />
          <AutoField {...props} field="amHeap" label="Heap del ApplicationMaster" unit="MiB" autoDisplay="512 MiB" />
          <AutoField {...props} field="amOverhead" label="Overhead del ApplicationMaster" unit="MiB" autoDisplay={autoAmOverhead} />
        </>}
        {input.manager === 'kubernetes' && <AutoField {...props}
          field="executorRequest"
          label="Request CPU por executor (K8s)"
          help="executorRequest"
          inputMode="text"
          autoDisplay={`${autoExecCores} cores`}
          hint="Admite cores o millicores (ej. 2000m)."
        />}
        <AutoField {...props} field="executorOverhead" label="Overhead por executor" help="overhead" unit="MiB"
          autoDisplay={autoExecOverhead} />
        {input.executorOverhead === '' && <>
          {showOverheadFactor && <AutoField {...props} field="executorFactor" label="Factor de overhead por executor"
            autoDisplay={`${factorText} (Spark ${version})`} />}
          {supportsMinOverhead && <AutoField {...props} field="executorMinimumOverhead"
            label="Mínimo overhead por executor" unit="MiB" autoDisplay="384 MiB" />}
        </>}
        {!gluten && <AutoField {...props} field="offHeap" label="Reserva off-heap" help="offHeap" unit="MiB"
          autoBadge="Opcional" autoDisplay="Desactivada (0)" />}
        {input.language === 'pyspark' && <AutoField {...props} field="pythonMemory"
          label="Memoria explícita PySpark" unit="MiB" autoBadge="Opcional" autoDisplay="Sin límite explícito" />}
      </div>
    </details>
  </section>;
}
