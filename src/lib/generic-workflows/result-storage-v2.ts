import { z } from 'zod';
import { GENERIC_V2_LIMITS } from '@/lib/analytics/generic-plan-v2';
import { genericResultV2Schema, type GenericResultV2 } from './contracts-v2';

const MAX_STORED_BYTES = 262144;
const id = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
const diagnostic = z.strictObject({
  consideredRows: z.number().int().min(0).max(10000),
  missingRows: z.number().int().min(0).max(10000),
  invalidRows: z.number().int().min(0).max(10000),
  zeroDivisionRows: z.number().int().min(0).max(10000),
});
const compactStep = z.strictObject({
  id,
  kind: z.enum(['aggregate', 'percentage', 'rank', 'growth', 'period_compare', 'period_change']),
  columns: z.array(z.number().int().min(0).max(99)).max(GENERIC_V2_LIMITS.groups),
  metrics: z.array(id).max(GENERIC_V2_LIMITS.metrics * 2),
  rows: z
    .array(
      z
        .array(z.string().max(2048).nullable())
        .max(GENERIC_V2_LIMITS.groups + GENERIC_V2_LIMITS.metrics * 2 + 1),
    )
    .max(GENERIC_V2_LIMITS.intermediateRows),
  matchedRows: z.number().int().min(0).max(10000).optional(),
  truncated: z.literal(false).optional(),
  diagnostics: z.record(id, diagnostic).optional(),
  comparedGroups: z.number().int().min(0).max(10000).optional(),
  missingPeriodGroups: z.number().int().min(0).max(10000).optional(),
  unavailableGroups: z.number().int().min(0).max(10000).optional(),
  undatedGroups: z.number().int().min(0).max(10000).optional(),
});
const compactResult = z.strictObject({
  version: z.literal(2),
  datasetId: z.uuid(),
  sourceRows: z.number().int().min(0).max(10000),
  encoding: z.literal('compact-v1'),
  steps: z.array(compactStep).min(1).max(GENERIC_V2_LIMITS.steps),
});

// PostgreSQL's jsonb text adds a space after separators; count only separators outside strings.
export function resultStorageBytes(value: unknown): number {
  const json = JSON.stringify(value);
  if (json === undefined) throw new Error('Result is not JSON serializable');
  let quoted = false;
  let escaped = false;
  let separators = 0;
  for (const char of json) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ':' || char === ',') separators++;
  }
  return new TextEncoder().encode(json).length + separators;
}

/** Keep the original JSON for small results; compact large results without discarding rows. */
export function encodeGenericResultV2(result: GenericResultV2): unknown {
  if (resultStorageBytes(result) <= MAX_STORED_BYTES) return result;
  const encoded = compactResult.parse({
    version: 2,
    datasetId: result.datasetId,
    sourceRows: result.sourceRows,
    encoding: 'compact-v1',
    steps: result.steps.map((step) => {
      const columns = step.rows[0]?.keys.map((key) => key.column) ?? [];
      const metrics = Object.keys(step.rows[0]?.values ?? {}).sort();
      return {
        id: step.id,
        kind: step.kind,
        columns,
        metrics,
        rows: step.rows.map((row) => [
          ...row.keys.map((key) => key.value),
          ...metrics.map((metric) => row.values[metric]),
          ...(row.reason === null ? [] : [row.reason]),
        ]),
        ...(step.kind === 'aggregate'
          ? {
              matchedRows: step.matchedRows,
              truncated: step.truncated,
              diagnostics: step.diagnostics,
            }
          : {}),
        ...(step.kind === 'period_compare'
          ? {
              comparedGroups: step.comparedGroups,
              missingPeriodGroups: step.missingPeriodGroups,
              unavailableGroups: step.unavailableGroups,
              undatedGroups: step.undatedGroups,
            }
          : {}),
      };
    }),
  });
  if (resultStorageBytes(encoded) > MAX_STORED_BYTES)
    throw new Error('Result exceeds the byte limit');
  return encoded;
}

/** Decode only the tagged storage format. Result and plan validation still run afterward. */
export function decodeGenericResultV2(input: unknown): unknown {
  if (!input || typeof input !== 'object' || !('encoding' in input)) return input;
  if (resultStorageBytes(input) > MAX_STORED_BYTES)
    throw new Error('Stored result exceeds the byte limit');
  const encoded = compactResult.parse(input);
  const result = {
    version: 2,
    datasetId: encoded.datasetId,
    sourceRows: encoded.sourceRows,
    steps: encoded.steps.map((step) => {
      if (
        new Set(step.columns).size !== step.columns.length ||
        new Set(step.metrics).size !== step.metrics.length
      )
        throw new Error('Invalid compact result columns');
      const isAggregate = step.kind === 'aggregate';
      const isComparison = step.kind === 'period_compare';
      if (
        isAggregate !==
          (step.matchedRows !== undefined &&
            step.truncated === false &&
            step.diagnostics !== undefined) ||
        (!isAggregate &&
          (step.matchedRows !== undefined ||
            step.truncated !== undefined ||
            step.diagnostics !== undefined))
      )
        throw new Error('Invalid compact result metadata');
      const comparisonCounts = [
        step.comparedGroups,
        step.missingPeriodGroups,
        step.unavailableGroups,
        step.undatedGroups,
      ];
      if (
        isComparison
          ? comparisonCounts.some((value) => value === undefined)
          : comparisonCounts.some((value) => value !== undefined)
      )
        throw new Error('Invalid compact comparison metadata');
      const width = step.columns.length + step.metrics.length;
      const rows = step.rows.map((values) => {
        if (values.length !== width && values.length !== width + 1)
          throw new Error('Invalid compact result row');
        const reason = values.length === width ? null : values[width];
        if (reason !== null && reason !== 'zero_denominator' && reason !== 'missing_input')
          throw new Error('Invalid compact result reason');
        return {
          keys: step.columns.map((column, index) => ({ column, value: values[index] })),
          values: Object.fromEntries(
            step.metrics.map((metric, index) => [metric, values[step.columns.length + index]]),
          ),
          reason,
        };
      });
      return {
        id: step.id,
        kind: step.kind,
        ...(isAggregate
          ? {
              matchedRows: step.matchedRows,
              truncated: step.truncated,
              diagnostics: step.diagnostics,
            }
          : {}),
        ...(isComparison
          ? {
              comparedGroups: step.comparedGroups,
              missingPeriodGroups: step.missingPeriodGroups,
              unavailableGroups: step.unavailableGroups,
              undatedGroups: step.undatedGroups,
            }
          : {}),
        rows,
      };
    }),
  };
  return genericResultV2Schema.parse(result);
}

/** Decode a stored detail before passing it to the existing strict detail schema. */
export function decodeGenericV2Detail(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !('result' in input))
    return input;
  return { ...input, result: decodeGenericResultV2(input.result) };
}
