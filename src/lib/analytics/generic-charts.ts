/** Chart positions are approximate; exact values remain available in the table. */
export function chartNumber(value: string): number | null {
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? n : null;
}

export function barPositions(values: string[]): number[] | null {
  const numbers = values.map(chartNumber);
  if (numbers.some((n) => n === null)) return null;
  const safe = numbers as number[];
  const max = Math.max(0, ...safe.map(Math.abs));
  return safe.map((n) => (max ? n / max : 0));
}

export function scatterPositions(points: { x: string; y: string }[]) {
  const parsed = points.map(({ x, y }) => ({ x: chartNumber(x), y: chartNumber(y) }));
  if (parsed.some(({ x, y }) => x === null || y === null)) return null;
  const safe = parsed as { x: number; y: number }[];
  if (!safe.length) return [];
  const xs = safe.map((p) => p.x);
  const ys = safe.map((p) => p.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs);
  const minY = Math.min(...ys),
    maxY = Math.max(...ys);
  return safe.map((p) => ({
    x: maxX === minX ? 50 : 5 + (90 * (p.x - minX)) / (maxX - minX),
    y: maxY === minY ? 50 : 95 - (90 * (p.y - minY)) / (maxY - minY),
  }));
}

export function donutSegments(categories: { count: number }[], uniqueValues: number | undefined) {
  if (
    uniqueValues === undefined ||
    uniqueValues < 2 ||
    uniqueValues > 10 ||
    categories.length !== uniqueValues
  )
    return null;
  const total = categories.reduce((sum, item) => sum + item.count, 0);
  if (!total) return null;
  let accumulated = 0;
  return categories.map(({ count }) => {
    const start = accumulated;
    accumulated += (count / total) * 100;
    return { start, end: accumulated };
  });
}
