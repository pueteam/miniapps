import type { NodeGroup } from './capacity';
import type { SizingResult } from './sizing';

const gibFormatter = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });

export function formatMiB(mib: number): string {
  if (mib < 1024) return `${mib} MiB`;
  return `${mib} MiB (${gibFormatter.format(mib / 1024)} GiB)`;
}

const groupNames: Record<NodeGroup['kind'], string> = {
  worker: 'Worker sin coordinador',
  shared: 'Worker con coordinador',
  dedicated: 'Nodo dedicado al coordinador',
  accounted: 'Worker con coordinador ya descontado',
};

interface Segment {
  label: string;
  mib: number;
  tone: 'coord' | 'exec' | 'free' | 'user' | 'offheap' | 'python';
  note?: string;
}

function MemoryBar({ label, segments, storageBoundary, heapMiB }: { label: string; segments: Segment[]; storageBoundary?: number; heapMiB?: number }) {
  const total = segments.reduce((sum, segment) => sum + segment.mib, 0);
  return <figure class="spark-memory" role="group" aria-label={label}>
    <figcaption>{label}</figcaption>
    {heapMiB !== undefined && <p class="spark-detail">Heap: {formatMiB(heapMiB)}</p>}
    <div class="spark-memory-track" aria-hidden="true">
      {segments.filter((segment) => segment.mib > 0).map((segment) => (
        <span key={segment.label} style={{ flexGrow: segment.mib }} data-segment={segment.tone} title={`${segment.label}: ${formatMiB(segment.mib)}`} />
      ))}
      {storageBoundary !== undefined && total > 0 && <i style={{ left: `${storageBoundary / total * 100}%` }} />}
    </div>
    <ul class="spark-legend">
      {segments.map(({ label: name, mib, tone, note }) => <li key={name}><i aria-hidden="true" data-segment={tone} />
        {name}: {formatMiB(mib)}{note && ` · ${note}`}
      </li>)}
    </ul>
  </figure>;
}

export function MemoryBars({ result }: { result: SizingResult }) {
  if (!result.memory || !result.fit) return null;
  const { memory, fit } = result;
  const reserved = Math.min(memory.heapMiB, 300);
  const unified = Math.floor((memory.heapMiB - reserved) * 0.6);
  const user = memory.heapMiB - reserved - unified;
  const storageRef = Math.floor(unified / 2);
  const nodeGroups = fit.nodeGroups.filter((group) => group.remaining.memoryMiB >= 0 && group.remaining.cpuMillis >= 0);
  return <section class="spark-bars" aria-label="Desglose de memoria">
    <h3>Memoria al techo calculado</h3>
    {nodeGroups.map((group) => <MemoryBar key={group.kind} label={groupNames[group.kind]} segments={[
      ...(group.coordinator.memoryMiB > 0 ? [{ label: 'Coordinador', mib: group.coordinator.memoryMiB, tone: 'coord' as const }] : []),
      { label: 'Executors', mib: group.executorCapacity * memory.request.memoryMiB, tone: 'exec' },
      { label: group.kind === 'accounted' ? 'Remanente tras el descuento' : 'Remanente', mib: group.remaining.memoryMiB, tone: 'free' },
    ]} />)}
    <MemoryBar label="Memoria por executor" heapMiB={memory.heapMiB} storageBoundary={unified > 0 ? reserved + user + unified / 2 : undefined} segments={([
      { label: 'Reservada', mib: reserved, tone: 'free' },
      { label: 'User Memory', mib: user, tone: 'user' },
      { label: 'Execution + Storage', mib: unified, tone: 'exec', note: storageRef > 0 ? `ref. Storage ${storageRef} MiB` : undefined },
      { label: 'Overhead', mib: memory.overheadMiB, tone: 'coord' },
      { label: 'Off-heap', mib: memory.offHeapMiB, tone: 'offheap' },
      { label: 'PySpark', mib: memory.pythonMiB, tone: 'python' },
    ] satisfies Segment[]).filter((segment) => segment.mib > 0)} />
    <p class="spark-detail">Execution y Storage comparten una región elástica. La línea marca la fracción de Storage de referencia.</p>
    {memory.request.memoryMiB !== memory.totalMiB && <p class="spark-detail">Solicitud del scheduler: {formatMiB(memory.request.memoryMiB)} tras normalizar {formatMiB(memory.totalMiB)}.</p>}
  </section>;
}
