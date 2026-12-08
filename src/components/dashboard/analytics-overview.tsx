'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, BarChart3, Boxes, CircleDollarSign, ShoppingBag } from 'lucide-react';
import {
  analyticsResponse,
  type AnalyticsRequest,
  type AnalyticsResponse,
} from '@/lib/analytics/contracts';

type Summary = Extract<AnalyticsResponse, { operation: 'revenue_summary' }>;
type Trend = Extract<AnalyticsResponse, { operation: 'revenue_trends' }>;
type Products = Extract<AnalyticsResponse, { operation: 'top_products' }>;
type Regions = Extract<AnalyticsResponse, { operation: 'revenue_by_region' }>;
type State =
  | { status: 'loading' | 'empty' | 'signed-out' | 'error' }
  | {
      status: 'ready';
      datasetName: string;
      summary: Summary | null;
      trend: Trend | null;
      products: Products | null;
      regions: Regions | null;
    };

function displayDecimal(value: string) {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}

async function getAnalytics(
  request: AnalyticsRequest,
  signal: AbortSignal,
): Promise<AnalyticsResponse | null> {
  try {
    const response = await fetch('/api/analytics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
    });
    if (!response.ok) return null;
    const parsed = analyticsResponse.safeParse(await response.json());
    return parsed.success && parsed.data.operation === request.operation ? parsed.data : null;
  } catch {
    return null;
  }
}

