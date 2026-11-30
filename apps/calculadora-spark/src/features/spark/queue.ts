import { issue } from './resources';
import { resources, type DimensionInput, type Issue, type Resources } from './types';

export interface YarnQueueConfig {
  name?: string;
  effectiveMemoryMiB?: number;
  effectiveVcores?: number;
  maxMemoryMiB?: number;
  maxVcores?: number;
  userLimitFactor: number;
  minUserLimitPct: number;
  maxAmMemoryMiB?: number;
  maxAmVcores?: number;
  preemptionEnabled: boolean;
}

export interface QueueEnvelope {
  name?: string;
  nodeCapacity: number;
  guaranteedCapacity: number;
  burstCapacity: number;
  userGuaranteed: Resources;
  userBurst: Resources;
  amMemoryFits: boolean;
  preemptionEnabled: boolean;
  issues: Issue[];
}

export function hasQueueLimits(queue?: YarnQueueConfig): queue is YarnQueueConfig {
  if (!queue) return false;
  return [
    queue.effectiveMemoryMiB, queue.effectiveVcores, queue.maxMemoryMiB,
    queue.maxVcores, queue.maxAmMemoryMiB, queue.maxAmVcores,
  ].some((value) => value !== undefined);
}

export function applyYarnQueue(params: {
  nodeCapacity: number;
  coordinator: Resources;
  executor: Resources;
  queue: YarnQueueConfig;
}): QueueEnvelope {
  const { nodeCapacity, coordinator, executor, queue } = params;
  const issues: Issue[] = [];
  const ulf = queue.userLimitFactor;

  const amMemoryFits = queue.maxAmMemoryMiB === undefined || coordinator.memoryMiB <= queue.maxAmMemoryMiB;
  if (!amMemoryFits) {
    issues.push(issue(
      'queue-am-memory',
      'error',
      `El coordinador (${coordinator.memoryMiB} MiB) supera el máximo de ApplicationMaster por usuario de la cola (${queue.maxAmMemoryMiB} MiB).`,
    ));
  }
  if (queue.maxAmVcores !== undefined && coordinator.cpuMillis > queue.maxAmVcores * 1000) {
    issues.push(issue(
      'queue-am-vcores',
      'warning',
      `El coordinador solicita ${coordinator.cpuMillis / 1000} vcores y la cola reporta un máximo de AM de ${queue.maxAmVcores} vcore(s). Si YARN usa DominantResourceCalculator, el job quedará en estado ACCEPTED; verifica el resource-calculator o usa modo client desde gateway.`,
    ));
  }

  const maxMem = queue.maxMemoryMiB ?? queue.effectiveMemoryMiB;
  const burstMem = queue.effectiveMemoryMiB !== undefined
    ? Math.min(maxMem ?? Infinity, Math.floor(queue.effectiveMemoryMiB * ulf))
    : (queue.maxMemoryMiB ?? Infinity);
  const guaranteedMem = queue.effectiveMemoryMiB !== undefined
    ? Math.min(queue.effectiveMemoryMiB, burstMem)
    : burstMem;

  const maxVcores = queue.maxVcores ?? queue.effectiveVcores;
  const burstVcores = queue.effectiveVcores !== undefined
    ? Math.min(maxVcores ?? Infinity, Math.floor(queue.effectiveVcores * ulf))
    : (queue.maxVcores ?? Infinity);
  const guaranteedVcores = queue.effectiveVcores !== undefined
    ? Math.min(queue.effectiveVcores, burstVcores)
    : burstVcores;

  function fitBudget(memMiB: number, vcores: number): number {
    const remMem = memMiB - coordinator.memoryMiB;
    const remCpu = vcores * 1000 - coordinator.cpuMillis;
    if (remMem < 0 || remCpu < 0) return 0;
    const byMem = Number.isFinite(remMem) ? Math.floor(remMem / executor.memoryMiB) : nodeCapacity;
    const byCpu = Number.isFinite(remCpu) ? Math.floor(remCpu / executor.cpuMillis) : nodeCapacity;
    return Math.max(0, Math.min(nodeCapacity, byMem, byCpu));
  }

  const guaranteedCapacity = amMemoryFits ? fitBudget(guaranteedMem, guaranteedVcores) : 0;
  const burstCapacity = amMemoryFits ? fitBudget(burstMem, burstVcores) : 0;

  if (amMemoryFits && burstCapacity === 0 && nodeCapacity > 0) {
    issues.push(issue(
      'queue-no-fit',
      'error',
      'No cabe ningún executor dentro del presupuesto efectivo de la cola YARN para un usuario tras situar al coordinador.',
    ));
  }
  if (amMemoryFits && burstCapacity > 0 && burstCapacity < nodeCapacity) {
    issues.push(issue(
      'queue-capped',
      'info',
      `La cola YARN recorta el techo de ${nodeCapacity} executors físicos a ${burstCapacity} para un usuario${queue.effectiveMemoryMiB !== undefined && ulf === 1 && queue.maxMemoryMiB !== undefined && queue.maxMemoryMiB > queue.effectiveMemoryMiB ? ' (User Limit Factor = 1 impide superar la capacidad efectiva)' : ''}.`,
    ));
  }
  if (queue.minUserLimitPct < 100 && burstCapacity > 0) {
    issues.push(issue(
      'queue-multi-user',
      'info',
      `Minimum User Limit Percent es ${queue.minUserLimitPct} %: si concurren varios usuarios en la cola, la cuota garantizada se repartirá hasta ese suelo.`,
    ));
  }

  return {
    name: queue.name,
    nodeCapacity,
    guaranteedCapacity,
    burstCapacity,
    userGuaranteed: resources(
      Number.isFinite(guaranteedVcores) ? guaranteedVcores * 1000 : 0,
      Number.isFinite(guaranteedMem) ? guaranteedMem : 0,
    ),
    userBurst: resources(
      Number.isFinite(burstVcores) ? burstVcores * 1000 : 0,
      Number.isFinite(burstMem) ? burstMem : 0,
    ),
    amMemoryFits,
    preemptionEnabled: queue.preemptionEnabled,
    issues,
  };
}

