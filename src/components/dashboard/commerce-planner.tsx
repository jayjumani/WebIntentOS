'use client';

import { useState, useSyncExternalStore, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { InterpretationPlan } from '@/lib/intent-planning/contracts';

function savedOutcome() {
  try {
    return sessionStorage.getItem('commerce-outcome-unknown');
  } catch {
    return null;
  }
}
function subscribeOutcome(callback: () => void) {
  window.addEventListener('commerce-outcome-change', callback);
  return () => window.removeEventListener('commerce-outcome-change', callback);
}

export function CommercePlanner() {
  const [question, setQuestion] = useState('');
  const [plan, setPlan] = useState<
    (InterpretationPlan & { approvalToken?: string; recoveryId?: string }) | null
  >(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [outcomeUnknown, setOutcomeUnknown] = useState<string | null>(null);
  const storedOutcome = useSyncExternalStore(subscribeOutcome, savedOutcome, () => null);
  const router = useRouter();
  function rememberOutcome(id: string | null) {
    setOutcomeUnknown(id);
    try {
      if (id) sessionStorage.setItem('commerce-outcome-unknown', id);
      else sessionStorage.removeItem('commerce-outcome-unknown');
      window.dispatchEvent(new Event('commerce-outcome-change'));
    } catch {
      // Do not prevent execution when browser storage is unavailable.
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError('');
    setPlan(null);
    try {
      const response = await fetch('/api/interpret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      const body = await response.json();
      if (!response.ok) setError(body.error?.message ?? 'Unable to prepare a plan.');
      else setPlan(body as InterpretationPlan & { approvalToken?: string; recoveryId?: string });
    } catch {
      setError('Unable to prepare a plan. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }
  async function approve() {
    if (!plan?.approvalToken || pending) return;
    setPending(true);
    setError('');
    rememberOutcome(plan.recoveryId ?? 'unknown');
    try {
      const response = await fetch('/api/commerce-executions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approvalToken: plan.approvalToken, approved: true }),
      });
      const body = await response.json();
      if (!response.ok) setError(body.error?.message ?? 'Check execution history before retrying.');
      else if (body.workflowId) {
        rememberOutcome(null);
        router.push(`/executions/${encodeURIComponent(body.workflowId)}`);
      } else setError('Check execution history before retrying.');
    } catch {
      setError('The connection was interrupted. Check execution history or retry this approval.');
    } finally {
      setPending(false);
    }
  }
  async function reconcile() {
    const recoveryId = outcomeUnknown || storedOutcome;
    if (!recoveryId || recoveryId === 'unknown' || pending) return;
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/commerce-executions/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recoveryId }),
      });
      const body = await response.json();
      if (!response.ok) setError(body.error?.message ?? 'The outcome could not be checked.');
      else if (body.workflowId) {
        rememberOutcome(null);
        router.push(`/executions/${encodeURIComponent(body.workflowId)}`);
      } else setError('The outcome is still unknown. It may still be running; check again later.');
    } catch {
      setError('The outcome could not be checked. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="intent-card commerce-hero" aria-labelledby="commerce-planner-title">
      <div className="intent-heading">
        <div>
          <span className="hero-eyebrow">YOUR BUSINESS, IN FOCUS</span>
          <h2 id="commerce-planner-title">What would you like to know about your business?</h2>
          <p>
            Ask about revenue, regions, products or trends. Review your plan before anything runs.
          </p>
        </div>
      </div>
      <div className="intent-body">
        {(outcomeUnknown || storedOutcome) && !pending && (
          <p role="alert">
            An analysis outcome is unconfirmed.{' '}
            <Link href="/executions">Check execution history</Link>; an absent entry may still be
            running. Do not prepare a replacement until you have reconciled the outcome.{' '}
            {(outcomeUnknown || storedOutcome) !== 'unknown' && (
              <button type="button" onClick={() => void reconcile()}>
                Check this execution
              </button>
            )}{' '}
            <button type="button" onClick={() => rememberOutcome(null)}>
              Dismiss warning
            </button>
          </p>
        )}
        <form className="intent-form" onSubmit={submit}>
          <label className="sr-only" htmlFor="commerce-question">
            Commerce question
          </label>
          <input
            id="commerce-question"
            value={question}
            disabled={pending}
            required
            maxLength={500}
            placeholder="How has revenue changed over the last three months?"
            onChange={(event) => {
              setQuestion(event.target.value);
              setPlan(null);
              setError('');
            }}
          />
          <button className="intent-submit" disabled={pending} type="submit">
            {pending ? 'Preparing…' : 'Review plan'}
          </button>
        </form>
        <div className="commerce-suggestions" aria-label="Example commerce questions">
          {[
            'Show my total revenue and orders',
            'Compare revenue by region',
            'Show my top five products',
            'Show monthly revenue trends',
          ].map((example) => (
            <button
              key={example}
              type="button"
              disabled={pending}
              onClick={() => {
                setQuestion(example);
                setPlan(null);
                setError('');
              }}
            >
              {example} <span aria-hidden="true">→</span>
            </button>
          ))}
        </div>
        <p className="hero-privacy">
          Questions are sent to the configured AI provider. Do not include sensitive information.
        </p>
        {error && <p role="alert">{error}</p>}
        {plan?.status === 'clarification' && <p role="status">{plan.clarification}</p>}
        {plan?.status === 'ready' && (
          <div role="status">
            <h3>Proposed analysis</h3>
            <p>
              Business date: {plan.businessDate} · {plan.timezone}. Review this plan; it has not
              been executed.
            </p>
            <ol>
              {plan.objectives.map(({ label, action }) => (
                <li key={action.operation}>
                  {label}
                  {'grouping' in action ? ` · ${action.grouping}` : ''}
                  {action.startDate || action.endDate
                    ? ` · ${action.startDate ?? 'earliest'} to ${action.endDate ?? 'latest'}`
                    : ' · all dates'}
                </li>
              ))}
            </ol>
            {plan.approvalToken && (
              <button
                className="intent-submit"
                type="button"
                disabled={pending}
                onClick={() => void approve()}
              >
                {pending ? 'Executing…' : 'Approve and run analysis'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
