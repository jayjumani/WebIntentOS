'use client';
import Link from 'next/link';
import type { CommerceDetail } from '@/lib/commerce-workflows/contracts';

const title = {
  revenue_summary: 'Revenue and orders',
  revenue_by_region: 'Revenue by region',
  top_products: 'Top five products by revenue',
  revenue_trends: 'Revenue trend',
} as const;
const explanation = {
  revenue_summary: 'Revenue is quantity multiplied by unit price. Orders are counted by order ID.',
  revenue_by_region:
    'Revenue is grouped by region and calculated from order-item quantities and prices.',
  top_products: 'Products are ranked by revenue, calculated from order-item quantities and prices.',
  revenue_trends: 'Revenue is grouped by the selected time period using the order date.',
} as const;
function label(value: string) {
  return value.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}
function RevenueChart({
  rows,
  currency,
}: {
  rows: { name: string; revenue: string }[];
  currency: string;
}) {
  if (!rows.length) return null;
  const shown = rows.slice(0, 12);
  const maximum = Math.max(1, ...shown.map((row) => Number(row.revenue)));
  return (
    <figure>
      <figcaption>
        Revenue comparison{rows.length > shown.length ? ' (first 12 shown)' : ''}
      </figcaption>
      {shown.map((row, index) => (
        <div key={`${row.name}-${index}`}>
          <span>{row.name} </span>
          <meter
            min={0}
            max={maximum}
            value={Number(row.revenue)}
            aria-label={`${row.name}: ${currency} ${row.revenue}`}
          />
          <span>
            {' '}
            {currency} {row.revenue}
          </span>
        </div>
      ))}
    </figure>
  );
}
export function CommerceExecutionDetail({ detail }: { detail: CommerceDetail }) {
  return (
    <>
      <Link className="auth-back" href="/executions">
        Execution history
      </Link>
      <div className="results-heading">
        <h1>Commerce analysis</h1>
        {detail.requestText && <p>{detail.requestText}</p>}
      </div>
      <div className="execution-meta">
        <strong>Status: {detail.status}</strong>
        <span>Approval: Approved</span>
        <span>Started {new Date(detail.createdAt).toLocaleString()}</span>
      </div>
      <p>
        Business date: {detail.businessDate} · {detail.clockMode} · Asia/Kolkata
      </p>
      {detail.status === 'failed' && (
        <p role="alert">
          The analysis failed. No partial results were saved. Prepare a new plan to try again.
        </p>
      )}
      {!detail.plan && <p>Execution details are visible to the actor who ran this analysis.</p>}
      {detail.plan && (
        <section className="results-panel">
          <h2>Approved plan</h2>
          <ol>
            {detail.plan.map((action) => (
              <li key={action.operation}>
                {title[action.operation]}
                {'grouping' in action ? ` · ${action.grouping}` : ''} ·{' '}
                {action.startDate ?? 'earliest'} to {action.endDate ?? 'latest'}
              </li>
            ))}
          </ol>
        </section>
      )}
      {detail.results?.map((item) => (
        <section className="results-panel" key={item.operation}>
          <h2>{title[item.operation]}</h2>
          <p>{explanation[item.operation]}</p>
          <p>Currency: {item.currency}</p>
          {item.operation === 'revenue_summary' ? (
            <div className="results-table-scroll">
              <table className="results-table">
                <tbody>
                  <tr>
                    <th>Revenue</th>
                    <td>{item.result.totalRevenue}</td>
                  </tr>
                  <tr>
                    <th>Orders</th>
                    <td>{item.result.orderCount}</td>
                  </tr>
                  <tr>
                    <th>Units sold</th>
                    <td>{item.result.unitsSold}</td>
                  </tr>
                  <tr>
                    <th>Average order value</th>
                    <td>{item.result.averageOrderValue ?? '—'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <>
              {item.operation === 'revenue_by_region' && (
                <RevenueChart
                  currency={item.currency}
                  rows={item.result.rows.map((row) => ({
                    name: row.region ?? 'Unknown',
                    revenue: row.revenue,
                  }))}
                />
              )}
              {item.operation === 'top_products' && (
                <RevenueChart
                  currency={item.currency}
                  rows={item.result.rows.map((row) => ({
                    name: row.productName,
                    revenue: row.revenue,
                  }))}
                />
              )}
              {item.operation === 'revenue_trends' && (
                <RevenueChart
                  currency={item.currency}
                  rows={item.result.rows.map((row) => ({ name: row.period, revenue: row.revenue }))}
                />
              )}
              {'truncated' in item.result && item.result.truncated && (
                <p>Results are truncated to the display limit.</p>
              )}
              {item.result.rows.length ? (
                <details className="result-details" open>
                  <summary>Detailed results</summary>
                  <div className="results-table-scroll">
                    <table className="results-table">
                      <thead>
                        <tr>
                          {Object.keys(item.result.rows[0]).map((key) => (
                            <th key={key}>{label(key)}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {item.result.rows.map((row, index) => (
                          <tr key={index}>
                            {Object.entries(row).map(([key, value]) => (
                              <td key={key}>{value ?? 'Unknown'}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ) : (
                <p>No records match this date range.</p>
              )}
            </>
          )}
        </section>
      ))}
    </>
  );
}
