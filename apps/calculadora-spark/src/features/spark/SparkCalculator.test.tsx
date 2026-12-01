// @vitest-environment jsdom
import '../../test/setup';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, expect, test, vi } from 'vitest';
import { SparkCalculator } from './SparkCalculator';
import { formatMiB } from './MemoryBars';
import { defaults } from './resources';
import { makeSizingUrl } from './share';

afterEach(() => vi.unstubAllGlobals());

const localUrl = new URL('https://example.test/miniapps/calculadora-spark/');

test('an invalid edit removes stale exports', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  expect((screen.getByRole('button', { name: 'Copiar configuración' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.input(screen.getByLabelText('Número de workers'), { target: { value: '0' } });
  expect(screen.getByLabelText('Número de workers').getAttribute('aria-invalid')).toBe('true');
  expect((screen.getByRole('button', { name: 'Copiar configuración' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText(/spark.executor.instances=/)).toBeNull();
  expect(screen.getByText(/Corrige los campos marcados/)).toBeTruthy();
});

test('shows the node and executor memory behind the automatic heap adjustment', () => {
  render(<SparkCalculator initialUrl={localUrl} initialInput={{ ...defaults, workers: 1, workerCpu: 8, workerGiB: 8,
    driverHeap: 4736, driverOverhead: 384, executorCores: 4, executorOverhead: 384 }} />);
  const node = screen.getByRole('group', { name: 'Worker con coordinador' });
  const executor = screen.getByRole('group', { name: 'Memoria por executor' });
  expect(within(node).getByText(/Coordinador: 5120 MiB \(5 GiB\)/)).toBeTruthy();
  expect(within(node).getByText(/Executors: 3072 MiB \(3 GiB\)/)).toBeTruthy();
  expect(within(node).getByText(/Remanente: 0 MiB/)).toBeTruthy();
  expect(within(executor).getByText(/Heap: 2688 MiB \(2,63 GiB\)/)).toBeTruthy();
  expect(within(executor).getByText(/Overhead: 384 MiB/)).toBeTruthy();
  expect(within(executor).getByText(/Execution \+ Storage: .*ref\. Storage \d+ MiB/)).toBeTruthy();
});

test('clipboard rejection leaves the export text available', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('unavailable')) } });
  render(<SparkCalculator initialUrl={localUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Copiar configuración' }));
  await waitFor(() => expect(screen.getByText(/No se pudo copiar/)).toBeTruthy());
  expect(screen.getByLabelText('Configuración generada').textContent).toContain('spark.executor.instances');
});

test('an estimate shared from a YARN session requires confirmation again', () => {
  const url = makeSizingUrl(localUrl, { ...defaults, manager: 'yarn', acceptedEstimate: true });
  render(<SparkCalculator initialUrl={url} />);
  const copy = screen.getByRole('button', { name: 'Copiar configuración' }) as HTMLButtonElement;
  expect(copy.disabled).toBe(true);
  const reason = screen.getByText(/Confirma la estimación de YARN/);
  expect(copy.getAttribute('aria-describedby')).toBe(reason.id);
  fireEvent.click(screen.getByRole('checkbox', { name: /Acepto la estimación/ }));
  expect(copy.disabled).toBe(false);
  expect(screen.queryByText(/Confirma la estimación de YARN/)).toBeNull();
});

test('audits literal text without propagating unsupported content', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Auditar' }));
  expect(screen.getByText(/Pega spark-defaults.conf o confirma/)).toBeTruthy();
  const value = 'custom.secret <img src=x>private';
  const editor = screen.getByLabelText('Contenido de spark-defaults.conf') as HTMLTextAreaElement;
  fireEvent.input(editor, { target: { value } });
  expect(screen.queryByText(/Pega spark-defaults.conf o confirma/)).toBeNull();
  expect(editor.value).toBe(value);
  expect(document.querySelector('img[src="x"]')).toBeNull();
  expect(screen.queryByText('private')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copiar configuración' })).toBeNull();
});

test('shows the base worker budget and the limiting resource for a viable fit', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  expect(screen.getByText(/Presupuesto por worker: 16 CPU y 65536 MiB \(64 GiB\)/)).toBeTruthy();
  expect(screen.getByText(/Recursos limitantes:/)).toBeTruthy();
});

test('imports YARN queue details from pasted CapacityScheduler text', () => {
  render(<SparkCalculator initialUrl={localUrl} initialInput={{ ...defaults, manager: 'yarn' }} />);
  fireEvent.click(screen.getByText('Cola YARN (CapacityScheduler)'));
  fireEvent.input(screen.getByPlaceholderText('Effective Capacity: <memory:102400, vCores:64> (45.0%)'), {
    target: { value: '### root.etl\nEffective Capacity: <memory:34000, vCores:20>\nConfigured User Limit Factor: 1.5' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar texto de cola' }));
  expect((screen.getByLabelText('Nombre de la cola') as HTMLInputElement).value).toBe('root.etl');
  expect((screen.getByLabelText('Capacidad efectiva RAM (MiB)') as HTMLInputElement).value).toBe('34000');
  expect((screen.getByLabelText('Capacidad efectiva vCores') as HTMLInputElement).value).toBe('20');
  expect((screen.getByLabelText('User Limit Factor') as HTMLInputElement).value).toBe('1.5');
  expect(screen.getByText('Importados 4 campo(s) de root.etl.')).toBeTruthy();
  expect(screen.getByText('Capacidad en cola (root.etl)')).toBeTruthy();
  expect(screen.getByText('Techo físico de nodos')).toBeTruthy();
});

test('prevents sharing an invalid option before it is acknowledged', () => {
  render(<SparkCalculator initialUrl={new URL('?v=1&manager=errata', localUrl)} />);
  const share = screen.getByRole('button', { name: 'Copiar enlace' }) as HTMLButtonElement;
  const copy = screen.getByRole<HTMLButtonElement>('button', { name: 'Copiar configuración' });
  expect(share.disabled).toBe(true);
  expect(copy.disabled).toBe(true);
  expect(document.getElementById(copy.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(/opciones del enlace/);
  fireEvent.click(screen.getByRole('button', { name: 'Usar opciones mostradas' }));
  expect(share.disabled).toBe(false);
  expect(copy.disabled).toBe(false);
});

test.each([
  { input: { executorHeap: 100_000 }, reason: /no cabe en el presupuesto/ },
  { input: { placement: 'dedicated' as const }, reason: /Completa los datos que faltan/ },
])('describes the export blocker for $input', ({ input, reason }) => {
  render(<SparkCalculator initialUrl={localUrl} initialInput={{ ...defaults, ...input }} />);
  const copy = screen.getByRole<HTMLButtonElement>('button', { name: 'Copiar configuración' });
  expect(copy.disabled).toBe(true);
  expect(document.getElementById(copy.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(reason);
});

test('describes pending ESS as a confirmation rather than a capacity problem', () => {
  render(<SparkCalculator initialUrl={localUrl} initialInput={{
    ...defaults, manager: 'yarn', allocation: 'dynamic', preservation: 'ess',
    cpuMin: 1, cpuStep: 1, cpuMax: 16, memoryMin: 1, memoryStep: 1, memoryMax: 65536,
  }} />);
  const copy = screen.getByRole<HTMLButtonElement>('button', { name: 'Copiar configuración' });
  expect(copy.disabled).toBe(true);
  expect(document.getElementById(copy.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(/ESS.+confirmación/);
  fireEvent.click(screen.getByRole('checkbox', { name: 'ESS está instalado y habilitado' }));
  expect(copy.disabled).toBe(false);
});

test('restores the audit guide when the confirmed value is cleared', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Auditar' }));
  const guide = /Pega spark-defaults.conf o confirma/;
  const effective = screen.getByLabelText(/Valor efectivo confirmado/);
  fireEvent.input(effective, { target: { value: 'k8s://https://example.test' } });
  expect(screen.queryByText(guide)).toBeNull();
  expect(screen.getByRole('status').textContent).toMatch(/Encaje físico/);
  fireEvent.input(effective, { target: { value: '' } });
  expect(screen.getByText(guide)).toBeTruthy();
});

test('offers the operator manifest and audits commands and metrics through the UI', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  fireEvent.click(screen.getByRole('tab', { name: 'Spark Operator · YAML' }));
  expect(screen.getByLabelText('Configuración generada').textContent).toContain('kind: SparkApplication');
  fireEvent.click(screen.getByRole('button', { name: 'Auditar' }));
  fireEvent.change(screen.getByLabelText('Formato de entrada'), { target: { value: 'submit' } });
  fireEvent.input(screen.getByLabelText('Comando spark-submit'), { target: { value: 'spark-submit --executor-memory 4g job.py' } });
  fireEvent.click(screen.getByText('Propiedades auditadas'));
  expect(screen.getByText('Comando')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Métricas' }));
  expect(screen.queryByLabelText('Número de workers')).toBeNull();
  fireEvent.input(screen.getByLabelText('JSON de métricas'), { target: { value: '[{"stageId":1,"diskBytesSpilled":1048576}]' } });
  fireEvent.click(screen.getByRole('button', { name: 'Analizar métricas' }));
  expect(screen.getByText(/Se ha observado spill a disco/)).toBeTruthy();
});

test('offers three clearly separated modes and isolates metrics from cluster sizing fields', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  const mode = screen.getByRole('group', { name: 'Modo de la calculadora' });
  expect(within(mode).getByRole('button', { name: 'Dimensionar' })).toBeTruthy();
  expect(within(mode).getByRole('button', { name: 'Auditar' })).toBeTruthy();
  expect(within(mode).getByRole('button', { name: 'Métricas' })).toBeTruthy();
  fireEvent.click(within(mode).getByRole('button', { name: 'Métricas' }));
  expect(screen.getByLabelText('JSON de métricas')).toBeTruthy();
  expect(screen.queryByLabelText('Número de workers')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Resultado del dimensionamiento' })).toBeNull();
});

test('restores the complete scenario to defaults and then disables reset', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  const reset = screen.getByRole('button', { name: 'Restablecer' }) as HTMLButtonElement;
  expect(reset.disabled).toBe(true);
  fireEvent.input(screen.getByLabelText('Número de workers'), { target: { value: '7' } });
  expect(reset.disabled).toBe(false);
  fireEvent.click(reset);
  expect((screen.getByLabelText('Número de workers') as HTMLInputElement).value).toBe('4');
  expect(reset.disabled).toBe(true);
});

test('groups sizing fields into scannable sections', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  expect(screen.getByRole('group', { name: 'Asignación' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Recursos de driver y executors' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Shuffle por etapa' })).toBeTruthy();
  expect(screen.getByText('Todo en auto')).toBeTruthy();
});

test('lists and removes confirmed audit overrides', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Auditar' }));
  fireEvent.change(screen.getByLabelText('Propiedad que quieres confirmar'), {
    target: { value: 'spark.executor.memory' },
  });
  fireEvent.input(screen.getByLabelText(/Valor efectivo confirmado/), { target: { value: '4g' } });
  const chips = screen.getByRole('list', { name: 'Valores efectivos confirmados' });
  expect(within(chips).getByText('spark.executor.memory')).toBeTruthy();
  fireEvent.click(within(chips).getByTitle('Editar spark.executor.memory'));
  expect((screen.getByLabelText(/Propiedad que quieres confirmar/) as HTMLSelectElement).value).toBe('spark.executor.memory');
  fireEvent.click(screen.getByRole('button', { name: 'Quitar confirmación de spark.executor.memory' }));
  expect(screen.queryByRole('list', { name: 'Valores efectivos confirmados' })).toBeNull();
  expect((screen.getByLabelText(/Valor efectivo confirmado/) as HTMLInputElement).value).toBe('');
});

test('uses one-click export tabs and reports copy feedback beside the action', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.resolve() } });
  render(<SparkCalculator initialUrl={localUrl} />);
  const formats = screen.getByRole('tablist', { name: 'Formato de exportación' });
  expect(within(formats).getAllByRole('tab')).toHaveLength(3);
  fireEvent.click(within(formats).getByRole('tab', { name: 'spark-submit' }));
  expect(within(formats).getByRole('tab', { name: 'spark-submit' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Copiar configuración' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Copiado' })).toBeTruthy());
  expect(screen.getByText('Configuración copiada.').getAttribute('aria-live')).toBe('polite');
});

test('labels sizing issues without relying on color', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  fireEvent.input(screen.getByLabelText('Número de workers'), { target: { value: '0' } });
  const error = document.querySelector('.spark-issues [data-severity="error"]');
  expect(error?.textContent).toMatch(/^Error/);
});

test('formats fractional MiB values with Spanish grouping', () => {
  expect(formatMiB(3420.5)).toBe('3420.5 MiB (3,34 GiB)');
});

test('reset removes the shared query string from the browser URL', () => {
  const replaceState = vi.spyOn(window.history, 'replaceState');
  window.history.replaceState(null, '', '/calculadora-spark/?workers=7');
  render(<SparkCalculator initialUrl={new URL(window.location.href)} />);
  fireEvent.click(screen.getByRole('button', { name: 'Restablecer' }));
  expect(replaceState).toHaveBeenCalledWith(null, '', window.location.pathname);
});

test('offers one-click cluster selectors and an accessible usage guide', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  expect(screen.getByRole('radiogroup', { name: 'Gestor' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Kubernetes' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('radio', { name: 'YARN' }));
  expect(screen.getByRole('radio', { name: 'YARN' }).getAttribute('aria-checked')).toBe('true');

  fireEvent.click(screen.getByRole('button', { name: '? Cómo usar' }));
  expect(screen.getByRole('dialog', { name: 'Cómo usar la Calculadora Spark' })).toBeTruthy();
});

test('opens a shared automatic field in manual mode', () => {
  render(<SparkCalculator initialUrl={localUrl} initialInput={{ ...defaults, executorHeap: '4096' }} />);
  expect((screen.getByLabelText('Heap por executor') as HTMLInputElement).value).toBe('4096');
  expect(screen.queryByRole('button', { name: /Editar Heap por executor manualmente/i })).toBeNull();
});

test('shows a visual memory sizing verdict in metrics', () => {
  render(<SparkCalculator initialUrl={localUrl} />);
  fireEvent.click(screen.getByRole('button', { name: 'Métricas' }));
  fireEvent.input(screen.getByLabelText('JSON de métricas'), {
    target: { value: 'SPARK_MEM_AUDIT {"role":"driver","peakHeapMiB":1420.5,"maxHeapMiB":20480}' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Analizar métricas' }));
  expect(screen.getByText('Sobredimensionado')).toBeTruthy();
  expect(screen.getByRole('progressbar', { name: 'Uso pico de heap en driver' })).toBeTruthy();
  expect(screen.getAllByText(/2560 MiB/).length).toBeGreaterThan(0);
});

test('adapts the metrics collection guide to Spark 2.4.8', () => {
  render(<SparkCalculator initialUrl={localUrl} initialInput={{ ...defaults, version: '2.4.8' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Métricas' }));
  fireEvent.click(screen.getByText('Cómo obtener el consumo real de memoria (Spark 2.4.8)'));
  expect(screen.getByText(/Java 8/)).toBeTruthy();
  expect(screen.getByText(/peakMemoryMetrics/)).toBeTruthy();
});
