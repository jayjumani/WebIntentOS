import { z } from 'zod';
import type { GenericColumn } from './generic-plan';

// These bounds apply to validated plans and server-calculated results.
export const GENERIC_V2_LIMITS = {
  planBytes: 1800,
  steps: 4,
  metrics: 4,
  groups: 2,
  predicateNodes: 8,
  expressionNodes: 15,
  intermediateRows: 10000,
  resultRows: 100,
  expandedResultBytes: 8 * 1024 * 1024,
} as const;

const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const columnIndex = z.number().int().min(0).max(99);
export const exactDecimalV2 = z
  .string()
  .max(128)
  .regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/);
const dateOnly = z.iso.date().refine((value) => !value.startsWith('0000'));
const literal = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('text'),
    value: z
      .string()
      .max(256)
      .refine((s) => !s.includes('\0')),
  }),
  z.strictObject({ type: z.literal('decimal'), value: exactDecimalV2 }),
  z.strictObject({ type: z.literal('date'), value: dateOnly }),
  z.strictObject({ type: z.literal('boolean'), value: z.boolean() }),
]);
const comparison = z.strictObject({
  kind: z.literal('compare'),
  column: columnIndex,
  op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'not_contains']),
  value: literal,
  textMode: z.literal('case_sensitive_literal'),
});
const between = z.strictObject({
  kind: z.literal('between'),
  column: columnIndex,
  lower: literal,
  upper: literal,
});
const missing = z.strictObject({
  kind: z.literal('missing'),
  column: columnIndex,
  op: z.enum(['is_null', 'is_not_null', 'is_empty', 'is_not_empty']),
});
const predicateLeaf = z.union([comparison, between, missing]);
const predicateLevel1 = z.union([
  predicateLeaf,
  z.strictObject({ kind: z.enum(['and', 'or']), conditions: z.array(predicateLeaf).min(2).max(8) }),
]);
const predicate = z.union([
  predicateLevel1,
  z.strictObject({
    kind: z.enum(['and', 'or']),
    conditions: z.array(predicateLevel1).min(2).max(8),
  }),
]);

const expressionLeaf = z.union([
  z.strictObject({ kind: z.literal('column'), column: columnIndex }),
  z.strictObject({ kind: z.literal('constant'), value: exactDecimalV2 }),
]);
function expressionLevel<T extends z.ZodType>(child: T) {
  return z.union([
    child,
    z.strictObject({ kind: z.enum(['add', 'subtract', 'multiply']), left: child, right: child }),
    z.strictObject({
      kind: z.literal('divide'),
      left: child,
      right: child,
      zeroDenominator: z.literal('null'),
      scale: z.number().int().min(0).max(12),
      rounding: z.literal('half_up'),
    }),
  ]);
}
const expression = expressionLevel(expressionLevel(expressionLevel(expressionLeaf)));

