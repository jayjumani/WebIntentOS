'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { barPositions, donutSegments, scatterPositions } from '@/lib/analytics/generic-charts';

export type ChartColumn = {
  name: string;
  type: string;
  uniqueValues?: number;
  unavailable?: boolean;
  categories?: { value: string; count: number }[];
};
const grouped = z.object({
  datasetId: z.uuid(),
  groupIndex: z.number(),
  valueIndex: z.number(),
  groupName: z.string(),
  valueName: z.string(),
  excludedRows: z.number(),
  truncated: z.boolean(),
  groups: z.array(z.object({ value: z.string(), total: z.string(), count: z.number() })).max(100),
});
const relationship = z.object({
  datasetId: z.uuid(),
  xIndex: z.number(),
  yIndex: z.number(),
  xName: z.string(),
  yName: z.string(),
  excludedRows: z.number(),
  validCount: z.number(),
  truncated: z.boolean(),
  points: z.array(z.object({ x: z.string(), y: z.string() })).max(200),
});

function useChartData<T>(url: string, schema: z.ZodType<T>, version = 0) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>();
  const key = `${url}|${version}`;
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok)
          throw new Error(
            'Chart data is unavailable. Check the local database setup and selected columns.',
          );
        const data = schema.parse(await response.json());
        if (!controller.signal.aborted) setState({ key, data });
      } catch {
        if (!controller.signal.aborted)
          setState({
            key,
            error:
              'Chart data is unavailable. Check the local database setup and selected columns.',
          });
      }
    }
    void load();
    return () => controller.abort();
  }, [url, key, schema]);
  return state?.key === key ? state : undefined;
}

