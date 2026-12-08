import { compareExactDecimalsV2, type GenericPlanV2 } from './generic-plan-v2';
import type { GenericResultV2 } from '@/lib/generic-workflows/contracts-v2';

type Aggregate = Extract<GenericPlanV2['steps'][number], { kind: 'aggregate' }>;
type Comparison = Extract<GenericPlanV2['steps'][number], { kind: 'period_compare' }>;
type AggregateResult = Extract<GenericResultV2['steps'][number], { kind: 'aggregate' }>;

/** Compare complete source groups; missing periods and unavailable values never become zero. */
export function compareGenericPeriods(
  step: Comparison,
  sourcePlan: Aggregate,
  source: AggregateResult,
) {
  const dateIndex = sourcePlan.groupBy.findIndex((key) => key.kind === 'date');
  const categoryIndex = sourcePlan.groupBy.findIndex((key) => key.kind === 'column');
  if (dateIndex < 0 || categoryIndex < 0) throw new Error('Invalid period grouping');
  const groups = new Map<
    string,
    {
      key: (typeof source.rows)[number]['keys'][number];
      earlier?: (typeof source.rows)[number];
      later?: (typeof source.rows)[number];
      undated: boolean;
    }
  >();
  for (const row of source.rows) {
    const key = row.keys[categoryIndex];
    const id = JSON.stringify(key);
    let entry = groups.get(id);
    if (!entry) {
      entry = { key, undated: false };
      groups.set(id, entry);
    }
    const date = row.keys[dateIndex].value;
    if (date === null) entry.undated = true;
    else if (date === step.earlierPeriod) entry.earlier = row;
    else if (date === step.laterPeriod) entry.later = row;
  }
  let comparedGroups = 0;
  let missingPeriodGroups = 0;
  let unavailableGroups = 0;
  let undatedGroups = 0;
  const rows: {
    keys: (typeof source.rows)[number]['keys'];
    values: Record<string, string>;
    reason: null;
  }[] = [];
  for (const entry of groups.values()) {
    if (entry.undated) undatedGroups++;
    if (!entry.earlier || !entry.later) {
      missingPeriodGroups++;
      continue;
    }
    const values: Record<string, string> = {};
    let matches = true;
    let unavailable = false;
    step.conditions.forEach((condition, index) => {
      const earlier = entry.earlier!.values[condition.metric];
      const later = entry.later!.values[condition.metric];
      if (earlier === null || later === null || earlier === undefined || later === undefined) {
        unavailable = true;
        return;
      }
      values[`before_${index + 1}`] = earlier;
      values[`after_${index + 1}`] = later;
      const compared = compareExactDecimalsV2(later, earlier);
      if (condition.direction === 'increase' ? compared <= 0 : compared >= 0) matches = false;
    });
    if (unavailable) unavailableGroups++;
    else {
      comparedGroups++;
      if (matches) rows.push({ keys: [entry.key], values, reason: null });
    }
  }
  return {
    id: step.id,
    kind: 'period_compare' as const,
    comparedGroups,
    missingPeriodGroups,
    unavailableGroups,
    undatedGroups,
    rows,
  };
}
