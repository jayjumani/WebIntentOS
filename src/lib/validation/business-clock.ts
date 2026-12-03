import { z } from 'zod';

const clockConfigSchema = z.object({
  mode: z.enum(['demo', 'real']).default('demo'),
  demoDate: z.iso.date().default('2026-11-30'),
});

export function getBusinessClock(input: { mode?: string; demoDate?: string }, now = new Date()) {
  const { mode, demoDate } = clockConfigSchema.parse(input);
  if (mode === 'demo') return { mode, businessDate: demoDate, timezone: 'Asia/Kolkata' } as const;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const businessDate = `${part('year')}-${part('month')}-${part('day')}`;
  return {
    mode,
    businessDate: z.iso.date().parse(businessDate),
    timezone: 'Asia/Kolkata',
  } as const;
}