const metric = z.discriminatedUnion('op', [
  z.strictObject({ id: identifier, op: z.literal('count_rows'), where: predicate.nullable() }),
  z.strictObject({
    id: identifier,
    op: z.literal('count_non_null'),
    column: columnIndex,
    where: predicate.nullable(),
  }),
  z.strictObject({
    id: identifier,
    op: z.literal('count_distinct'),
    column: columnIndex,
    equality: z.literal('source_text_exact'),
    where: predicate.nullable(),
  }),
  z.strictObject({
    id: identifier,
    op: z.literal('average'),
    expression,
    where: predicate.nullable(),
    scale: z.number().int().min(0).max(12),
    rounding: z.literal('half_up'),
  }),
  ...(['sum', 'min', 'max'] as const).map((op) =>
    z.strictObject({ id: identifier, op: z.literal(op), expression, where: predicate.nullable() }),
  ),
]);
const group = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('column'),
    column: columnIndex,
    equality: z.literal('source_text_exact'),
  }),
  z.strictObject({
    kind: z.literal('date'),
    column: columnIndex,
    bucket: z.enum(['day', 'week', 'month', 'quarter', 'year']),
    weekStarts: z.literal('monday'),
  }),
]);
const reference = z.strictObject({ step: identifier, metric: identifier });
const aggregate = z.strictObject({
  id: identifier,
  kind: z.literal('aggregate'),
  where: predicate.nullable(),
  groupBy: z.array(group).max(GENERIC_V2_LIMITS.groups),
  metrics: z.array(metric).min(1).max(GENERIC_V2_LIMITS.metrics),
});
const percentage = z.strictObject({
  id: identifier,
  kind: z.literal('percentage'),
  numerator: reference,
  denominator: reference,
  zeroDenominator: z.literal('null'),
  scale: z.number().int().min(0).max(6),
  rounding: z.literal('half_up'),
});
const rank = z.strictObject({
  id: identifier,
  kind: z.literal('rank'),
  source: identifier,
  sortBy: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('metric'), metric: identifier }),
    z.strictObject({ kind: z.literal('percentage') }),
    z.strictObject({ kind: z.literal('group'), column: columnIndex }),
  ]),
  direction: z.enum(['asc', 'desc']),
  limit: z.number().int().min(1).max(GENERIC_V2_LIMITS.resultRows),
  tieBreak: z.literal('group_keys_ascending_nulls_last'),
});
const growth = z.strictObject({
  id: identifier,
  kind: z.literal('growth'),
  source: identifier,
  metric: identifier,
  previous: z.literal('calendar_period'),
  zeroDenominator: z.literal('null'),
  scale: z.number().int().min(0).max(6),
  rounding: z.literal('half_up'),
});
const periodComparison = z.strictObject({
  id: identifier,
  kind: z.literal('period_compare'),
  source: identifier,
  earlierPeriod: dateOnly,
  laterPeriod: dateOnly,
  conditions: z
    .array(z.strictObject({ metric: identifier, direction: z.enum(['increase', 'decrease']) }))
    .min(1)
    .max(GENERIC_V2_LIMITS.metrics),
});
const periodChange = z.strictObject({
  id: identifier,
  kind: z.literal('period_change'),
  source: identifier,
  condition: z.number().int().min(1).max(GENERIC_V2_LIMITS.metrics),
  zeroDenominator: z.literal('null'),
  scale: z.number().int().min(0).max(6),
  rounding: z.literal('half_up'),
});
export const genericPlanV2Schema = z.strictObject({
  version: z.literal(2),
  steps: z
    .array(
      z.discriminatedUnion('kind', [
        aggregate,
        percentage,
        rank,
        growth,
        periodComparison,
        periodChange,
      ]),
    )
    .min(1)
    .max(GENERIC_V2_LIMITS.steps),
});
export type GenericPlanV2 = z.infer<typeof genericPlanV2Schema>;
type Predicate = z.infer<typeof predicate>;
type Expression = z.infer<typeof expression>;

export function compareExactDecimalsV2(a: string, b: string): number {
  const scale = Math.max((a.split('.')[1] ?? '').length, (b.split('.')[1] ?? '').length);
  function integer(value: string) {
    const negative = value.startsWith('-');
    const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
    const result = BigInt(whole + fraction.padEnd(scale, '0'));
    return negative ? -result : result;
  }
  const x = integer(a),
    y = integer(b);
  return x === y ? 0 : x < y ? -1 : 1;
}

