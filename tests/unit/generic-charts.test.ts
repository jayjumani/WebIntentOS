import { describe, expect, it } from 'vitest';
import {
  barPositions,
  chartNumber,
  donutSegments,
  scatterPositions,
} from '@/lib/analytics/generic-charts';

describe('generic chart data', () => {
  it('scales positive, negative and zero totals without changing exact values', () => {
    expect(barPositions(['4000', '2000', '-4000', '0'])).toEqual([1, 0.5, -1, 0]);
    expect(chartNumber('9007199254740992')).toBeNull();
    expect(barPositions(['1', '9007199254740992'])).toBeNull();
  });
  it('plots numeric relationships and handles constant or unsafe values', () => {
    expect(
      scatterPositions([
        { x: '1', y: '2' },
        { x: '3', y: '6' },
      ]),
    ).toEqual([
      { x: 5, y: 95 },
      { x: 95, y: 5 },
    ]);
    expect(scatterPositions([{ x: '1', y: '2' }])).toEqual([{ x: 50, y: 50 }]);
    expect(scatterPositions([{ x: '1e999', y: '2' }])).toBeNull();
  });
  it('only makes a donut for a complete, bounded category distribution', () => {
    expect(donutSegments([{ count: 2 }, { count: 1 }, { count: 1 }], 3)).toEqual([
      { start: 0, end: 50 },
      { start: 50, end: 75 },
      { start: 75, end: 100 },
    ]);
    expect(donutSegments([{ count: 2 }], 12)).toBeNull();
    expect(donutSegments([{ count: 2 }], 2)).toBeNull();
  });
});
