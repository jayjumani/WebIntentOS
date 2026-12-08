import { z } from 'zod';

const index = z.number().int().min(0).max(99);
const metric = z.enum([
  'row_count',
  'non_null_count',
  'sum',
  'average',
  'min',
  'max',
  'distinct_count',
]);
const action = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('metric'), metric, columnIndex: index.nullable() }),
  z.strictObject({ operation: z.literal('group_sum'), groupIndex: index, valueIndex: index }),
]);
export const genericPlanSchema = z.strictObject({ actions: z.array(action).min(1).max(4) });
export type GenericPlan = z.infer<typeof genericPlanSchema>;
export type GenericColumn = { name: string; type: string; unavailable?: boolean };

/** Check operations against authoritative dataset metadata, never model-provided types. */
export function validateGenericPlan(input: unknown, columns: GenericColumn[]): GenericPlan {
  const plan = genericPlanSchema.parse(input);
  const seen = new Set<string>();
  for (const item of plan.actions) {
    const key = JSON.stringify(item);
    if (seen.has(key)) throw new Error('Duplicate action');
    seen.add(key);
    if (item.operation === 'group_sum') {
      const group = columns[item.groupIndex];
      const value = columns[item.valueIndex];
      if (
        !group ||
        !value ||
        !['text', 'boolean'].includes(group.type) ||
        !['integer', 'decimal'].includes(value.type) ||
        value.unavailable
      )
        throw new Error('Unsupported group or value column');
      continue;
    }
    if (item.metric === 'row_count') {
      if (item.columnIndex !== null) throw new Error('Row count does not use a column');
      continue;
    }
    if (item.columnIndex === null || !columns[item.columnIndex]) throw new Error('Invalid column');
    const column = columns[item.columnIndex];
    if (item.metric === 'distinct_count' && !['text', 'boolean'].includes(column.type))
      throw new Error('Distinct count is unsupported for this type');
    if (
      ['sum', 'average', 'min', 'max'].includes(item.metric) &&
      (!['integer', 'decimal'].includes(column.type) || column.unavailable)
    )
      throw new Error('Numeric statistic is unavailable');
  }
  return plan;
}
