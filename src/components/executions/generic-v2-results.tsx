'use client';
import type { GenericWorkflowDetailV2 } from '@/lib/generic-workflows/workflow-detail-v2';
import { barPositions } from '@/lib/analytics/generic-charts';

export function GenericV2Results({ detail }: { detail: GenericWorkflowDetailV2 }) {
  const columnName = (index: number) => detail.columnNames?.[index] ?? `Column ${index + 1}`;
  const groupName = (value: string | null) =>
    value === null ? '(null)' : value === '' ? '(empty)' : value;
  function periodUnit(stepId: string) {
    const source = detail.plan?.steps.find((step) => step.id === stepId);
    if (source?.kind !== 'aggregate') return 'calendar';
    const date = source.groupBy.find((group) => group.kind === 'date');
    return date?.kind === 'date' ? date.bucket : 'calendar';
  }
  function metricLabel(stepId: string, metricId: string): string {
    const step = detail.plan?.steps.find((item) => item.id === stepId);
    if (step?.kind === 'rank') return metricLabel(step.source, metricId);
    if (step?.kind === 'period_compare') {
      const match = /^(before|after)_(\d+)$/.exec(metricId);
      const condition = match && step.conditions[Number(match[2]) - 1];
      if (match && condition)
        return `${metricLabel(step.source, condition.metric)} (${match[1] === 'before' ? step.earlierPeriod : step.laterPeriod})`;
    }
    if (step?.kind === 'percentage' && metricId === 'percentage') return 'Percentage';
    if (step?.kind === 'growth' && metricId === 'growth') return 'Growth';
    if (step?.kind === 'period_change' && metricId === 'change') {
      const comparison = detail.plan?.steps.find((item) => item.id === step.source);
      const condition =
        comparison?.kind === 'period_compare'
          ? comparison.conditions[step.condition - 1]
          : undefined;
      return condition && comparison?.kind === 'period_compare'
        ? `Change in ${metricLabel(comparison.source, condition.metric)}`
        : 'Period change';
    }
    if (step?.kind !== 'aggregate') return metricId;
    const metric = step.metrics.find((item) => item.id === metricId);
    if (!metric) return metricId;
    if (metric.op === 'count_rows') return 'Number of rows';
    if (metric.op === 'count_non_null') return `Non-null count of ${columnName(metric.column)}`;
    if (metric.op === 'count_distinct') return `Distinct count of ${columnName(metric.column)}`;
    const label = metric.op === 'average' ? 'Average' : metric.op.toUpperCase();
    return metric.expression.kind === 'column'
      ? `${label} of ${columnName(metric.expression.column)}`
      : `${label} of ${metric.id} (approved calculation)`;
  }
  return (
    <section aria-label="Analysis results">
      <h2>Analysis results</h2>
      <p>
        {detail.datasetName ?? 'Details restricted'} · {detail.status}
      </p>
      {detail.requestText && <p>{detail.requestText}</p>}
      {detail.plan && (
        <>
          <h3>Approved plan</h3>
          <ol>
            {detail.plan.steps.map((step) => (
              <li key={step.id}>
                {step.kind === 'aggregate'
                  ? step.metrics.map((metric) => metric.op.replaceAll('_', ' ')).join(', ')
                  : step.kind}
              </li>
            ))}
          </ol>
        </>
      )}
      {detail.status === 'failed' && (
        <p role="alert">The analysis failed. No partial results were saved.</p>
      )}
      {detail.result?.steps.map((step) => (
        <article className="overview-panel" key={step.id}>
          <h3>{step.id}</h3>
          {detail.plan?.steps
            .filter((planned) => planned.id === step.id)
            .map((planned) => (
              <p key={planned.id}>
                {planned.kind === 'aggregate'
                  ? `Dataset rows ${planned.where ? 'matching the approved filter are included' : 'are included'}, including duplicates. Individual metrics may have their own approved filters.`
                  : planned.kind === 'percentage'
                    ? `Percentage of ${metricLabel(planned.numerator.step, planned.numerator.metric)} relative to ${metricLabel(planned.denominator.step, planned.denominator.metric)}.`
                    : planned.kind === 'growth'
                      ? 'Percentage change from the previous calendar period; missing periods are not skipped.'
                      : planned.kind === 'period_change'
                        ? 'Percentage change uses the earlier period as its denominator; a zero denominator is unavailable.'
                        : planned.kind === 'period_compare'
                          ? `Comparing ${periodUnit(planned.source)} buckets starting ${planned.earlierPeriod} and ${planned.laterPeriod}; ${planned.conditions.map((condition) => `${metricLabel(planned.source, condition.metric)} must ${condition.direction}`).join(' and ')}.`
                          : `Sorted ${planned.direction === 'desc' ? 'highest to lowest' : 'lowest to highest'}, limited to ${planned.limit} rows.`}
              </p>
            ))}
          {step.kind === 'rank' &&
            step.rows.length > 0 &&
            (() => {
              const planned = detail.plan?.steps.find((item) => item.id === step.id);
              const sort = planned?.kind === 'rank' ? planned.sortBy : null;
              const source =
                planned?.kind === 'rank'
                  ? detail.plan?.steps.find((item) => item.id === planned.source)
                  : null;
              const metric =
                sort?.kind === 'metric'
                  ? sort.metric
                  : source?.kind === 'growth'
                    ? 'growth'
                    : 'percentage';
              const value = sort && sort.kind !== 'group' ? step.rows[0].values[metric] : null;
              return (
                <p>
                  First ranked group:{' '}
                  {step.rows[0].keys
                    .map((key) => `${columnName(key.column)}: ${groupName(key.value)}`)
                    .join(' · ')}
                  {value !== null &&
                    value !== undefined &&
                    ` — ${metricLabel(step.id, metric)}: ${value}${metric === 'percentage' || metric === 'growth' ? '%' : ''}`}
                  .
                </p>
              );
            })()}
          {step.kind === 'aggregate' &&
            Object.entries(step.diagnostics).map(([metric, counts]) => (
              <p key={metric}>
                {metricLabel(step.id, metric)}: {counts.consideredRows} rows considered
                {counts.missingRows > 0 && `; ${counts.missingRows} missing`}
                {counts.invalidRows > 0 && `; ${counts.invalidRows} invalid`}
                {counts.zeroDivisionRows > 0 && `; ${counts.zeroDivisionRows} division by zero`}.
              </p>
            ))}
          {step.kind === 'period_compare' && (
            <p>
              {step.comparedGroups} groups compared; {step.missingPeriodGroups} missing a comparison
              period; {step.unavailableGroups} with unavailable values; {step.undatedGroups} with
              undated records. Missing periods and unavailable values are not treated as zero.
            </p>
          )}
          {step.rows.length === 0 && <p>No matching rows.</p>}
          {step.rows.length > 0 &&
            (() => {
              const metricNames = Object.keys(step.rows[0].values);
              if (step.rows.length < 2 || step.rows[0].keys.length === 0) return null;
              return metricNames.map((metric) => {
                const available = step.rows.filter((row) => row.values[metric] !== null);
                const chartRows = available.slice(0, 12);
                if (chartRows.length < 2) return null;
                const bars = barPositions(chartRows.map((row) => row.values[metric]!));
                if (!bars) return null;
                return (
                  <figure key={metric}>
                    <figcaption>{metricLabel(step.id, metric)} by group</figcaption>
                    <svg
                      role="img"
                      aria-label={`Bar chart for ${step.id}: ${metric}`}
                      viewBox={`0 0 500 ${chartRows.length * 28}`}
                      style={{ width: '100%', maxHeight: 400 }}
                    >
                      {chartRows.map((row, index) => {
                        const label = row.keys.map((key) => groupName(key.value)).join(' · ');
                        return (
                          <g key={index}>
                            <title>{`${label}: ${row.values[metric]}`}</title>
                            <text x="0" y={index * 28 + 18} fontSize="12">
                              {label.slice(0, 24)}
                            </text>
                            <rect
                              x={bars[index] < 0 ? 300 + bars[index] * 180 : 300}
                              y={index * 28 + 5}
                              width={Math.abs(bars[index]) * 180}
                              height="16"
                              fill="#2563eb"
                            />
                          </g>
                        );
                      })}
                    </svg>
                    {(available.length > chartRows.length ||
                      available.length !== step.rows.length) && (
                      <p>
                        {available.length > chartRows.length && 'Chart shows the first 12 groups. '}
                        {available.length !== step.rows.length &&
                          'Unavailable values are omitted. '}
                        Exact values are in the table.
                      </p>
                    )}
                  </figure>
                );
              });
            })()}
          <table>
            <thead>
              <tr>
                <th>Group</th>
                <th>Metric</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {step.rows.flatMap((row, index) =>
                Object.entries(row.values).map(([metric, value]) => (
                  <tr key={`${index}-${metric}`}>
                    <td>
                      {row.keys.length
                        ? row.keys
                            .map((key) => `${columnName(key.column)}: ${groupName(key.value)}`)
                            .join(' · ')
                        : 'All rows'}
                    </td>
                    <td>{metricLabel(step.id, metric)}</td>
                    <td>
                      {value === null
                        ? row.reason === 'zero_denominator'
                          ? 'Unavailable (division by zero)'
                          : 'Unavailable'
                        : `${value}${metric === 'percentage' || metric === 'growth' || metric === 'change' ? '%' : ''}`}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </article>
      ))}
    </section>
  );
}
