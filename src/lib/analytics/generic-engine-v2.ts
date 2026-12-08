import {
  compareExactDecimalsV2,
  GENERIC_V2_LIMITS,
  validateGenericPlanV2,
  type GenericPlanV2,
} from './generic-plan-v2';
import type { GenericColumn } from './generic-plan';
import {
  validateGenericResultV2,
  type GenericResultV2,
} from '@/lib/generic-workflows/contracts-v2';
import { previousCalendarBucket } from './generic-growth-v2';
import { compareGenericPeriods } from './generic-period-comparison-v2';

type Step = GenericPlanV2['steps'][number];
type Aggregate = Extract<Step, { kind: 'aggregate' }>;
type Metric = Aggregate['metrics'][number];
type Predicate = NonNullable<Aggregate['where']>;
type Expression = Extract<Metric, { expression: unknown }>['expression'];
type Cell = string | null;
type Decimal = { value: bigint; scale: number };
type Diagnostic = {
  consideredRows: number;
  missingRows: number;
  invalidRows: number;
  zeroDivisionRows: number;
};
type Value = { number: Decimal | null; reason: 'missing' | 'invalid' | 'zero' | null };
type ResultRow = {
  keys: { column: number; value: string | null }[];
  values: Record<string, string | null>;
  reason: 'zero_denominator' | 'missing_input' | null;
};

const pow10 = (n: number) => BigInt(10) ** BigInt(n);
function parseDecimal(value: string): Decimal | null {
  if (value.length > 128 || !/^[+-]?\d+(?:\.\d+)?$/.test(value)) return null;
  const negative = value.startsWith('-');
  const [integer, fraction = ''] = value.replace(/^[+-]/, '').split('.');
  const number = BigInt(integer + fraction);
  return { value: negative ? -number : number, scale: fraction.length };
}
function formatDecimal(value: Decimal): string {
  const negative = value.value < BigInt(0);
  const digits = (negative ? -value.value : value.value).toString().padStart(value.scale + 1, '0');
  const whole = value.scale ? digits.slice(0, -value.scale) : digits;
  const fraction = value.scale ? digits.slice(-value.scale).replace(/0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}
function add(left: Decimal, right: Decimal, sign = BigInt(1)): Decimal {
  const scale = Math.max(left.scale, right.scale);
  return {
    value: left.value * pow10(scale - left.scale) + sign * right.value * pow10(scale - right.scale),
    scale,
  };
}
function divide(left: Decimal, right: Decimal, scale: number): Decimal | null {
  if (right.value === BigInt(0)) return null;
  const numerator = left.value * pow10(right.scale + scale);
  const denominator = right.value * pow10(left.scale);
  const negative = numerator < BigInt(0) !== denominator < BigInt(0);
  const a = numerator < BigInt(0) ? -numerator : numerator;
  const b = denominator < BigInt(0) ? -denominator : denominator;
  const rounded = (a * BigInt(2) + b) / (BigInt(2) * b);
  return { value: negative ? -rounded : rounded, scale };
}
function compare(a: Decimal, b: Decimal): number {
  return compareExactDecimalsV2(formatDecimal(a), formatDecimal(b));
}
function evaluate(expression: Expression, row: Cell[]): Value {
  if (expression.kind === 'constant')
    return { number: parseDecimal(expression.value), reason: null };
  if (expression.kind === 'column') {
    const cell = row[expression.column];
    if (cell === null) return { number: null, reason: 'missing' };
    const number = parseDecimal(cell);
    return { number, reason: number ? null : 'invalid' };
  }
  const left = evaluate(expression.left, row),
    right = evaluate(expression.right, row);
  if (!left.number) return left;
  if (!right.number) return right;
  if (expression.kind === 'add') return { number: add(left.number, right.number), reason: null };
  if (expression.kind === 'subtract')
    return { number: add(left.number, right.number, -BigInt(1)), reason: null };
  if (expression.kind === 'multiply')
    return {
      number: {
        value: left.number.value * right.number.value,
        scale: left.number.scale + right.number.scale,
      },
      reason: null,
    };
  if (expression.kind === 'divide') {
    const number = divide(left.number, right.number, expression.scale);
    return { number, reason: number ? null : 'zero' };
  }
  throw new Error('Unsupported expression');
}
function matches(predicate: Predicate | null, row: Cell[], columns: GenericColumn[]): boolean {
  if (!predicate) return true;
  if ('conditions' in predicate)
    return predicate.kind === 'and'
      ? predicate.conditions.every((p) => matches(p, row, columns))
      : predicate.conditions.some((p) => matches(p, row, columns));
  const cell = row[predicate.column];
  if (predicate.kind === 'missing') {
    if (predicate.op === 'is_null') return cell === null;
    if (predicate.op === 'is_not_null') return cell !== null;
    if (predicate.op === 'is_empty') return cell === '';
    return cell !== null && cell !== '';
  }
  if (cell === null) return false;
  const ordered = (value: string) => {
    if (['integer', 'decimal'].includes(columns[predicate.column].type)) {
      const a = parseDecimal(cell),
        b = parseDecimal(value);
      return a && b ? compare(a, b) : null;
    }
    const left = columns[predicate.column].type === 'boolean' ? cell.toLowerCase() : cell;
    return left === value ? 0 : left < value ? -1 : 1;
  };
  if (predicate.kind === 'between') {
    const lower = ordered(String(predicate.lower.value)),
      upper = ordered(String(predicate.upper.value));
    return lower !== null && upper !== null && lower >= 0 && upper <= 0;
  }
  const value = String(predicate.value.value);
  if (predicate.op === 'contains') return cell.includes(value);
  if (predicate.op === 'not_contains') return !cell.includes(value);
  const result = predicate.value.type === 'boolean' ? ordered(value.toLowerCase()) : ordered(value);
  if (result === null) return false;
  return predicate.op === 'eq'
    ? result === 0
    : predicate.op === 'ne'
      ? result !== 0
      : predicate.op === 'gt'
        ? result > 0
        : predicate.op === 'gte'
          ? result >= 0
          : predicate.op === 'lt'
            ? result < 0
            : result <= 0;
}
function dateBucket(value: string, bucket: 'day' | 'week' | 'month' | 'quarter' | 'year'): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new Error('Invalid date value');
  if (bucket === 'week') date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  if (bucket === 'month' || bucket === 'quarter' || bucket === 'year') date.setUTCDate(1);
  if (bucket === 'quarter') date.setUTCMonth(Math.floor(date.getUTCMonth() / 3) * 3);
  if (bucket === 'year') date.setUTCMonth(0);
  return date.toISOString().slice(0, 10);
}
function compareText(a: string, b: string): number {
  const left = new TextEncoder().encode(a),
    right = new TextEncoder().encode(b);
  for (let i = 0; i < Math.min(left.length, right.length); i++)
    if (left[i] !== right[i]) return left[i] - right[i];
  return left.length - right.length;
}
function compareKeys(a: ResultRow, b: ResultRow): number {
  for (let i = 0; i < a.keys.length; i++) {
    const x = a.keys[i].value,
      y = b.keys[i].value;
    if (x === y) continue;
    if (x === null) return 1;
    if (y === null) return -1;
    const result = compareText(x, y);
    if (result) return result;
  }
  return 0;
}