export function parseYarnQueueText(text: string): { fields: Partial<DimensionInput>; found: number } {
  const fields: Partial<DimensionInput> = {};
  let found = 0;

  const pair = (pattern: RegExp): [string, string] | undefined => {
    const match = pattern.exec(text);
    return match ? [match[1], match[2]] : undefined;
  };
  const cleanNum = (raw: string) => String(Number(raw));

  const nameMatch = /^(?:#{1,6}\s+|Queue(?:\s+Name)?\s*:\s*)([\w.-]+)\s*$/im.exec(text);
  if (nameMatch) {
    fields.queueName = nameMatch[1];
    found += 1;
  }

  const effective = pair(/Effective\s+Capacity\s*:\s*<memory:(\d+),\s*vCores:(\d+)>/i)
    ?? pair(/Configured\s+Capacity\s*:\s*<memory:([1-9]\d*),\s*vCores:([1-9]\d*)>/i);
  if (effective) {
    fields.queueMemMiB = effective[0];
    fields.queueCpu = effective[1];
    found += 2;
  }

  const maxCap = pair(/Effective\s+Max\s+Capacity\s*:\s*<memory:(\d+),\s*vCores:(\d+)>/i)
    ?? pair(/Configured\s+Max\s+Capacity\s*:\s*<memory:([1-9]\d*),\s*vCores:([1-9]\d*)>/i);
  if (maxCap) {
    fields.queueMaxMemMiB = maxCap[0];
    fields.queueMaxCpu = maxCap[1];
    found += 2;
  }

  const amUser = pair(/Max\s+Application\s+Master\s+Resources\s+Per\s+User\s*:\s*<memory:(\d+),\s*vCores:(\d+)>/i)
    ?? pair(/Max\s+Application\s+Master\s+Resources\s*:\s*<memory:(\d+),\s*vCores:(\d+)>/i);
  if (amUser) {
    fields.queueAmMaxMemMiB = amUser[0];
    fields.queueAmMaxCpu = amUser[1];
    found += 2;
  }

  const ulf = /Configured\s+User\s+Limit\s+Factor\s*:\s*(\d+(?:\.\d+)?)/i.exec(text);
  if (ulf) {
    fields.queueUserLimitFactor = cleanNum(ulf[1]);
    found += 1;
  }

  const mulp = /Configured\s+Minimum\s+User\s+Limit\s+Percent\s*:\s*(\d+(?:\.\d+)?)%?/i.exec(text);
  if (mulp) {
    fields.queueMinUserPct = cleanNum(mulp[1]);
    found += 1;
  }

  const preemption = /^\s*Preemption\s*:\s*(enabled|disabled)\b/im.exec(text);
  if (preemption) {
    fields.queuePreemption = preemption[1].toLowerCase() === 'enabled';
    found += 1;
  }

  return { fields, found };
}