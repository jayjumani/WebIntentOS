'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

type Item = {
  workflowId: string;
  status: string;
  createdAt: string;
  requestText: string | null;
  actionLabel: string | null;
};
type History = { items: Item[]; nextCursor: string | null };

export function ExecutionList({ compact = false }: { compact?: boolean }) {
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState('');
  const generation = useRef(0);
  const load = useCallback(
    async (cursor?: string) => {
      const currentGeneration = generation.current;
      try {
        const query = new URLSearchParams({ limit: compact ? '5' : '20' });
        if (scope) query.set('scope', scope);
        if (cursor) query.set('cursor', cursor);
        const response = await fetch(`/api/executions?${query}`);
        if (currentGeneration !== generation.current) return;
        if (!response.ok) {
          setError(
            response.status === 401
              ? 'Sign in to view activity.'
              : response.status === 403
                ? 'You do not have access to this history.'
                : 'Activity is currently unavailable.',
          );
          return;
        }
        const data = (await response.json()) as History;
        if (currentGeneration !== generation.current) return;
        setHistory((current) =>
          cursor && current
            ? { items: [...current.items, ...data.items], nextCursor: data.nextCursor }
            : data,
        );
      } catch {
        if (currentGeneration === generation.current)
          setError('Activity is currently unavailable.');
      } finally {
        if (currentGeneration === generation.current) setLoading(false);
      }
    },
    [compact, scope],
  );
  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [load]);

  return (
    <>
      {!compact && (
        <label className="history-scope">
          History scope
          <select
            value={scope}
            onChange={(event) => {
              generation.current += 1;
              setHistory(null);
              setError('');
              setLoading(true);
              setScope(event.target.value);
            }}
          >
            <option value="">Default permitted history</option>
            <option value="mine">My requests</option>
            <option value="shared">Shared with workspace</option>
            <option value="workspace">All workspace activity</option>
          </select>
        </label>
      )}
      {loading && !history ? (
        <p className="activity-message" role="status">
          Loading activity…
        </p>
      ) : error && !history ? (
        <div className="activity-empty">
          <p>{error}</p>
          {error.startsWith('Sign in') && (
            <Link className="auth-back" href="/sign-in">
              Sign in
            </Link>
          )}
        </div>
      ) : !history?.items.length ? (
        <div className="activity-empty">
          <h3>No activity yet</h3>
          <p>Your executed requests and their results will appear here.</p>
        </div>
      ) : (
        <div className="execution-list">
          {history.items.map((item) => (
            <Link
              className="execution-row"
              href={`${item.actionLabel === 'Dataset analytics' ? '/generic-executions' : '/executions'}/${item.workflowId}`}
              key={item.workflowId}
            >
              <span>
                <strong>{item.requestText ?? item.actionLabel ?? 'Request'}</strong>
                <small>{new Date(item.createdAt).toLocaleString()}</small>
              </span>
              <span className={`execution-status status-${item.status}`}>
                {item.status.replaceAll('_', ' ')}
              </span>
            </Link>
          ))}
          {error && (
            <p className="activity-message" role="alert">
              {error}
            </p>
          )}
          {!compact && history.nextCursor && (
            <button
              className="outline-button"
              disabled={loading}
              onClick={() => {
                setLoading(true);
                setError('');
                void load(history.nextCursor ?? undefined);
              }}
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </div>
      )}
    </>
  );
}
