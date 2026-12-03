import { describe, expect, it } from 'vitest';
import { getBusinessClock } from '../../src/lib/validation/business-clock';

describe('business clock', () => {
  it('uses the approved demo date by default', () => {
    expect(getBusinessClock({})).toEqual({
      mode: 'demo',
      businessDate: '2026-11-30',
      timezone: 'Asia/Kolkata',
    });
  });
  it('uses the configured demo date and rejects invalid dates', () => {
    expect(getBusinessClock({ demoDate: '2026-12-01' }).businessDate).toBe('2026-12-01');
    expect(() => getBusinessClock({ demoDate: '2026-02-30' })).toThrow();
  });
  it('uses the real clock in the business timezone across midnight', () => {
    expect(getBusinessClock({ mode: 'real' }, new Date('2026-11-30T18:29:59Z')).businessDate).toBe(
      '2026-11-30',
    );
    expect(getBusinessClock({ mode: 'real' }, new Date('2026-11-30T18:30:00Z')).businessDate).toBe(
      '2026-12-01',
    );
  });
  it('rejects an unknown clock mode', () => {
    expect(() => getBusinessClock({ mode: 'other' })).toThrow();
  });
});
