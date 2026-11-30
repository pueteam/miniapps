import { resources, type Placement, type Resources } from './types';

export interface FitInput {
  workers: number;
  worker: Resources;
  executor: Resources;
  placement: Placement;
}

type Limit = 'cpu' | 'memory';
export interface NodeGroup {
  kind: 'worker' | 'shared' | 'dedicated' | 'accounted';
  count: number;
  budget: Resources;
  executorCapacity: number;
  coordinator: Resources;
  remaining: Resources;
}

export interface PhysicalFit {
  capacity: number;
  coordinatorFits: boolean;
  limitingResources: Limit[];
  nodeGroups: NodeGroup[];
}

function subtract(budget: Resources, used: Resources): Resources {
  return resources(budget.cpuMillis - used.cpuMillis, budget.memoryMiB - used.memoryMiB);
}

export function evaluateClusterFit({ workers, worker, executor, placement }: FitInput): PhysicalFit {
  const zero = resources(0, 0);
  const nodeGroups: NodeGroup[] = [];
  const limits = new Set<Limit>();
  let coordinatorFits = true;

  function add(kind: NodeGroup['kind'], count: number, budget: Resources, coordinator = zero) {
    if (!count) return;
    const free = subtract(budget, coordinator);
    const cpu = Math.floor(free.cpuMillis / executor.cpuMillis);
    const memory = Math.floor(free.memoryMiB / executor.memoryMiB);
    if (free.cpuMillis < 0 || free.memoryMiB < 0) {
      coordinatorFits = false;
      if (free.cpuMillis < 0) limits.add('cpu');
      if (free.memoryMiB < 0) limits.add('memory');
    } else if (kind !== 'dedicated') {
      if (cpu <= memory || cpu === 0) limits.add('cpu');
      if (memory <= cpu || memory === 0) limits.add('memory');
    }
    const executorCapacity = kind === 'dedicated' ? 0 : Math.max(0, Math.min(cpu, memory));
    const used = resources(executorCapacity * executor.cpuMillis, executorCapacity * executor.memoryMiB);
    nodeGroups.push({ kind, count, budget, executorCapacity, coordinator, remaining: subtract(free, used) });
  }

  if (placement.kind === 'shared') add('shared', 1, worker, placement.request);
  if (placement.kind === 'accounted') add('accounted', 1, placement.remaining);
  if (placement.kind === 'dedicated') add('dedicated', 1, placement.budget, placement.request);
  add('worker', workers - Number(placement.kind === 'shared' || placement.kind === 'accounted'), worker);

  return {
    capacity: coordinatorFits ? nodeGroups.reduce((total, group) => total + group.count * group.executorCapacity, 0) : 0,
    coordinatorFits,
    limitingResources: [...limits],
    nodeGroups,
  };
}
