import { describe, expect, it } from 'vitest';
import { genericResultV2Schema } from '@/lib/generic-workflows/contracts-v2';
import {
  decodeGenericResultV2,
  encodeGenericResultV2,
  resultStorageBytes,
} from '@/lib/generic-workflows/result-storage-v2';

const datasetId = '20000000-0000-4000-8000-000000000003';
function result(count: number, keyWidth = 5) {
  return genericResultV2Schema.parse({
    version: 2,
    datasetId,
    sourceRows: count,
    steps: [
      {
        id: 'sales',
        kind: 'aggregate',
        matchedRows: count,
        truncated: false,
        diagnostics: {
          total: { consideredRows: count, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
        },
        rows: Array.from({ length: count }, (_, index) => ({
          keys: [
            {
              column: 0,
              value: index === 0 ? '' : index === 1 ? null : String(index).padStart(keyWidth, 'x'),
            },
          ],
          values: { total: index === 0 ? null : String(index) },
          reason: null,
        })),
      },
    ],
  });
}

describe('version 2 result storage', () => {
  it('accounts for JSONB separator spacing without counting punctuation inside strings', () => {
    const input = { a: 'x,y:z', b: [1, 2] };
    expect(resultStorageBytes(input)).toBe(
      new TextEncoder().encode('{"a": "x,y:z", "b": [1, 2]}').length,
    );
  });
  it('keeps the existing format for small results', () => {
    const value = result(3);
    expect(encodeGenericResultV2(value)).toBe(value);
    expect(decodeGenericResultV2(value)).toBe(value);
  });

  it('round-trips every row, null, empty string and exact value for large results', () => {
    const value = result(5000);
    const stored = encodeGenericResultV2(value);
    expect(stored).toMatchObject({ encoding: 'compact-v1' });
    expect(resultStorageBytes(stored)).toBeLessThanOrEqual(262144);
    expect(encodeGenericResultV2(value)).toEqual(stored);
    expect(decodeGenericResultV2(stored)).toEqual(value);
  });

  it('round-trips large period comparisons and preserves their missing-data counts', () => {
    const initial = result(5000);
    const value = genericResultV2Schema.parse({
      ...initial,
      steps: [
        {
          id: 'comparison',
          kind: 'period_compare',
          comparedGroups: 5000,
          missingPeriodGroups: 2,
          unavailableGroups: 1,
          undatedGroups: 3,
          rows: initial.steps[0].rows.map((row, index) => ({
            keys: row.keys,
            values: {
              before_1: String(index + 1),
              after_1: String(index),
              before_2: '1',
              after_2: '2',
            },
            reason: null,
          })),
        },
      ],
    });
    const stored = encodeGenericResultV2(value);
    expect(stored).toMatchObject({ encoding: 'compact-v1' });
    expect(decodeGenericResultV2(stored)).toEqual(value);
  });

  it('round-trips large percentage-change histories without changing values', () => {
    const initial = result(5000);
    const value = genericResultV2Schema.parse({
      ...initial,
      steps: [
        {
          id: 'change',
          kind: 'period_change',
          rows: initial.steps[0].rows.map((row, index) => ({
            keys: row.keys,
            values: { change: index === 0 ? null : String(index) },
            reason: index === 0 ? 'zero_denominator' : null,
          })),
        },
      ],
    });
    const stored = encodeGenericResultV2(value);
    expect(stored).toMatchObject({ encoding: 'compact-v1' });
    expect(decodeGenericResultV2(stored)).toEqual(value);
  });

  it('fails closed for malformed or oversized compact results', () => {
    const stored = encodeGenericResultV2(result(5000)) as {
      steps: { rows: (string | null)[][] }[];
    };
    stored.steps[0].rows[0].push('unexpected');
    expect(() => decodeGenericResultV2(stored)).toThrow();
    expect(() => encodeGenericResultV2(result(5000, 100))).toThrow('Result exceeds the byte limit');
  });
});
