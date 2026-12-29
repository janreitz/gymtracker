export function unique<T>(array: T[]): T[] {
  return Array.from(new Set(array));
}

export function countBy<T, K extends string | number>(arr: T[], fn: (item: T) => K): Record<K, number> {
  const counts: Record<string | number, number> = {};
  for (const item of arr) {
    const key = fn(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts as Record<K, number>;
}

export function groupBy<T, K extends string | number>(arr: T[], fn: (item: T) => K): Record<K, T[]> {
  const groups: Record<string | number, T[]> = {};
  for (const item of arr) {
    const key = fn(item);
    (groups[key] ??= []).push(item);
  }
  return groups as Record<K, T[]>;
}
