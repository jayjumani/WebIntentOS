import { z } from 'zod';

export const objectiveSchema = z.strictObject({ text: z.string().trim().min(1).max(500) });
export const uuidSchema = z.uuid();
const money = z.string().regex(/^[0-9]+(?:\.[0-9]+)?$/);
export const resultSchema = z.object({
  rows: z
    .array(
      z.object({
        orderId: z.string().min(1),
        orderDate: z.iso.date(),
        orderStatus: z.string().min(1),
        total: money,
        currency: z.string().min(1),
        paymentStatus: z.literal('pending'),
        customer: z.string().min(1).nullable(),
      }),
    )
    .max(100),
  nextCursor: uuidSchema.nullable(),
  matchingOrders: z.number().int().nonnegative().safe(),
  dataCoverage: z
    .object({
      orders: z
        .object({ field: z.literal('order_date'), start: z.iso.date(), end: z.iso.date() })
        .nullable(),
      payments: z
        .object({ field: z.literal('paid_at'), start: z.iso.date(), end: z.iso.date() })
        .nullable(),
    })
    .nullable()
    .optional(),
  source: z.literal('orders and payments'),
  verification: z.literal('verified'),
});
export const dateRangeSchema = z.object({
  start: z.iso.date(),
  endExclusive: z.iso.date(),
  timezone: z.literal('Asia/Kolkata'),
});
export const detailSchema = z.object({
  workflowId: uuidSchema,
  status: z.enum([
    'received',
    'running',
    'verifying',
    'succeeded',
    'needs_clarification',
    'failed',
    'expired',
  ]),
  actionLabel: z.string().nullable(),
  requestText: z.string().nullable(),
  question: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  errorCode: z.string().nullable(),
  dateRange: dateRangeSchema,
  clock: z.object({ mode: z.enum(['demo', 'real']), businessDate: z.iso.date() }),
  steps: z.array(z.object({ stepId: z.string(), status: z.string() })),
  verification: z.string().nullable(),
  result: resultSchema.nullable(),
});

export type ExecutionDetail = z.infer<typeof detailSchema>;

export function verifyDetail(value: unknown): ExecutionDetail {
  const parsed = detailSchema.safeParse(value);
  if (!parsed.success) throw new Error('Invalid execution response');
  const detail = parsed.data;
  const { result, dateRange } = detail;
  if (result) {
    if (detail.status !== 'succeeded' || detail.verification !== 'verified')
      throw new Error('Unverified result');
    const ids = new Set<string>();
    let previousDate = dateRange.endExclusive;
    for (const row of result.rows) {
      if (
        row.orderDate < dateRange.start ||
        row.orderDate >= dateRange.endExclusive ||
        row.orderDate > previousDate ||
        ids.has(row.orderId)
      ) {
        throw new Error('Invalid result page');
      }
      ids.add(row.orderId);
      previousDate = row.orderDate;
    }
  }
  return detail;
}
