import { z } from 'zod';

const requestSchema = z.strictObject({ text: z.string().trim().min(1).max(500) });

export type Interpretation =
  | { kind: 'orders.pending_payment'; version: 1 }
  | { kind: 'needs_clarification'; question: string };

/** Interpret a bounded, explicitly supported vocabulary; never infer executable SQL. */
export function interpretIntent(input: unknown): Interpretation {
  const { text } = requestSchema.parse(input);
  const normalized = text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.?!]$/, '');

  if (
    /^(find|show|list) (me )?(orders (with|whose) (pending payments|payment is pending)|orders with payments? pending)( (placed )?in the last (seven|7) (calendar )?days)?$/.test(
      normalized,
    )
  ) {
    return { kind: 'orders.pending_payment', version: 1 };
  }
  if (/^(find|show|list) (me )?(my )?recent orders$/.test(normalized)) {
    return {
      kind: 'needs_clarification',
      question: 'Would you like orders with pending payments from the last seven calendar days?',
    };
  }
  if (/\bpending orders\b/.test(normalized)) {
    return {
      kind: 'needs_clarification',
      question: 'Do you mean orders in processing or orders with pending payments?',
    };
  }
  return {
    kind: 'needs_clarification',
    question: 'This request is not supported. Try asking for orders with pending payments.',
  };
}

export function sevenCalendarDates(businessDate: string) {
  const validated = z.iso.date().parse(businessDate);
  const date = new Date(`${validated}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== validated) {
    throw new Error('Invalid business date');
  }
  const dateOffset = (offset: number) => {
    const result = new Date(date);
    result.setUTCDate(result.getUTCDate() + offset);
    return z.iso.date().parse(result.toISOString().slice(0, 10));
  };
  return { start: dateOffset(-6), endExclusive: dateOffset(1), timezone: 'Asia/Kolkata' } as const;
}
