import { describe, expect, it } from 'vitest';
import { parseGenericCsv } from '@/lib/imports/generic-csv';

const csv = (value: string) => parseGenericCsv(new TextEncoder().encode(value));

describe('generic CSV import', () => {
  it('preserves arbitrary headers and values while inferring types', () => {
    const result = csv(
      'Campaign,Count,Amount,When,Enabled,Missing,Empty\n"North, west",2,1.20,2026-11-30,true,,""\n"said ""yes""",-4,-3.00,2026-12-01,false,,""',
    );
    expect(result.columns.map((c) => c.type)).toEqual([
      'text',
      'integer',
      'decimal',
      'date',
      'boolean',
      'empty',
      'text',
    ]);
    expect(result.rows[0]).toEqual(['North, west', '2', '1.20', '2026-11-30', 'true', null, '']);
    expect(result.rows[1][0]).toBe('said "yes"');
    expect(result.columns[5].missing).toBe(2);
  });
  it('counts duplicate rows without dropping them', () => {
    const result = csv('x,y\na,b\na,b\na,c');
    expect(result.duplicateRows).toBe(1);
    expect(result.rows).toHaveLength(3);
  });
  it.each(['', 'x,y\n', 'x,x\na,b', 'x,y\na', 'x\na"b', 'x\n"unterminated'])(
    'rejects invalid CSV',
    (input) => {
      expect(() => csv(input)).toThrow();
    },
  );
  it('rejects oversized input and invalid UTF-8', () => {
    expect(() => csv('x\n' + 'x'.repeat(1024 * 1024))).toThrow('1 MiB');
    expect(() => parseGenericCsv(new Uint8Array([0xff]))).toThrow('UTF-8');
  });
  it('does not label impossible dates as dates or convert leading zeros', () => {
    const result = csv('Date,Code\n2026-02-30,001');
    expect(result.columns[0].type).toBe('text');
    expect(result.rows[0][1]).toBe('001');
  });
});
