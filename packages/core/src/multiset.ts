// The items of `items` that `others` doesn't have. Counts how often each one appears and ignores the order.
export function withoutMatches<T>(items: readonly T[], others: readonly T[], keyOf: (item: T) => string): T[] {
  const available = new Map<string, number>();
  for (const other of others) {
    const key = keyOf(other);
    available.set(key, (available.get(key) ?? 0) + 1);
  }

  return items.filter((item) => {
    const key = keyOf(item);
    const count = available.get(key) ?? 0;
    if (count > 0) available.set(key, count - 1);
    return count === 0;
  });
}
