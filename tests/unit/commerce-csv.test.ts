import { describe, expect, it } from 'vitest';
import { MAX_BYTES, parseCommerceCsv } from '@/lib/imports/commerce-csv';

const headers = 'Order ID,Order Date,Customer Name,Product Name,Region,Qty,Unit Price';
const good = `${headers}\nA-1,2026-11-30,"Jones, Ava",Widget,West,2,19.950001\nA-1,2026-11-30,"Jones, Ava",Gadget,West,1,2.00\n`;
const parse = (csv: string, currency = 'USD') =>
  parseCommerceCsv(new TextEncoder().encode(csv), currency);

describe('flat commerce CSV validation', () => {
  it('maps aliases, preserves decimal text and allows multiple items per order', () => {
    const result = parse(good);
    expect(result.errors).toEqual([]);
    expect(result.mapping.order_id).toBe('Order ID');
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].customer_name).toBe('Jones, Ava');
    expect(result.rows[0].unit_price).toBe('19.950001');
  });
  it('supports explicit mapping corrections', () => {
    const csv = good.replace('Region', 'Sales Area');
    expect(parse(csv).errors).toContain('Missing required column: region.');
    expect(
      parseCommerceCsv(new TextEncoder().encode(csv), 'USD', { region: 'Sales Area' }).errors,
    ).toEqual([]);
  });
  it('reports missing and ambiguous headers', () => {
    expect(parse(good.replace('Product Name', 'Unknown')).errors).toContain(
      'Missing required column: product_name.',
    );
    expect(
      parse(
        good
          .replace('Region', 'Region,Sales Region')
          .replace('West,2', 'West,West,2')
          .replace('West,1', 'West,West,1'),
      ).errors,
    ).toContain('Multiple columns match region; choose one.');
  });
  it('rejects invalid numeric values and precision', () => {
    expect(parse(good.replace(',2,19.950001', ',-2,19.950001')).errors.join(' ')).toContain(
      'quantity must be positive',
    );
    expect(parse(good.replace('19.950001', '1e5')).errors.join(' ')).toContain(
      'unit_price must be nonnegative',
    );
    expect(parse(good.replace('19.950001', '1.1234567')).errors.join(' ')).toContain(
      'unit_price must be nonnegative',
    );
  });
  it('rejects invalid calendar dates', () => {
    expect(parse(good.replace('2026-11-30', '2026-02-30')).errors.join(' ')).toContain(
      'invalid order_date',
    );
  });
  it('rejects conflicting attributes for different items in the same order', () => {
    expect(parse(good.replace('Gadget,West', 'Gadget,East')).errors.join(' ')).toContain(
      'order has conflicting',
    );
  });
  it('rejects empty, oversized, malformed and invalid UTF-8 files', () => {
    expect(() => parse('')).toThrow('empty');
    expect(() => parseCommerceCsv(new Uint8Array(MAX_BYTES + 1), 'USD')).toThrow('1 MiB');
    expect(() => parse(`${headers}\nA,"unterminated`)).toThrow('quoting');
    expect(() => parseCommerceCsv(new Uint8Array([0xff]), 'USD')).toThrow('UTF-8');
    expect(parse(headers).errors).toContain('The file contains no data rows.');
  });
  it('rejects more than 10,000 data records', () => {
    const record = 'A,2026-11-30,A,B,R,1,1\n';
    expect(() => parse(`${headers}\n${record.repeat(10001)}`)).toThrow('10,000 rows');
  });
  it('rejects mixed currencies and requires an explicit currency', () => {
    expect(
      parse(
        good
          .replace('Region,Qty', 'Region,Currency,Qty')
          .replace('West,2', 'West,USD,2')
          .replace('West,1', 'West,EUR,1'),
      ).errors.join(' '),
    ).toContain('currency does not match');
    expect(() => parse(good, '')).toThrow('currency code');
    const mixed = good
      .replace('Region,Qty', 'Region,Currency,Qty')
      .replace('West,2', 'West,USD,2')
      .replace('West,1', 'West,EUR,1');
    expect(
      parseCommerceCsv(new TextEncoder().encode(mixed), 'USD', { currency: '' }).errors.join(' '),
    ).toContain('currency does not match');
  });
  it('caps identifier bytes and rejects reuse of a mapped column', () => {
    expect(parse(good.replace('A-1', 'é'.repeat(257))).errors.join(' ')).toContain(
      '512 UTF-8 bytes',
    );
    expect(
      parseCommerceCsv(new TextEncoder().encode(good), 'USD', { product_name: 'Customer Name' })
        .errors,
    ).toContain('Each mapped field must use a different column.');
  });
});