export function GroupTotals({ id, columns }: { id: string; columns: ChartColumn[] }) {
  const all = columns.map((c, index) => ({ ...c, index }));
  const categories = all.filter((c) => ['text', 'boolean'].includes(c.type));
  const numbers = all.filter((c) => ['integer', 'decimal'].includes(c.type) && !c.unavailable);
  const suggested = categories
    .filter((c) => c.uniqueValues !== undefined && c.uniqueValues >= 2 && c.uniqueValues <= 10)
    .sort((a, b) => a.uniqueValues! - b.uniqueValues!)[0];
  const [group, setGroup] = useState(suggested?.index ?? categories[0]?.index ?? -1);
  const [value, setValue] = useState(numbers[0]?.index ?? -1);
  const [version, setVersion] = useState(0);
  const [enabled, setEnabled] = useState(!!suggested);
  const url =
    enabled && group >= 0 && value >= 0
      ? `/api/generic-datasets/group-totals?${new URLSearchParams({ id, group: String(group), value: String(value) })}`
      : '';
  const state = useChartData(url, grouped, version);
  if (!categories.length || !numbers.length) return null;
  const data = state?.data;
  const result =
    data?.datasetId === id && data.groupIndex === group && data.valueIndex === value
      ? data
      : undefined;
  const chartGroups = result?.groups.slice(0, 12) ?? [];
  const bars = result && barPositions(chartGroups.map((row) => row.total));
  return (
    <article className="overview-panel">
      <h3>Compare totals by category</h3>
      <label>
        Category{' '}
        <select
          value={group}
          onChange={(e) => {
            setGroup(Number(e.target.value));
            setEnabled(true);
          }}
        >
          {categories.map((c) => (
            <option key={c.index} value={c.index}>
              {c.name}
            </option>
          ))}
        </select>
      </label>{' '}
      <label>
        Numeric value{' '}
        <select
          value={value}
          onChange={(e) => {
            setValue(Number(e.target.value));
            setEnabled(true);
          }}
        >
          {numbers.map((c) => (
            <option key={c.index} value={c.index}>
              {c.name}
            </option>
          ))}
        </select>
      </label>{' '}
      <button
        type="button"
        onClick={() => {
          setEnabled(true);
          setVersion((v) => v + 1);
        }}
      >
        Calculate totals
      </button>
      {!enabled && (
        <p>Choose columns to compare; high-cardinality categories are not charted automatically.</p>
      )}
      {url && !state && <p role="status">Calculating totals…</p>}
      {state?.error && <p role="alert">{state.error}</p>}
      {result && (
        <>
          {result.groups.length === 0 ? (
            <p>No rows have both selected values.</p>
          ) : bars ? (
            <svg
              role="img"
              aria-label={`Bar chart of ${result.valueName} totals by ${result.groupName}`}
              viewBox={`0 0 500 ${Math.max(35, chartGroups.length * 28)}`}
              style={{ width: '100%', maxHeight: 400 }}
            >
              {chartGroups.map((row, i) => (
                <g key={i}>
                  <text x="0" y={i * 28 + 18} fontSize="12">
                    {row.value.length > 24 ? `${row.value.slice(0, 24)}…` : row.value || '(empty)'}
                  </text>
                  <rect
                    x={bars[i] < 0 ? 300 + bars[i] * 180 : 300}
                    y={i * 28 + 5}
                    width={Math.abs(bars[i]) * 180}
                    height="16"
                    fill="#2563eb"
                  />
                </g>
              ))}
            </svg>
          ) : (
            <p>Chart scale is unavailable for large values; exact totals are shown below.</p>
          )}
          <table className="dataset-table">
            <thead>
              <tr>
                <th>{result.groupName}</th>
                <th>Total {result.valueName}</th>
                <th>Rows</th>
              </tr>
            </thead>
            <tbody>
              {result.groups.map((row, i) => (
                <tr key={i}>
                  <td>{row.value || '(empty string)'}</td>
                  <td>{row.total}</td>
                  <td>{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            {result.excludedRows} rows excluded because a selected field was missing.{' '}
            {result.groups.length > 12 &&
              'The chart shows the first 12 groups; the table shows more. '}
            {result.truncated && 'Showing the first 100 groups by total.'}
          </p>
        </>
      )}
    </article>
  );
}

export const categoryColors = [
  '#2563eb',
  '#7c3aed',
  '#0d9488',
  '#f97316',
  '#db2777',
  '#0891b2',
  '#65a30d',
  '#d97706',
  '#4f46e5',
  '#475569',
];
export function CategoryDonut({ column }: { column: ChartColumn }) {
  const categories = column.categories ?? [];
  const segments = donutSegments(categories, column.uniqueValues);
  if (!segments)
    return column.uniqueValues && column.uniqueValues > 10 ? (
      <p>Too many categories for a donut chart; the most frequent values are listed below.</p>
    ) : null;
  const gradient = segments
    .map((segment, i) => `${categoryColors[i]} ${segment.start}% ${segment.end}%`)
    .join(', ');
  return (
    <div
      role="img"
      aria-label={`Donut chart of ${column.name} frequencies`}
      style={{
        width: 100,
        height: 100,
        borderRadius: '50%',
        background: `conic-gradient(${gradient})`,
        position: 'relative',
        margin: '12px 0',
      }}
    >
      <span style={{ position: 'absolute', inset: 28, borderRadius: '50%', background: 'white' }} />
    </div>
  );
}

export function NumericRelationship({ id, columns }: { id: string; columns: ChartColumn[] }) {
  const numbers = columns
    .map((c, index) => ({ ...c, index }))
    .filter((c) => ['integer', 'decimal'].includes(c.type) && !c.unavailable);
  const [x, setX] = useState(numbers[0]?.index ?? -1);
  const [y, setY] = useState(numbers[1]?.index ?? -1);
  const url =
    x >= 0 && y >= 0 && x !== y
      ? `/api/generic-datasets/numeric-points?${new URLSearchParams({ id, x: String(x), y: String(y) })}`
      : '';
  const state = useChartData(url, relationship);
  if (numbers.length < 2) return null;
  const data = state?.data;
  const result =
    data?.datasetId === id && data.xIndex === x && data.yIndex === y ? data : undefined;
  const points = result && scatterPositions(result.points);
  return (
    <article className="overview-panel">
      <h3>Numeric relationship</h3>
      <label>
        Horizontal axis{' '}
        <select value={x} onChange={(e) => setX(Number(e.target.value))}>
          {numbers.map((c) => (
            <option key={c.index} value={c.index}>
              {c.name}
            </option>
          ))}
        </select>
      </label>{' '}
      <label>
        Vertical axis{' '}
        <select value={y} onChange={(e) => setY(Number(e.target.value))}>
          {numbers.map((c) => (
            <option key={c.index} value={c.index}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {x === y && <p>Choose two different numeric columns.</p>}
      {url && !state && <p role="status">Loading relationship…</p>}
      {state?.error && <p role="alert">{state.error}</p>}
      {result && (
        <>
          {!result.points.length ? (
            <p>No rows have both numeric values.</p>
          ) : points ? (
            <svg
              role="img"
              aria-label={`Scatter chart of ${result.yName} against ${result.xName}`}
              viewBox="0 0 100 100"
              style={{ width: '100%', maxHeight: 260 }}
            >
              <path d="M5 5 V95 H95" stroke="#94a3b8" fill="none" />
              {points.map((point, i) => (
                <circle key={i} cx={point.x} cy={point.y} r="2" fill="#2563eb" />
              ))}
            </svg>
          ) : (
            <p>Chart scale is unavailable for large values; exact values are shown below.</p>
          )}
          <p>
            {result.xName} (horizontal) · {result.yName} (vertical). {result.excludedRows} rows
            excluded for missing values.{' '}
            {result.truncated && `Showing the first 200 of ${result.validCount} complete rows.`}
          </p>
          <details>
            <summary>View plotted values</summary>
            <table className="dataset-table">
              <thead>
                <tr>
                  <th>{result.xName}</th>
                  <th>{result.yName}</th>
                </tr>
              </thead>
              <tbody>
                {result.points.map((p, i) => (
                  <tr key={i}>
                    <td>{p.x}</td>
                    <td>{p.y}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </article>
  );
}
