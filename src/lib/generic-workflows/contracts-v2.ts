import { z } from 'zod';
import {
  compareExactDecimalsV2,
  GENERIC_V2_LIMITS,
  validateGenericPlanV2,
  type GenericPlanV2,
} from '@/lib/analytics/generic-plan-v2';
import type { GenericColumn } from '@/lib/analytics/generic-plan';
import { previousCalendarBucket, subtractDecimalStrings } from '@/lib/analytics/generic-growth-v2';
import { compareGenericPeriods } from '@/lib/analytics/generic-period-comparison-v2';

const id = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const count = z.number().int().min(0).max(10000);
const resultDecimal = z
  .string()
  .max(2048)
  .regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/);
const groupKey = z.strictObject({
  column: z.number().int().min(0).max(99),
  value: z
    .string()
    .max(2048)
    .refine((s) => !s.includes('\0'))
    .nullable(),
});
const row = z.strictObject({
  keys: z.array(groupKey).max(GENERIC_V2_LIMITS.groups),
  values: z.record(id, resultDecimal.nullable()),
  reason: z.enum(['zero_denominator', 'missing_input']).nullable(),
});
const diagnostics = z.strictObject({
  consideredRows: count,
  missingRows: count,
  invalidRows: count,
  zeroDivisionRows: count,
});
const aggregateResult = z.strictObject({
  id,
  kind: z.literal('aggregate'),
  matchedRows: count,
  truncated: z.literal(false),
  diagnostics: z.record(id, diagnostics),
  rows: z.array(row).max(GENERIC_V2_LIMITS.intermediateRows),
});
const percentageResult = z.strictObject({
  id,
  kind: z.literal('percentage'),
  rows: z.array(row).max(GENERIC_V2_LIMITS.intermediateRows),
});
const rankResult = z.strictObject({
  id,
  kind: z.literal('rank'),
  rows: z.array(row).max(GENERIC_V2_LIMITS.resultRows),
});
const growthResult = z.strictObject({
  id,
  kind: z.literal('growth'),
  rows: z.array(row).max(GENERIC_V2_LIMITS.intermediateRows),
});
const periodComparisonResult = z.strictObject({
  id,
  kind: z.literal('period_compare'),
  comparedGroups: count,
  missingPeriodGroups: count,
  unavailableGroups: count,
  undatedGroups: count,
  rows: z.array(row).max(GENERIC_V2_LIMITS.intermediateRows),
});
const periodChangeResult = z.strictObject({
  id,
  kind: z.literal('period_change'),
  rows: z.array(row).max(GENERIC_V2_LIMITS.intermediateRows),
});
export const genericResultV2Schema = z.strictObject({
  version: z.literal(2),
  datasetId: z.uuid(),
  sourceRows: count,
  steps: z
    .array(
      z.discriminatedUnion('kind', [
        aggregateResult,
        percentageResult,
        rankResult,
        growthResult,
        periodComparisonResult,
        periodChangeResult,
      ]),
    )
    .min(1)
    .max(GENERIC_V2_LIMITS.steps),
});
export type GenericResultV2 = z.infer<typeof genericResultV2Schema>;
type ResultRow = z.infer<typeof row>;

