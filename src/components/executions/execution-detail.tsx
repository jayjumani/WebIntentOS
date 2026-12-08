'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { ExecutionDetail } from '@/lib/workflows/contracts';
import type { CommerceDetail } from '@/lib/commerce-workflows/contracts';
import { CommerceExecutionDetail } from './commerce-detail';

type Result = NonNullable<ExecutionDetail['result']>;

function inclusiveEnd(endExclusive: string) {
  return new Date(new Date(`${endExclusive}T00:00:00Z`).getTime() - 86400000)
    .toISOString()
    .slice(0, 10);
}

export function ExecutionDetailView({ id }: { id: string }) {
  const [detail, setDetail] = useState<ExecutionDetail | null>(null);
  const [commerce, setCommerce] = useState<CommerceDetail | null>(null);
  const [pages, setPages] = useState<Result[]>([]);
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/executions/${encodeURIComponent(id)}`);
      const body = await response.json();
      if (!response.ok) {
        setDetail(null);
        setCommerce(null);
        setPages([]);
        setError(body.error?.message ?? 'Unable to load this execution.');
        return;
      }
      if (body.kind === 'commerce') {
        setCommerce(body as CommerceDetail);
        setDetail(null);
        return;
      }
      setCommerce(null);
      const value = body as ExecutionDetail;
      setDetail(value);
      setPages(value.result ? [value.result] : []);
      setPage(0);
    } catch {
      setDetail(null);
      setCommerce(null);
      setPages([]);
      setError('Unable to load this execution. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [id]);
  useEffect(() => {
    void Promise.resolve().then(() => refresh());
  }, [refresh]);

  async function nextPage() {
    const cursor = pages[page]?.nextCursor;
    if (!cursor) return;
    if (pages[page + 1]) {
      setPage(page + 1);
      setFilter('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const response = await fetch(
        `/api/executions/${encodeURIComponent(id)}/results?cursor=${encodeURIComponent(cursor)}`,
      );
      const body = await response.json();
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          setDetail(null);
          setPages([]);
        }
        setError(body.error?.message ?? 'Unable to load more results.');
        return;
      }
      setPages((current) => [...current, body as Result]);
      setPage((current) => current + 1);
      setFilter('');
    } catch {
      setError('Unable to load more results.');
    } finally {
      setLoading(false);
    }
  }

  if (commerce) return <CommerceExecutionDetail detail={commerce} />;

  const result = pages[page];
  const rows =
    result?.rows.filter((row) =>
      `${row.orderId} ${row.customer ?? ''} ${row.orderStatus} ${row.paymentStatus}`
        .toLowerCase()
        .includes(filter.toLowerCase()),
    ) ?? [];
  return (
    <>
      <Link className="auth-back" href="/executions">
        Execution history
      </Link>
      <div className="results-heading">
        <h1>Execution details</h1>
        {detail?.requestText && <p>{detail.requestText}</p>}
      </div>
      {loading && !detail && <p role="status">Loading execution…</p>}
      {error && (
        <p className="error-notice" role="alert">
          {error}{' '}
          <button
            className="text-button"
            onClick={() => {
              setLoading(true);
              setError('');
              void refresh();
            }}
          >
            Refresh status
          </button>
        </p>
      )}
      {detail && (
        <>
          <div className="execution-meta">
            <strong>Status: {detail.status.replaceAll('_', ' ')}</strong>
            <span>Started {new Date(detail.createdAt).toLocaleString()}</span>
          </div>
          {detail.question && <p className="info-notice">{detail.question}</p>}
          {['received', 'running', 'verifying'].includes(detail.status) && (
            <p className="info-notice">
              This request is being processed. Refresh to check its persisted status.
            </p>
          )}
          {detail.status === 'failed' && (
            <p className="error-notice">
              This request did not complete. You can start a new request from the overview.
            </p>
          )}
          {result && (
            <>
              <section className="summary-grid" aria-label="Results summary">
                <div>
                  <span>Matching orders</span>
                  <strong>{result.matchingOrders}</strong>
                </div>
                <div>
                  <span>Order date range</span>
                  <strong>
                    {detail.dateRange.start} to {inclusiveEnd(detail.dateRange.endExclusive)}
                  </strong>
                  <small>
                    {detail.clock.mode === 'demo' ? 'Demo business date' : 'Real business date'} ·
                    Asia/Kolkata
                  </small>
                </div>
              </section>
              <section className="results-panel">
                <div className="results-toolbar">
                  <div>
                    <h2>Orders with pending payments</h2>
                    <p>
                      Payment status is separate from order status. Results are refreshed from the
                      source.
                    </p>
                  </div>
                  <label>
                    <span className="sr-only">Filter this page</span>
                    <input
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                      placeholder="Filter this page"
                    />
                  </label>
                </div>
                <div className="results-table-scroll">
                  <table className="results-table">
                    <thead>
                      <tr>
                        <th>Order ID</th>
                        <th>Order date</th>
                        <th>Customer</th>
                        <th>Order status</th>
                        <th>Order amount</th>
                        <th>Payment status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.orderId}>
                          <td>{row.orderId}</td>
                          <td>{row.orderDate}</td>
                          <td>{row.customer ?? '—'}</td>
                          <td>{row.orderStatus}</td>
                          <td>
                            {row.currency} {row.total}
                          </td>
                          <td>Pending</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!rows.length && (
                  <p className="activity-message">
                    {filter
                      ? 'No orders on this page match the filter.'
                      : 'No orders match this date range.'}
                  </p>
                )}
                <div className="results-footer">
                  <span>
                    {result.dataCoverage?.orders
                      ? `Orders data coverage: ${result.dataCoverage.orders.start} to ${result.dataCoverage.orders.end}. `
                      : ''}
                    Customer names appear when imported and permitted.
                  </span>
                  <div>
                    <button
                      className="outline-button"
                      disabled={page === 0 || loading}
                      onClick={() => {
                        setPage(page - 1);
                        setFilter('');
                      }}
                    >
                      Previous
                    </button>
                    <span>Page {page + 1}</span>
                    <button
                      className="outline-button"
                      disabled={!result.nextCursor || loading}
                      onClick={() => void nextPage()}
                    >
                      Next
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}
        </>
      )}
    </>
  );
}