/** Validate against authoritative dataset metadata, never browser- or model-provided types. */
export function validateGenericPlanV2(input: unknown, columns: GenericColumn[]): GenericPlanV2 {
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(input);
  } catch {
    throw new Error('Plan is not JSON serializable');
  }
  if (
    encoded === undefined ||
    new TextEncoder().encode(encoded).length > GENERIC_V2_LIMITS.planBytes
  )
    throw new Error('Plan exceeds the byte limit');
  const plan = genericPlanV2Schema.parse(input);
  if (columns.length > 100) throw new Error('Invalid dataset metadata');
  let predicateNodes = 0,
    expressionNodes = 0;
  function column(index: number) {
    const value = columns[index];
    if (!value) throw new Error('Unknown column');
    return value;
  }
  function checkLiteral(index: number, value: z.infer<typeof literal>) {
    const type = column(index).type;
    if (value.type === 'decimal' ? !['integer', 'decimal'].includes(type) : type !== value.type)
      throw new Error('Filter literal does not match column type');
  }
  function checkPredicate(value: Predicate | null): void {
    if (!value) return;
    if (++predicateNodes > GENERIC_V2_LIMITS.predicateNodes)
      throw new Error('Too many predicate nodes');
    if ('conditions' in value) {
      value.conditions.forEach(checkPredicate);
      return;
    }
    const c = column(value.column);
    if (value.kind === 'missing') {
      if (['is_empty', 'is_not_empty'].includes(value.op) && c.type !== 'text')
        throw new Error('Empty-string check requires text');
      return;
    }
    if (value.kind === 'compare') {
      checkLiteral(value.column, value.value);
      if (['contains', 'not_contains'].includes(value.op) && c.type !== 'text')
        throw new Error('Contains requires text');
      if (
        ['gt', 'gte', 'lt', 'lte'].includes(value.op) &&
        !['integer', 'decimal', 'date'].includes(c.type)
      )
        throw new Error('Ordered comparison requires numeric or date');
      return;
    }
    checkLiteral(value.column, value.lower);
    checkLiteral(value.column, value.upper);
    if (!['integer', 'decimal', 'date'].includes(c.type) || value.lower.type !== value.upper.type)
      throw new Error('Invalid between types');
    const lower = value.lower.value,
      upper = value.upper.value;
    if (
      typeof lower !== 'string' ||
      typeof upper !== 'string' ||
      (c.type === 'date' ? lower > upper : compareExactDecimalsV2(lower, upper) > 0)
    )
      throw new Error('Invalid between bounds');
  }
  function checkExpression(value: Expression): void {
    if (++expressionNodes > GENERIC_V2_LIMITS.expressionNodes)
      throw new Error('Too many expression nodes');
    if (value.kind === 'column') {
      const c = column(value.column);
      if (!['integer', 'decimal'].includes(c.type) || c.unavailable)
        throw new Error('Expression requires available numeric columns');
    } else if (value.kind !== 'constant') {
      checkExpression(value.left);
      checkExpression(value.right);
    }
  }
  const prior = new Map<string, GenericPlanV2['steps'][number]>();
  for (const step of plan.steps) {
    if (prior.has(step.id)) throw new Error('Duplicate step ID');
    if (step.kind === 'aggregate') {
      checkPredicate(step.where);
      const grouped = new Set<number>();
      for (const key of step.groupBy) {
        const c = column(key.column);
        if (grouped.has(key.column)) throw new Error('Duplicate grouping column');
        grouped.add(key.column);
        if (
          key.kind === 'date'
            ? c.type !== 'date'
            : !['text', 'boolean', 'integer', 'decimal', 'date'].includes(c.type)
        )
          throw new Error('Invalid grouping column');
      }
      const ids = new Set<string>();
      for (const m of step.metrics) {
        if (ids.has(m.id)) throw new Error('Duplicate metric ID');
        ids.add(m.id);
        checkPredicate(m.where);
        if (m.op === 'count_non_null' || m.op === 'count_distinct') column(m.column);
        else if (m.op !== 'count_rows') checkExpression(m.expression);
      }
    } else if (step.kind === 'percentage') {
      for (const ref of [step.numerator, step.denominator]) {
        const target = prior.get(ref.step);
        if (
          !target ||
          target.kind !== 'aggregate' ||
          !target.metrics.some((m) => m.id === ref.metric)
        )
          throw new Error('Invalid percentage dependency');
      }
      const denominator = prior.get(step.denominator.step);
      const numerator = prior.get(step.numerator.step);
      if (
        !denominator ||
        denominator.kind !== 'aggregate' ||
        !numerator ||
        numerator.kind !== 'aggregate' ||
        (denominator.groupBy.length > 0 &&
          JSON.stringify(denominator.groupBy) !== JSON.stringify(numerator.groupBy))
      )
        throw new Error('Percentage denominator must be scalar or use the same grouping');
    } else if (step.kind === 'growth') {
      const source = prior.get(step.source);
      if (
        !source ||
        source.kind !== 'aggregate' ||
        source.groupBy.length !== 1 ||
        source.groupBy[0].kind !== 'date' ||
        !source.metrics.some((m) => m.id === step.metric)
      )
        throw new Error('Growth requires a date-grouped aggregate');
    } else if (step.kind === 'period_compare') {
      const source = prior.get(step.source);
      if (!source || source.kind !== 'aggregate' || source.groupBy.length !== 2)
        throw new Error('Period comparison requires category and date grouping');
      const dates = source.groupBy.filter((group) => group.kind === 'date');
      const categories = source.groupBy.filter((group) => group.kind === 'column');
      if (dates.length !== 1 || categories.length !== 1 || dates[0].kind !== 'date')
        throw new Error('Period comparison requires category and date grouping');
      const aligned = (value: string) =>
        dates[0].kind === 'date' &&
        (dates[0].bucket === 'day' ||
          (dates[0].bucket === 'week' && new Date(`${value}T00:00:00Z`).getUTCDay() === 1) ||
          (dates[0].bucket === 'month' && value.endsWith('-01')) ||
          (dates[0].bucket === 'quarter' && /^\d{4}-(01|04|07|10)-01$/.test(value)) ||
          (dates[0].bucket === 'year' && value.endsWith('-01-01')));
      if (
        step.earlierPeriod >= step.laterPeriod ||
        !aligned(step.earlierPeriod) ||
        !aligned(step.laterPeriod)
      )
        throw new Error('Comparison periods must be ordered bucket start dates');
      if (
        new Set(step.conditions.map((condition) => condition.metric)).size !==
          step.conditions.length ||
        step.conditions.some(
          (condition) => !source.metrics.some((metric) => metric.id === condition.metric),
        )
      )
        throw new Error('Invalid comparison metrics');
    } else if (step.kind === 'period_change') {
      const source = prior.get(step.source);
      if (!source || source.kind !== 'period_compare' || step.condition > source.conditions.length)
        throw new Error('Period change requires an earlier comparison condition');
    } else {
      const source = prior.get(step.source);
      if (
        !source ||
        (source.kind !== 'aggregate' && source.kind !== 'percentage' && source.kind !== 'growth')
      )
        throw new Error('Invalid ranking dependency');
      if (source.kind === 'aggregate') {
        if (
          !source.groupBy.length ||
          step.sortBy.kind === 'percentage' ||
          (step.sortBy.kind === 'metric' &&
            !source.metrics.some(
              (m) => m.id === (step.sortBy.kind === 'metric' ? step.sortBy.metric : ''),
            )) ||
          (step.sortBy.kind === 'group' &&
            !source.groupBy.some(
              (g) => g.column === (step.sortBy.kind === 'group' ? step.sortBy.column : -1),
            ))
        )
          throw new Error('Invalid rank metric');
      } else if (source.kind === 'percentage') {
        const numerator = prior.get(source.numerator.step);
        if (
          !numerator ||
          numerator.kind !== 'aggregate' ||
          !numerator.groupBy.length ||
          step.sortBy.kind === 'metric' ||
          (step.sortBy.kind === 'group' &&
            !numerator.groupBy.some(
              (g) => g.column === (step.sortBy.kind === 'group' ? step.sortBy.column : -1),
            ))
        )
          throw new Error('Invalid percentage rank');
      } else {
        const aggregate = prior.get(source.source);
        if (
          !aggregate ||
          aggregate.kind !== 'aggregate' ||
          step.sortBy.kind === 'metric' ||
          (step.sortBy.kind === 'group' &&
            !aggregate.groupBy.some(
              (group) => group.column === (step.sortBy.kind === 'group' ? step.sortBy.column : -1),
            ))
        )
          throw new Error('Invalid growth rank');
      }
    }
    prior.set(step.id, step);
  }
  return plan;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

/** Equality is structural; every field and array position affects the approved plan. */
export function genericPlansV2Equal(
  left: unknown,
  right: unknown,
  columns: GenericColumn[],
): boolean {
  return (
    canonical(validateGenericPlanV2(left, columns)) ===
    canonical(validateGenericPlanV2(right, columns))
  );
}
