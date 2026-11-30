export interface ShuffleAdvice {
  partitions: number;
  slots: number;
  warn: boolean;
}

export function recommendShuffle(shuffleMiB: number | undefined, targetMiB: number, taskSlots: number): ShuffleAdvice | undefined {
  if (shuffleMiB === undefined) return undefined;
  const partitions = Math.max(1, Math.ceil(shuffleMiB / targetMiB));
  return { partitions, slots: taskSlots, warn: taskSlots > 0 && partitions > 20 * taskSlots };
}
