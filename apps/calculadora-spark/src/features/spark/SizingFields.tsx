import { NumberField, OptionFieldView, type FormProps } from './ClusterForm';
import { DEFAULT_SPARK_VERSION, sparkVersionInfo } from './resources';

export function SizingFields(props: FormProps) {
  const { input } = props;
  const version = input.version ?? DEFAULT_SPARK_VERSION;
  const { supportsMinOverhead } = sparkVersionInfo(version);
  const gluten = input.engine === 'gluten';

  return <section class="card spark-panel" aria-labelledby="spark-sizing">
    <h2 id="spark-sizing">Driver y executors</h2>
      <fieldset class="spark-group">
        <legend>Asignación</legend>
        <div class="spark-fields">
          <OptionFieldView {...props} field="allocation" label="Asignación de executors" options={ [['static', 'Estática'], ['dynamic', 'Dinámica']] } />
          {input.allocation === 'static' ? <NumberField {...props} field="instances" label="Executors estáticos" hint="Vacío: capacidad calculada." /> : <>
            <NumberField {...props} field="dynamicMin" label="Executors mínimos" hint="Por defecto: 0." />
            <NumberField {...props} field="dynamicInitial" label="Executors iniciales" hint="Por defecto: 1." />
            <NumberField {...props} field="dynamicMax" label="Executors máximos" hint="Vacío: capacidad calculada." />
            {input.manager === 'yarn' && <>
              <OptionFieldView {...props} field="preservation" label="Preservación del shuffle" help="preservation" options={ [['tracking', 'Shuffle tracking'], ['ess', 'External Shuffle Service (ESS)']] } />
              {input.preservation === 'ess' && <label class="spark-check">
                <input type="checkbox" checked={input.essConfirmed} onChange={(event) => props.onChange({ ...input, essConfirmed: event.currentTarget.checked })} />
                ESS está instalado y habilitado
              </label>}
            </>}
          </>}
        </div>
      </fieldset>
      <fieldset class="spark-group">
        <legend>Recursos de driver y executors</legend>
        <div class="spark-fields">
          {input.mode === 'cluster' && <NumberField {...props} field="driverCores" label="Cores del driver" />}
          <NumberField {...props} field="driverHeap" label="Heap del driver (MiB)" />
          <NumberField {...props} field="executorCores" label="Cores de Spark por executor" hint="Vacío: propuesta automática." />
          <NumberField {...props} field="executorHeap" label="Heap por executor (MiB)" hint="Vacío: propuesta automática." />
          {gluten && <NumberField {...props} field="offHeap" label="Reserva off-heap (MiB)" help="offHeap" hint="Obligatoria para Apache Gluten · Velox." />}
        </div>
      </fieldset>
      <fieldset class="spark-group">
        <legend>Shuffle por etapa</legend>
        <div class="spark-fields">
          <NumberField {...props} field="shuffleGiB" label="Shuffle por etapa (GiB)" help="shuffle" hint="Opcional. Usa el volumen medido o una estimación." />
          <NumberField {...props} field="targetMiB" label="Tamaño objetivo de partición (MiB)" />
        </div>
      </fieldset>
    <details class="spark-details">
      <summary>Solicitudes y reservas de memoria</summary>
      <div class="spark-fields">
        {input.mode === 'cluster' && <>
          <NumberField {...props} field="driverOverhead" label="Overhead del driver (MiB)" hint="Vacío: se aplica el factor." />
          {input.driverOverhead === '' && <>
            <NumberField {...props} field="driverFactor" label="Factor de overhead del driver" hint={`Vacío: valor de Spark ${version}.`} />
            {supportsMinOverhead && <NumberField {...props} field="driverMinimumOverhead" label="Mínimo de overhead del driver (MiB)" hint="Spark 4 · Por defecto: 384 MiB." />}
          </>}
          {input.manager === 'kubernetes' && <NumberField {...props} field="driverRequest" label="Request de CPU del driver" hint="Vacío: cores del driver. Admite millicores." />}
        </>}
        {input.manager === 'yarn' && input.mode === 'client' && <>
          <NumberField {...props} field="amCores" label="vcores del ApplicationMaster" hint="Por defecto: 1." />
          <NumberField {...props} field="amHeap" label="Heap del ApplicationMaster (MiB)" hint="Por defecto: 512 MiB." />
          <NumberField {...props} field="amOverhead" label="Overhead del ApplicationMaster (MiB)" hint="Vacío: factor 0,10 y mínimo 384 MiB." />
        </>}
        {input.manager === 'kubernetes' && <NumberField {...props} field="executorRequest" label="Request de CPU por executor" help="executorRequest" hint="Vacío: cores de Spark por executor. Admite millicores." />}
        <NumberField {...props} field="executorOverhead" label="Overhead por executor (MiB)" help="overhead" hint="Vacío: se aplica el factor." />
        {input.executorOverhead === '' && <>
          <NumberField {...props} field="executorFactor" label="Factor de overhead por executor" hint={`Vacío: valor de Spark ${version}.`} />
          {supportsMinOverhead && <NumberField {...props} field="executorMinimumOverhead" label="Mínimo de overhead por executor (MiB)" hint="Spark 4 · Por defecto: 384 MiB." />}
        </>}
        {!gluten && <NumberField {...props} field="offHeap" label="Reserva off-heap (MiB)" help="offHeap" />}
        {input.language === 'pyspark' && <NumberField {...props} field="pythonMemory" label="Memoria explícita para PySpark (MiB)" />}
      </div>
    </details>
  </section>;
}