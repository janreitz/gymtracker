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

export function maxBy<T>(arr: T[], fn: (item: T) => number): T | undefined {
  return arr.reduce<{ item: T; score: number } | undefined>((best, item) => {
    const score = fn(item);
    return !best || score > best.score ? { item, score } : best;
  }, undefined)?.item;
}
