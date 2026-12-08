import 'server-only';
import { z } from 'zod';
import { requireAnalyticsAccess } from './server';
import { validateGenericPlan, type GenericPlan } from './generic-plan';
import { WorkflowError, type Context } from '@/lib/workflows/server';

const count = z.number().int().nonnegative().safe();
const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const profileSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  rowCount: count,
  duplicateRows: count,
  columns: z
    .array(
      z.object({
        name: z.string(),
        type: z.enum(['text', 'boolean', 'integer', 'decimal', 'date', 'empty']),
        missing: count,
        count: count.optional(),
        uniqueValues: count.optional(),
        sum: decimal.optional(),
        average: decimal.optional(),
        min: decimal.optional(),
        max: decimal.optional(),
        unavailable: z.boolean().optional(),
      }),
    )
    .max(100),
});
const groupSchema = z.object({
  datasetId: z.uuid(),
  groupIndex: count,
  valueIndex: count,
  groupName: z.string(),
  valueName: z.string(),
  excludedRows: count,
  truncated: z.boolean(),
  groups: z.array(z.object({ value: z.string(), total: decimal, count })).max(100),
});

/** Internal primitive only: callers must verify explicit approval and persist workflow results. */
export async function executeGenericPlan(
  context: Context,
  datasetId: string,
  input: unknown,
  correlation: string,
) {
  requireAnalyticsAccess(context);
  z.uuid().parse(datasetId);
  z.uuid().parse(correlation);
  const profileResponse = await context.service
    .rpc('wi_generic_profile', {
      actor: context.actor,
      target_dataset: datasetId,
      correlation,
    })
    .abortSignal(AbortSignal.timeout(15000));
  if (profileResponse.error)
    throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Dataset analysis is unavailable.');
  const parsedProfile = profileSchema.safeParse(profileResponse.data);
  if (!parsedProfile.success || parsedProfile.data.id !== datasetId)
    throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The dataset profile could not be verified.');
  const profile = parsedProfile.data;
  if (
    profile.duplicateRows > profile.rowCount ||
    profile.columns.some(
      (column) =>
        column.missing > profile.rowCount ||
        (column.count !== undefined && column.count !== profile.rowCount - column.missing) ||
        (column.uniqueValues !== undefined &&
          column.uniqueValues > profile.rowCount - column.missing),
    )
  )
    throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The dataset profile could not be verified.');
  let plan: GenericPlan;
  try {
    plan = validateGenericPlan(input, profile.columns);
  } catch {
    throw new WorkflowError(
      400,
      'INVALID_PLAN',
      'The analysis plan is not supported for this dataset.',
    );
  }
  const results: unknown[] = [];
  for (const item of plan.actions) {
    if (item.operation === 'metric') {
      const column = item.columnIndex === null ? null : profile.columns[item.columnIndex];
      let value: string | number | undefined;
      if (item.metric === 'row_count') value = profile.rowCount;
      else if (item.metric === 'non_null_count') value = profile.rowCount - column!.missing;
      else if (item.metric === 'distinct_count') value = column!.uniqueValues;
      else value = column![item.metric];
      if (value === undefined)
        throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'The requested statistic is unavailable.');
      results.push({
        ...item,
        columnName: column?.name ?? null,
        value,
        missing: column?.missing ?? 0,
      });
    } else {
      const response = await context.service
        .rpc('wi_generic_group_totals', {
          actor: context.actor,
          target_dataset: datasetId,
          group_index: item.groupIndex,
          value_index: item.valueIndex,
          correlation,
        })
        .abortSignal(AbortSignal.timeout(15000));
      if (response.error)
        throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Grouped analysis is unavailable.');
      const parsed = groupSchema.safeParse(response.data);
      if (
        !parsed.success ||
        parsed.data.datasetId !== datasetId ||
        parsed.data.groupIndex !== item.groupIndex ||
        parsed.data.valueIndex !== item.valueIndex ||
        parsed.data.groupName !== profile.columns[item.groupIndex].name ||
        parsed.data.valueName !== profile.columns[item.valueIndex].name ||
        parsed.data.excludedRows > profile.rowCount
      )
        throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Grouped analysis could not be verified.');
      const groupedRows = parsed.data.groups.reduce((total, group) => total + group.count, 0);
      if (
        parsed.data.groups.some((group) => group.count === 0) ||
        new Set(parsed.data.groups.map((group) => group.value)).size !==
          parsed.data.groups.length ||
        groupedRows + parsed.data.excludedRows > profile.rowCount ||
        (!parsed.data.truncated && groupedRows + parsed.data.excludedRows !== profile.rowCount)
      )
        throw new WorkflowError(503, 'DEPENDENCY_ERROR', 'Grouped analysis could not be verified.');
      results.push({ operation: 'group_sum', ...parsed.data });
    }
  }
  return {
    datasetId,
    datasetName: profile.name,
    rowCount: profile.rowCount,
    duplicateRows: profile.duplicateRows,
    plan,
    results,
  };
}
