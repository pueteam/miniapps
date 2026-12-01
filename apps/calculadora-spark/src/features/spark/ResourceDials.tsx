import type { SizingResult } from './sizing';

const numberFormat = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });

function Dial({
  label,
  percent,
  detail,
  tone,
}: {
  label: string;
  percent: number;
  detail: string;
  tone: 'good' | 'warn' | 'low';
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);

  return <div class="spark-dial-card" data-tone={tone}>
    <div class="spark-dial-ring" role="img" aria-label={`${label}: ${clamped} % (${detail})`}>
      <svg viewBox="0 0 56 56" width="56" height="56" aria-hidden="true">
        <circle class="spark-dial-track" cx="28" cy="28" r={radius} />
        <circle
          class="spark-dial-fill"
          cx="28"
          cy="28"
          r={radius}
          stroke-dasharray={circumference}
          stroke-dashoffset={offset}
          transform="rotate(-90 28 28)"
        />
      </svg>
      <span class="spark-dial-pct" aria-hidden="true">{clamped}%</span>
    </div>
    <div class="spark-dial-meta">
      <span class="spark-dial-label">{label}</span>
      <span class="spark-dial-detail">{detail}</span>
    </div>
  </div>;
}

export function ResourceDials({ result }: { result: SizingResult }) {
  const fit = result.fit;
  if (!fit || fit.capacity === 0) return null;
  const groups = fit.nodeGroups.filter((group) =>
    group.kind !== 'dedicated'
    && group.remaining.cpuMillis >= 0
    && group.remaining.memoryMiB >= 0,
  );
  if (!groups.length) return null;

  let totalCpu = 0;
  let coordinatorCpu = 0;
  let totalMem = 0;
  let coordinatorMem = 0;
  for (const group of groups) {
    totalCpu += group.count * group.budget.cpuMillis;
    totalMem += group.count * group.budget.memoryMiB;
    coordinatorCpu += group.count * group.coordinator.cpuMillis;
    coordinatorMem += group.count * group.coordinator.memoryMiB;
  }
  if (totalCpu <= 0 || totalMem <= 0) return null;

  const selectedCount = result.properties.find(({ key }) => key === 'spark.executor.instances')?.value
    ?? result.properties.find(({ key }) => key === 'spark.dynamicAllocation.initialExecutors')?.value;
  const parsedCount = selectedCount === undefined ? fit.capacity : Number(selectedCount);
  const executorCount = Number.isFinite(parsedCount)
    ? Math.max(0, Math.min(fit.capacity, parsedCount))
    : fit.capacity;
  const executorCpu = executorCount * (result.memory?.request.cpuMillis ?? 0);
  const executorMem = executorCount * (result.memory?.request.memoryMiB ?? 0);
  const usedCpu = Math.max(0, coordinatorCpu + executorCpu);
  const usedMem = Math.max(0, coordinatorMem + executorMem);
  const cpuPct = usedCpu / totalCpu * 100;
  const memPct = usedMem / totalMem * 100;
  const toneFor = (percent: number): 'good' | 'warn' | 'low' =>
    percent >= 75 ? 'good' : percent >= 50 ? 'warn' : 'low';

  return <div class="spark-dials" aria-label="Aprovechamiento físico de los workers">
    <Dial
      label="Uso de CPU"
      percent={cpuPct}
      detail={`${numberFormat.format(usedCpu / 1000)} / ${numberFormat.format(totalCpu / 1000)} CPU`}
      tone={toneFor(cpuPct)}
    />
    <Dial
      label="Uso de RAM"
      percent={memPct}
      detail={`${numberFormat.format(usedMem / 1024)} / ${numberFormat.format(totalMem / 1024)} GiB`}
      tone={toneFor(memPct)}
    />
  </div>;
}
