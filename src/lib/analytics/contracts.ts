import { z } from 'zod';

const date = z.iso.date().refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !value.startsWith('0000') &&
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
});
const base = { startDate: date.optional(), endDate: date.optional() };
export const analyticsRequest = z
  .discriminatedUnion('operation', [
    z.strictObject({ operation: z.literal('revenue_summary'), ...base }),
    z.strictObject({ operation: z.literal('revenue_by_region'), ...base }),
    z.strictObject({ operation: z.literal('top_products'), ...base }),
    z.strictObject({
      operation: z.literal('revenue_trends'),
      ...base,
      grouping: z.enum(['day', 'week', 'month']),
    }),
  ])
  .refine((value) => !value.startDate || !value.endDate || value.startDate <= value.endDate);

const decimal = z.string().regex(/^\d+(?:\.\d+)?$/);
const count = z.number().int().nonnegative().safe();
const common = {
  currency: z.string().regex(/^[A-Z]{3}$/),
  startDate: date.nullable(),
  endDate: date.nullable(),
};
export const analyticsResponse = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('revenue_summary'),
    ...common,
    grouping: z.null(),
    result: z.strictObject({
      totalRevenue: decimal,
      orderCount: count,
      unitsSold: decimal,
      averageOrderValue: decimal.nullable(),
    }),
  }),
  z.strictObject({
    operation: z.literal('revenue_by_region'),
    ...common,
    grouping: z.null(),
    result: z.strictObject({
      rows: z
        .array(
          z.strictObject({
            region: z.string().nullable(),
            revenue: decimal,
            orderCount: count,
            revenuePercentage: decimal,
          }),
        )
        .max(100),
      truncated: z.boolean(),
    }),
  }),
  z.strictObject({
    operation: z.literal('top_products'),
    ...common,
    grouping: z.null(),
    result: z.strictObject({
      rows: z
        .array(
          z.strictObject({
            productName: z.string(),
            unitsSold: decimal,
            revenue: decimal,
            rank: count,
          }),
        )
        .max(5),
    }),
  }),
  z.strictObject({
    operation: z.literal('revenue_trends'),
    ...common,
    grouping: z.enum(['day', 'week', 'month']),
    result: z.strictObject({
      rows: z.array(z.strictObject({ period: date, revenue: decimal, orderCount: count })).max(366),
      truncated: z.boolean(),
    }),
  }),
]);
export type AnalyticsRequest = z.infer<typeof analyticsRequest>;
export type AnalyticsResponse = z.infer<typeof analyticsResponse>;