export function AnalyticsOverview() {
  const [state, setState] = useState<State>({ status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/dataset', { signal: controller.signal });
        if (response.status === 401) return setState({ status: 'signed-out' });
        if (!response.ok) return setState({ status: 'error' });
        const data: unknown = await response.json();
        if (!data || typeof data !== 'object' || !('dataset' in data))
          return setState({ status: 'error' });
        if (!data.dataset) return setState({ status: 'empty' });
        if (
          typeof data.dataset !== 'object' ||
          !('name' in data.dataset) ||
          typeof data.dataset.name !== 'string'
        )
          return setState({ status: 'error' });
        const datasetName = data.dataset.name;
        const [summary, trend, products, regions] = await Promise.all([
          getAnalytics({ operation: 'revenue_summary' }, controller.signal),
          getAnalytics({ operation: 'revenue_trends', grouping: 'month' }, controller.signal),
          getAnalytics({ operation: 'top_products' }, controller.signal),
          getAnalytics({ operation: 'revenue_by_region' }, controller.signal),
        ]);
        if (!controller.signal.aborted)
          setState({
            status: 'ready',
            datasetName,
            summary: summary?.operation === 'revenue_summary' ? summary : null,
            trend: trend?.operation === 'revenue_trends' ? trend : null,
            products: products?.operation === 'top_products' ? products : null,
            regions: regions?.operation === 'revenue_by_region' ? regions : null,
          });
      } catch {
        if (!controller.signal.aborted) setState({ status: 'error' });
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  if (state.status === 'loading')
    return (
      <div className="analytics-placeholder" role="status">
        Loading your business overview…
      </div>
    );
  if (state.status === 'signed-out')
    return (
      <div className="analytics-placeholder">
        <strong>Your data, all in one place</strong>
        <p>Sign in to see your workspace analytics.</p>
        <Link href="/sign-in">Sign in →</Link>
      </div>
    );
  if (state.status === 'empty')
    return (
      <div className="analytics-placeholder">
        <strong>Your business overview starts here</strong>
        <p>Import a compatible commerce CSV to see revenue, orders, products and trends.</p>
        <Link href="/dataset">Import your data →</Link>
      </div>
    );
  if (state.status === 'error')
    return (
      <div className="analytics-placeholder" role="alert">
        Your business overview is unavailable. Check your connection and refresh to try again.
      </div>
    );

  if (state.status !== 'ready') return null;
  const { datasetName, summary, trend, products, regions } = state;
  const rows = trend?.result.rows.slice(-12) ?? [];
  const max = Math.max(1, ...rows.map((row) => Number(row.revenue)));
  const cards = [
    {
      label: 'Total revenue',
      value: summary
        ? `${summary.currency} ${displayDecimal(summary.result.totalRevenue)}`
        : 'Unavailable',
      icon: CircleDollarSign,
      tone: 'blue',
    },
    {
      label: 'Total orders',
      value: summary ? summary.result.orderCount.toLocaleString() : 'Unavailable',
      icon: ShoppingBag,
      tone: 'teal',
    },
    {
      label: 'Units sold',
      value: summary ? displayDecimal(summary.result.unitsSold) : 'Unavailable',
      icon: Boxes,
      tone: 'violet',
    },
    {
      label: 'Top product',
      value: products ? (products.result.rows[0]?.productName ?? 'No products yet') : 'Unavailable',
      icon: BarChart3,
      tone: 'orange',
    },
  ];
  return (
    <section className="analytics-overview" aria-label="Business analytics overview">
      <div className="overview-heading">
        <div>
          <span className="section-kicker">PERFORMANCE</span>
          <h2>Business overview</h2>
        </div>
        <span>Commerce dataset: {datasetName}</span>
      </div>
      <p className="overview-note">
        These metrics use the commerce dataset only; general-purpose datasets are not included.
      </p>
      <div className="overview-cards">
        {cards.map(({ label, value, icon: Icon, tone }) => (
          <article className="overview-card" key={label}>
            <span className={`overview-icon ${tone}`}>
              <Icon size={20} aria-hidden="true" />
            </span>
            <div>
              <span>{label}</span>
              <strong>{value}</strong>
              <small>{label === 'Top product' ? 'By revenue' : 'All time'}</small>
            </div>
            <ArrowUpRight className="card-arrow" size={16} aria-hidden="true" />
          </article>
        ))}
      </div>
      <div className="overview-grid">
        <article className="overview-panel">
          <div className="overview-panel-heading">
            <div>
              <h3>Revenue over time</h3>
              <p>Monthly revenue from your imported data</p>
            </div>
            <span className="overview-pill">Monthly</span>
          </div>
          {trend ? (
            rows.length ? (
              <>
                <div
                  className="trend-chart"
                  role="img"
                  aria-label="Monthly revenue; exact amounts are listed below"
                >
                  {rows.map((row) => (
                    <div className="trend-column" key={row.period}>
                      <div className="trend-bar-wrap">
                        <div
                          className="trend-bar"
                          style={{ height: `${Math.max(2, (Number(row.revenue) / max) * 100)}%` }}
                        />
                      </div>
                      <span>{row.period.slice(0, 7)}</span>
                    </div>
                  ))}
                </div>
                <details className="trend-details">
                  <summary>View monthly amounts</summary>
                  <ul>
                    {rows.map((row) => (
                      <li key={row.period}>
                        {row.period.slice(0, 7)}: {trend.currency} {displayDecimal(row.revenue)}
                      </li>
                    ))}
                  </ul>
                </details>
                {trend.result.truncated && (
                  <p className="overview-note">
                    The source result is truncated; only returned periods are shown.
                  </p>
                )}
              </>
            ) : (
              <p className="overview-note">No revenue periods are available yet.</p>
            )
          ) : (
            <p className="overview-note">Revenue trends are unavailable.</p>
          )}
        </article>
        <article className="overview-panel">
          <div className="overview-panel-heading">
            <div>
              <h3>Revenue by region</h3>
              <p>Breakdown across your sales regions</p>
            </div>
            <BarChart3 size={21} aria-hidden="true" />
          </div>
          {regions ? (
            regions.result.rows.length ? (
              <div className="region-list">
                {regions.result.rows.slice(0, 5).map((row, index) => (
                  <div className="region-row" key={`${row.region}-${index}`}>
                    <span className="region-dot" />
                    <span>{row.region ?? 'Unknown'}</span>
                    <strong>
                      {regions.currency} {displayDecimal(row.revenue)}
                    </strong>
                  </div>
                ))}
                {regions.result.rows.length > 5 && (
                  <p className="overview-note">
                    Showing 5 of {regions.result.rows.length} returned regions.
                  </p>
                )}
                {regions.result.truncated && (
                  <p className="overview-note">The source result is truncated.</p>
                )}
              </div>
            ) : (
              <p className="overview-note">No regions are available yet.</p>
            )
          ) : (
            <p className="overview-note">Regional analytics are unavailable.</p>
          )}
        </article>
      </div>
    </section>
  );
}