function sameKeys(actual: string[], expected: string[]) {
  return (
    actual.length === expected.length &&
    [...actual].sort().every((key, index) => key === [...expected].sort()[index])
  );
}
function signature(value: ResultRow) {
  return JSON.stringify({
    keys: value.keys,
    values: Object.fromEntries(
      Object.entries(value.values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    reason: value.reason,
  });
}
function compareText(left: string, right: string) {
  const encoder = new TextEncoder();
  const x = encoder.encode(left),
    y = encoder.encode(right);
  for (let n = 0; n < Math.min(x.length, y.length); n++) if (x[n] !== y[n]) return x[n] - y[n];
  return x.length - y.length;
}
function compareKeys(a: ResultRow, b: ResultRow) {
  for (let i = 0; i < a.keys.length; i++) {
    const x = a.keys[i].value,
      y = b.keys[i].value;
    if (x === y) continue;
    if (x === null) return 1;
    if (y === null) return -1;
    const compared = compareText(x, y);
    if (compared) return compared;
  }
  return 0;
}

function percentageValue(numerator: string, denominator: string, scale: number): string {
  function parts(value: string) {
    const negative = value.startsWith('-');
    const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
    const integer = BigInt(whole + fraction);
    return { integer: negative ? -integer : integer, scale: fraction.length };
  }
  const n = parts(numerator),
    d = parts(denominator);
  const zero = BigInt(0),
    ten = BigInt(10);
  const top = n.integer * ten ** BigInt(d.scale) * BigInt(100) * ten ** BigInt(scale);
  const bottom = d.integer * ten ** BigInt(n.scale);
  const negative = top < zero !== bottom < zero;
  const absTop = top < zero ? -top : top,
    absBottom = bottom < zero ? -bottom : bottom;
  const rounded = (absTop * BigInt(2) + absBottom) / (absBottom * BigInt(2));
  const digits = rounded.toString().padStart(scale + 1, '0');
  const value = scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
  return negative && rounded !== zero ? `-${value}` : value;
}

/** Validate version, bounded result shape and alignment with a previously validated plan. */
export function validateGenericResultV2(
  input: unknown,
  planInput: unknown,
  columns: GenericColumn[],
  expectedDatasetId: string,
  expectedSourceRows: number,
): GenericResultV2 {
  const plan = validateGenericPlanV2(planInput, columns);
  let encoded: string | undefined;
  try {
    encoded = JSON.stringify(input);
  } catch {
    throw new Error('Result is not JSON serializable');
  }
  if (
    encoded === undefined ||
    new TextEncoder().encode(encoded).length > GENERIC_V2_LIMITS.expandedResultBytes
  )
    throw new Error('Result exceeds the byte limit');
  const result = genericResultV2Schema.parse(input);
  if (
    result.datasetId !== expectedDatasetId ||
    result.sourceRows !== expectedSourceRows ||
    result.steps.length !== plan.steps.length
  )
    throw new Error('Result does not match the plan or dataset');
  const outputs = new Map<string, GenericResultV2['steps'][number]>();
  const plans = new Map<string, GenericPlanV2['steps'][number]>();
  function validateKeys(rows: ResultRow[], groupColumns: number[]) {
    const seen = new Set<string>();
    for (const item of rows) {
      if (
        item.keys.length !== groupColumns.length ||
        item.keys.some((key, i) => key.column !== groupColumns[i])
      )
        throw new Error('Result grouping does not match plan');
      const key = JSON.stringify(item.keys);
      if (seen.has(key)) throw new Error('Duplicate result group');
      seen.add(key);
    }
  }
  plan.steps.forEach((step, index) => {
    const output = result.steps[index];
    if (output.id !== step.id || output.kind !== step.kind)
      throw new Error('Result step does not match plan');
    if (step.kind === 'aggregate' && output.kind === 'aggregate') {
      if (output.matchedRows > result.sourceRows) throw new Error('Invalid matched row count');
      const metricIds = step.metrics.map((m) => m.id);
      if (!sameKeys(Object.keys(output.diagnostics), metricIds))
        throw new Error('Invalid metric diagnostics');
      for (const diagnostic of Object.values(output.diagnostics))
        if (
          diagnostic.consideredRows > output.matchedRows ||
          diagnostic.missingRows > diagnostic.consideredRows ||
          diagnostic.invalidRows > diagnostic.consideredRows ||
          diagnostic.zeroDivisionRows > diagnostic.consideredRows
        )
          throw new Error('Invalid diagnostic row count');
      if (!step.groupBy.length && output.rows.length !== 1)
        throw new Error('Scalar aggregate requires one row');
      if (step.groupBy.length && (output.matchedRows === 0) !== (output.rows.length === 0))
        throw new Error('Grouped rows do not match filtered rows');
      validateKeys(
        output.rows,
        step.groupBy.map((key) => key.column),
      );
      for (const item of output.rows) {
        for (let i = 0; i < step.groupBy.length; i++) {
          const group = step.groupBy[i],
            value = item.keys[i].value;
          if (group.kind === 'date' && value !== null) {
            if (!z.iso.date().safeParse(value).success || value.startsWith('0000'))
              throw new Error('Invalid date bucket');
            if (group.bucket === 'week' && new Date(`${value}T00:00:00Z`).getUTCDay() !== 1)
              throw new Error('Week must start Monday');
            if (group.bucket === 'month' && !value.endsWith('-01'))
              throw new Error('Invalid month bucket');
            if (group.bucket === 'quarter' && !/^\d{4}-(01|04|07|10)-01$/.test(value))
              throw new Error('Invalid quarter bucket');
            if (group.bucket === 'year' && !value.endsWith('-01-01'))
              throw new Error('Invalid year bucket');
          }
        }
        if (item.reason !== null || !sameKeys(Object.keys(item.values), metricIds))
          throw new Error('Invalid aggregate values');
        for (const m of step.metrics) {
          const value = item.values[m.id];
          if (
            m.op.startsWith('count_') &&
            (value === null ||
              !/^(?:0|[1-9]\d*)$/.test(value) ||
              BigInt(value) > BigInt(output.diagnostics[m.id].consideredRows))
          )
            throw new Error('Invalid count result');
          if (
            output.diagnostics[m.id].consideredRows === 0 &&
            (m.op.startsWith('count_') ? value !== '0' : value !== null)
          )
            throw new Error('Invalid empty aggregate result');
          if (m.op === 'average' && value !== null && (value.split('.')[1] ?? '').length > m.scale)
            throw new Error('Average scale exceeds approved plan');
        }
      }
    } else if (step.kind === 'percentage' && output.kind === 'percentage') {
      const numeratorPlan = plans.get(step.numerator.step);
      const numeratorOutput = outputs.get(step.numerator.step);
      const denominatorOutput = outputs.get(step.denominator.step);
      if (
        !numeratorPlan ||
        numeratorPlan.kind !== 'aggregate' ||
        !numeratorOutput ||
        numeratorOutput.kind !== 'aggregate' ||
        !denominatorOutput ||
        denominatorOutput.kind !== 'aggregate'
      )
        throw new Error('Missing percentage dependency');
      const denominatorPlan = plans.get(step.denominator.step);
      if (!denominatorPlan || denominatorPlan.kind !== 'aggregate')
        throw new Error('Missing percentage denominator');
      validateKeys(
        output.rows,
        numeratorPlan.groupBy.map((key) => key.column),
      );
      if (
        output.rows.length !== numeratorOutput.rows.length ||
        output.rows.some(
          (item, i) => JSON.stringify(item.keys) !== JSON.stringify(numeratorOutput.rows[i].keys),
        )
      )
        throw new Error('Percentage groups do not match numerator');
      const denominatorByKey = new Map(
        denominatorOutput.rows.map((row) => [JSON.stringify(row.keys), row]),
      );
      for (const [i, item] of output.rows.entries()) {
        const denominator = denominatorPlan.groupBy.length
          ? (denominatorByKey.get(JSON.stringify(item.keys))?.values[step.denominator.metric] ??
            null)
          : denominatorOutput.rows[0].values[step.denominator.metric];
        if (
          !sameKeys(Object.keys(item.values), ['percentage']) ||
          (item.values.percentage === null) !== (item.reason !== null)
        )
          throw new Error('Invalid percentage result');
        const value = item.values.percentage;
        if (value !== null && (value.split('.')[1] ?? '').length > step.scale)
          throw new Error('Percentage scale exceeds approved plan');
        const numerator = numeratorOutput.rows[i].values[step.numerator.metric];
        const reason =
          numerator === null || denominator === null
            ? 'missing_input'
            : compareExactDecimalsV2(denominator, '0') === 0
              ? 'zero_denominator'
              : null;
        if (
          item.reason !== reason ||
          (reason === null &&
            (value === null ||
              compareExactDecimalsV2(
                value,
                percentageValue(numerator!, denominator!, step.scale),
              ) !== 0))
        )
          throw new Error('Percentage does not match approved inputs');
      }
    } else if (step.kind === 'growth' && output.kind === 'growth') {
      const sourcePlan = plans.get(step.source);
      const source = outputs.get(step.source);
      if (
        !sourcePlan ||
        sourcePlan.kind !== 'aggregate' ||
        sourcePlan.groupBy[0]?.kind !== 'date' ||
        !source ||
        source.kind !== 'aggregate'
      )
        throw new Error('Missing growth source');
      const dateGroup = sourcePlan.groupBy[0];
      validateKeys(output.rows, [dateGroup.column]);
      if (output.rows.length !== source.rows.length)
        throw new Error('Growth rows do not match source');
      const rowsByBucket = new Map(source.rows.map((row) => [row.keys[0].value, row]));
      for (const [i, item] of output.rows.entries()) {
        if (
          JSON.stringify(item.keys) !== JSON.stringify(source.rows[i].keys) ||
          !sameKeys(Object.keys(item.values), ['growth'])
        )
          throw new Error('Growth rows do not match source');
        const bucket = item.keys[0].value;
        const previous = bucket === null ? null : previousCalendarBucket(bucket, dateGroup.bucket);
        const previousValue =
          previous === null ? null : (rowsByBucket.get(previous)?.values[step.metric] ?? null);
        const current = source.rows[i].values[step.metric];
        const reason =
          current === null || previousValue === null
            ? 'missing_input'
            : compareExactDecimalsV2(previousValue, '0') === 0
              ? 'zero_denominator'
              : null;
        const value = item.values.growth;
        if (
          item.reason !== reason ||
          (reason !== null && value !== null) ||
          (reason === null &&
            (value === null ||
              compareExactDecimalsV2(
                value,
                percentageValue(
                  subtractDecimalStrings(current!, previousValue!),
                  previousValue!,
                  step.scale,
                ),
              ) !== 0))
        )
          throw new Error('Growth does not match approved inputs');
      }
    } else if (step.kind === 'period_compare' && output.kind === 'period_compare') {
      const sourcePlan = plans.get(step.source);
      const source = outputs.get(step.source);
      if (!sourcePlan || sourcePlan.kind !== 'aggregate' || !source || source.kind !== 'aggregate')
        throw new Error('Missing period comparison source');
      const expected = compareGenericPeriods(step, sourcePlan, source);
      if (
        output.comparedGroups !== expected.comparedGroups ||
        output.missingPeriodGroups !== expected.missingPeriodGroups ||
        output.unavailableGroups !== expected.unavailableGroups ||
        output.undatedGroups !== expected.undatedGroups ||
        output.rows.length !== expected.rows.length ||
        output.rows.some((item, i) => signature(item) !== signature(expected.rows[i]))
      )
        throw new Error('Period comparison does not match approved inputs');
    } else if (step.kind === 'period_change' && output.kind === 'period_change') {
      const source = outputs.get(step.source);
      if (!source || source.kind !== 'period_compare' || output.rows.length !== source.rows.length)
        throw new Error('Missing period comparison result');
      for (const [i, item] of output.rows.entries()) {
        const earlier = source.rows[i].values[`before_${step.condition}`];
        const later = source.rows[i].values[`after_${step.condition}`];
        const zero = earlier === null || compareExactDecimalsV2(earlier, '0') === 0;
        const expected =
          zero || later === null
            ? null
            : percentageValue(subtractDecimalStrings(later, earlier), earlier, step.scale);
        if (
          JSON.stringify(item.keys) !== JSON.stringify(source.rows[i].keys) ||
          !sameKeys(Object.keys(item.values), ['change']) ||
          item.reason !== (zero ? 'zero_denominator' : null) ||
          (expected === null
            ? item.values.change !== null
            : item.values.change === null ||
              compareExactDecimalsV2(item.values.change, expected) !== 0)
        )
          throw new Error('Period change does not match approved inputs');
      }
    } else if (step.kind === 'rank' && output.kind === 'rank') {
      const source = outputs.get(step.source);
      if (
        !source ||
        (source.kind !== 'aggregate' && source.kind !== 'percentage' && source.kind !== 'growth') ||
        output.rows.length !== Math.min(source.rows.length, step.limit)
      )
        throw new Error('Invalid ranking result');
      const percentageKey = source.kind === 'growth' ? 'growth' : 'percentage';
      const sorted = [...source.rows]
        .sort((a, b) => {
          const sortBy = step.sortBy;
          const left =
            sortBy.kind === 'group'
              ? a.keys.find((key) => key.column === sortBy.column)!.value
              : a.values[sortBy.kind === 'metric' ? sortBy.metric : percentageKey];
          const right =
            sortBy.kind === 'group'
              ? b.keys.find((key) => key.column === sortBy.column)!.value
              : b.values[sortBy.kind === 'metric' ? sortBy.metric : percentageKey];
          if (left === null && right !== null) return 1;
          if (right === null && left !== null) return -1;
          const compared =
            left === null || right === null
              ? 0
              : sortBy.kind === 'group'
                ? compareText(left, right)
                : compareExactDecimalsV2(left, right);
          return (step.direction === 'desc' ? -compared : compared) || compareKeys(a, b);
        })
        .slice(0, step.limit);
      if (output.rows.some((item, i) => signature(item) !== signature(sorted[i])))
        throw new Error('Ranking does not match approved order');
    } else throw new Error('Result step kind mismatch');
    outputs.set(step.id, output);
    plans.set(step.id, step);
  });
  return result;
}