/** Deterministic local calculation only. The caller must enforce authorization and persistence. */
export function calculateGenericV2(
  datasetId: string,
  columns: GenericColumn[],
  rows: Cell[][],
  input: unknown,
): GenericResultV2 {
  const plan = validateGenericPlanV2(input, columns);
  if (
    rows.length > 10000 ||
    rows.some(
      (row) =>
        row.length !== columns.length ||
        row.some((cell) => cell !== null && typeof cell !== 'string'),
    )
  )
    throw new Error('Invalid dataset rows');
  const outputs: GenericResultV2['steps'] = [];
  for (const step of plan.steps) {
    if (step.kind === 'aggregate') {
      const metrics = step.metrics;
      const diagnostics: Record<string, Diagnostic> = Object.fromEntries(
        metrics.map((m) => [
          m.id,
          { consideredRows: 0, missingRows: 0, invalidRows: 0, zeroDivisionRows: 0 },
        ]),
      );
      type State = {
        keys: ResultRow['keys'];
        values: Record<string, { count: number; distinct: Set<string>; value: Decimal | null }>;
      };
      const groups = new Map<string, State>();
      function group(keys: ResultRow['keys']): State {
        const id = JSON.stringify(keys);
        let value = groups.get(id);
        if (!value) {
          if (groups.size >= GENERIC_V2_LIMITS.intermediateRows) throw new Error('Too many groups');
          value = {
            keys,
            values: Object.fromEntries(
              metrics.map((m) => [m.id, { count: 0, distinct: new Set<string>(), value: null }]),
            ),
          };
          groups.set(id, value);
        }
        return value;
      }
      if (!step.groupBy.length) group([]);
      let matchedRows = 0;
      for (const row of rows) {
        if (!matches(step.where, row, columns)) continue;
        matchedRows++;
        const keys = step.groupBy.map((key) => ({
          column: key.column,
          value:
            row[key.column] === null || key.kind === 'column'
              ? row[key.column]
              : dateBucket(row[key.column]!, key.bucket),
        }));
        const state = group(keys);
        for (const metric of step.metrics) {
          if (!matches(metric.where, row, columns)) continue;
          const diag = diagnostics[metric.id],
            current = state.values[metric.id];
          diag.consideredRows++;
          if (metric.op === 'count_rows') {
            current.count++;
            continue;
          }
          if (metric.op === 'count_non_null' || metric.op === 'count_distinct') {
            const value = row[metric.column];
            if (value === null) {
              diag.missingRows++;
              continue;
            }
            current.count++;
            current.distinct.add(value);
            continue;
          }
          const result = evaluate(metric.expression, row);
          if (!result.number) {
            if (result.reason === 'missing') diag.missingRows++;
            else if (result.reason === 'zero') diag.zeroDivisionRows++;
            else diag.invalidRows++;
            continue;
          }
          current.count++;
          if (!current.value) current.value = result.number;
          else if (metric.op === 'sum' || metric.op === 'average')
            current.value = add(current.value, result.number);
          else if (
            (metric.op === 'min' && compare(result.number, current.value) < 0) ||
            (metric.op === 'max' && compare(result.number, current.value) > 0)
          )
            current.value = result.number;
        }
      }
      const resultRows: ResultRow[] = [...groups.values()].map((state) => ({
        keys: state.keys,
        reason: null,
        values: Object.fromEntries(
          step.metrics.map((m) => {
            const value = state.values[m.id];
            if (m.op === 'count_rows' || m.op === 'count_non_null')
              return [m.id, String(value.count)];
            if (m.op === 'count_distinct') return [m.id, String(value.distinct.size)];
            if (!value.value) return [m.id, null];
            const result =
              m.op === 'average'
                ? divide(value.value, { value: BigInt(value.count), scale: 0 }, m.scale)
                : value.value;
            return [m.id, result ? formatDecimal(result) : null];
          }),
        ),
      }));
      resultRows.sort(compareKeys);
      outputs.push({
        id: step.id,
        kind: 'aggregate',
        matchedRows,
        truncated: false,
        diagnostics,
        rows: resultRows,
      });
    } else if (step.kind === 'percentage') {
      const numerator = outputs.find((x) => x.id === step.numerator.step),
        denominator = outputs.find((x) => x.id === step.denominator.step);
      if (
        !numerator ||
        numerator.kind !== 'aggregate' ||
        !denominator ||
        denominator.kind !== 'aggregate'
      )
        throw new Error('Missing percentage input');
      const denominatorPlan = plan.steps.find((x) => x.id === step.denominator.step);
      if (!denominatorPlan || denominatorPlan.kind !== 'aggregate')
        throw new Error('Missing percentage denominator');
      const denominatorByKey = new Map(
        denominator.rows.map((row) => [JSON.stringify(row.keys), row]),
      );
      outputs.push({
        id: step.id,
        kind: 'percentage',
        rows: numerator.rows.map((row) => {
          const value = row.values[step.numerator.metric];
          const divisor = denominatorPlan.groupBy.length
            ? (denominatorByKey.get(JSON.stringify(row.keys))?.values[step.denominator.metric] ??
              null)
            : denominator.rows[0].values[step.denominator.metric];
          const parsed = value === null ? null : parseDecimal(value);
          const number =
            parsed && divisor !== null
              ? divide(
                  { ...parsed, value: parsed.value * BigInt(100) },
                  parseDecimal(divisor)!,
                  step.scale,
                )
              : null;
          return {
            keys: row.keys,
            values: { percentage: number ? formatDecimal(number) : null },
            reason:
              value === null || divisor === null
                ? 'missing_input'
                : number
                  ? null
                  : 'zero_denominator',
          };
        }),
      });
    } else if (step.kind === 'growth') {
      const source = outputs.find((x) => x.id === step.source);
      const sourcePlan = plan.steps.find((x) => x.id === step.source);
      if (
        !source ||
        source.kind !== 'aggregate' ||
        !sourcePlan ||
        sourcePlan.kind !== 'aggregate' ||
        sourcePlan.groupBy[0]?.kind !== 'date'
      )
        throw new Error('Missing growth source');
      const bucketType = sourcePlan.groupBy[0].bucket;
      const rowsByBucket = new Map(source.rows.map((row) => [row.keys[0].value, row]));
      outputs.push({
        id: step.id,
        kind: 'growth',
        rows: source.rows.map((row) => {
          const bucket = row.keys[0].value;
          const prior = bucket === null ? null : previousCalendarBucket(bucket, bucketType);
          const previous =
            prior === null ? null : (rowsByBucket.get(prior)?.values[step.metric] ?? null);
          const current = row.values[step.metric];
          const diff =
            current !== null && previous !== null
              ? add(parseDecimal(current)!, parseDecimal(previous)!, BigInt(-1))
              : null;
          const number =
            diff && previous !== null
              ? divide(
                  { ...diff, value: diff.value * BigInt(100) },
                  parseDecimal(previous)!,
                  step.scale,
                )
              : null;
          return {
            keys: row.keys,
            values: { growth: number ? formatDecimal(number) : null },
            reason:
              current === null || previous === null
                ? 'missing_input'
                : number
                  ? null
                  : 'zero_denominator',
          };
        }),
      });
    } else if (step.kind === 'period_compare') {
      const source = outputs.find((item) => item.id === step.source);
      const sourcePlan = plan.steps.find((item) => item.id === step.source);
      if (!source || source.kind !== 'aggregate' || !sourcePlan || sourcePlan.kind !== 'aggregate')
        throw new Error('Missing period comparison source');
      outputs.push(compareGenericPeriods(step, sourcePlan, source));
    } else if (step.kind === 'period_change') {
      const source = outputs.find((item) => item.id === step.source);
      if (!source || source.kind !== 'period_compare') throw new Error('Missing period comparison');
      outputs.push({
        id: step.id,
        kind: 'period_change',
        rows: source.rows.map((row) => {
          const earlier = row.values[`before_${step.condition}`];
          const later = row.values[`after_${step.condition}`];
          const previousNumber = earlier === null ? null : parseDecimal(earlier);
          const laterNumber = later === null ? null : parseDecimal(later);
          if (!previousNumber || !laterNumber) throw new Error('Invalid period comparison values');
          const diff = add(laterNumber, previousNumber, -BigInt(1));
          const number = divide(
            { ...diff, value: diff.value * BigInt(100) },
            previousNumber,
            step.scale,
          );
          return {
            keys: row.keys,
            values: { change: number ? formatDecimal(number) : null },
            reason: number ? null : 'zero_denominator',
          };
        }),
      });
    } else {
      const source = outputs.find((x) => x.id === step.source);
      if (
        !source ||
        (source.kind !== 'aggregate' && source.kind !== 'percentage' && source.kind !== 'growth')
      )
        throw new Error('Missing rank input');
      const percentageKey = source.kind === 'growth' ? 'growth' : 'percentage';
      const sorted = [...source.rows].sort((a, b) => {
        const key = step.sortBy;
        const x =
          key.kind === 'group'
            ? a.keys.find((k) => k.column === key.column)!.value
            : a.values[key.kind === 'metric' ? key.metric : percentageKey];
        const y =
          key.kind === 'group'
            ? b.keys.find((k) => k.column === key.column)!.value
            : b.values[key.kind === 'metric' ? key.metric : percentageKey];
        if (x === null && y !== null) return 1;
        if (y === null && x !== null) return -1;
        const result =
          x === null || y === null
            ? 0
            : key.kind === 'group'
              ? compareText(x, y)
              : compareExactDecimalsV2(x, y);
        return (step.direction === 'desc' ? -result : result) || compareKeys(a, b);
      });
      outputs.push({ id: step.id, kind: 'rank', rows: sorted.slice(0, step.limit) });
    }
  }
  return validateGenericResultV2(
    { version: 2, datasetId, sourceRows: rows.length, steps: outputs },
    plan,
    columns,
    datasetId,
    rows.length,
  );
}
