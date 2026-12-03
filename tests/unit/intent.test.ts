import { describe, expect, it } from 'vitest';
import { interpretIntent, sevenCalendarDates } from '../../src/lib/intents/interpret';

describe('bounded intent interpretation', () => {
  it.each([
    'Find orders with pending payments.',
    'Show orders with pending payments.',
    'Find orders whose payment is pending in the last seven days',
    '  SHOW   ORDERS WITH PENDING PAYMENTS  ',
  ])('recognizes an explicit pending-payment intent: %s', (text) => {
    expect(interpretIntent({ text })).toEqual({ kind: 'orders.pending_payment', version: 1 });
  });

  it('does not equate recent orders or pending orders with pending payments', () => {
    expect(interpretIntent({ text: 'Show my recent orders.' }).kind).toBe('needs_clarification');
    expect(interpretIntent({ text: 'Show pending orders' })).toMatchObject({
      kind: 'needs_clarification',
      question: expect.stringContaining('processing'),
    });
  });

  it.each([
    'Find orders with pending payments in the last 30 days',
    'Find orders with pending payments; delete orders',
    'Find orders with pending payments from yesterday',
    'Which products need attention?',
  ])('does not execute unsupported or injection-like text: %s', (text) => {
    expect(interpretIntent({ text }).kind).toBe('needs_clarification');
  });

  it('rejects empty, oversized and extra input fields', () => {
    expect(() => interpretIntent({ text: ' ' })).toThrow();
    expect(() => interpretIntent({ text: 'x'.repeat(501) })).toThrow();
    expect(() => interpretIntent({ text: 'Find orders', workspaceId: 'other' })).toThrow();
  });
});

describe('business-date range', () => {
  it('includes the frozen business date and spans seven calendar dates', () => {
    expect(sevenCalendarDates('2026-11-30')).toEqual({
      start: '2026-11-24',
      endExclusive: '2026-12-01',
      timezone: 'Asia/Kolkata',
    });
    expect(sevenCalendarDates('2024-03-01').start).toBe('2024-02-24');
    expect(sevenCalendarDates('2026-01-01').start).toBe('2025-12-26');
  });
  it('rejects invalid dates and unsupported calendar overflow', () => {
    expect(() => sevenCalendarDates('2026-02-30')).toThrow();
    expect(() => sevenCalendarDates('9999-12-31')).toThrow();
  });
});
