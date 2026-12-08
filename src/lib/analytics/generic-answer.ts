import type { GenericDetail } from '@/lib/generic-workflows/contracts';

/** Describe only operations contained in the approved, persisted result. */
export function genericAnswer(detail: GenericDetail): string[] {
  if (detail.status !== 'succeeded' || !detail.results) return [];
  return detail.results.map((result) => {
    if (result.operation === 'metric') {
      const label: Record<typeof result.metric, string> = {
        row_count: 'Number of rows',
        non_null_count: 'Number of non-empty values',
        distinct_count: 'Number of distinct values',
        sum: 'Total',
        average: 'Average',
        min: 'Minimum',
        max: 'Maximum',
      };
      return `${label[result.metric]}${result.columnName ? ` for ${result.columnName}` : ''}: ${result.value}.${result.missing ? ` ${result.missing} missing values were excluded.` : ''}`;
    }
    return `Totals for ${result.valueName} by ${result.groupName} are shown below. ${result.excludedRows} ${result.excludedRows === 1 ? 'row was' : 'rows were'} excluded because the group or value was missing.${result.truncated ? ' Only the leading 100 groups are shown.' : ''}`;
  });
}
