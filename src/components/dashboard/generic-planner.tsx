'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { genericDetailSchema, type GenericDetail } from '@/lib/generic-workflows/contracts';
import { genericAnswer } from '@/lib/analytics/generic-answer';
import { barPositions } from '@/lib/analytics/generic-charts';
import {
  genericWorkflowDetailV2Schema,
  type GenericWorkflowDetailV2,
} from '@/lib/generic-workflows/workflow-detail-v2';
import { GenericV2Results } from '@/components/executions/generic-v2-results';
import {
  checkGenericProposal,
  genericQuestionRequest,
  type GenericProposal,
} from '@/lib/intent-planning/generic-proposal';

export function GenericResults({ detail }: { detail: GenericDetail }) {
  return (
    <section aria-label="Analysis results">
      <h2>Analysis results</h2>
      <p>
        {detail.datasetName ?? 'Details restricted'} · {detail.status}
      </p>
      {detail.requestText && <p>{detail.requestText}</p>}
      {detail.status === 'succeeded' && detail.results && (
        <div>
          <h3>Answer from your data</h3>
          {genericAnswer(detail).map((sentence, index) => (
            <p key={index}>{sentence}</p>
          ))}
          <p>Duplicate rows are included; no filters or date restrictions were applied.</p>
        </div>
      )}
      {detail.plan && (
        <>
          <h3>Approved plan</h3>
          <ol>
            {detail.plan.map((action, index) => (
              <li key={index}>
                {action.operation === 'metric'
                  ? `${action.metric.replaceAll('_', ' ')}${action.columnIndex === null ? '' : ` · column ${action.columnIndex + 1}`}`
                  : `Sum column ${action.valueIndex + 1} by column ${action.groupIndex + 1}`}
              </li>
            ))}
          </ol>
        </>
      )}
      {detail.status === 'failed' && (
        <p role="alert">The analysis failed. No partial results were saved.</p>
      )}
      {detail.results?.map((result, index) =>
        result.operation === 'metric' ? (
          <article className="overview-panel" key={index}>
            <h3>
              {result.metric.replaceAll('_', ' ')}
              {result.columnName ? ` · ${result.columnName}` : ''}
            </h3>
            <strong>{result.value}</strong>
            <p>{result.missing} missing values</p>
          </article>
        ) : (
          <GroupedResult result={result} key={index} />
        ),
      )}
    </section>
  );
}

function GroupedResult({
  result,
}: {
  result: Extract<NonNullable<GenericDetail['results']>[number], { operation: 'group_sum' }>;
}) {
  const displayedGroups = result.groups.slice(0, 12);
  const bars = barPositions(displayedGroups.map((group) => group.total));
  return (
    <article className="overview-panel">
      <h3>
        {result.valueName} totals by {result.groupName}
      </h3>
      {displayedGroups.length > 0 && bars ? (
        <svg
          role="img"
          aria-label={`Bar chart of ${result.valueName} totals by ${result.groupName}`}
          viewBox={`0 0 500 ${Math.max(35, displayedGroups.length * 28)}`}
          style={{ width: '100%', maxHeight: 400 }}
        >
          {displayedGroups.map((group, index) => (
            <g key={index}>
              <text x="0" y={index * 28 + 18} fontSize="12">
                {group.value.length > 24
                  ? `${group.value.slice(0, 24)}…`
                  : group.value || '(empty)'}
              </text>
              <rect
                x={bars[index] < 0 ? 300 + bars[index] * 180 : 300}
                y={index * 28 + 5}
                width={Math.abs(bars[index]) * 180}
                height="16"
                fill="#2563eb"
              />
            </g>
          ))}
        </svg>
      ) : displayedGroups.length > 0 ? (
        <p>Chart scale is unavailable for large values; exact totals are shown below.</p>
      ) : (
        <p>No rows have both selected values.</p>
      )}
      <table>
        <thead>
          <tr>
            <th>{result.groupName}</th>
            <th>Total</th>
            <th>Rows</th>
          </tr>
        </thead>
        <tbody>
          {result.groups.map((group, index) => {
            return (
              <tr key={index}>
                <td>{group.value || '(empty)'}</td>
                <td>{group.total}</td>
                <td>{group.count}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        {result.excludedRows} rows excluded.
        {result.groups.length > 12 && ' The chart shows the first 12 groups.'}
        {result.truncated ? ' Results are limited to the leading groups.' : ''}
      </p>
    </article>
  );
}

function savedOutcome() {
  try {
    return sessionStorage.getItem('generic-outcome-unknown') === 'true';
  } catch {
    return false;
  }
}
function subscribeOutcome(callback: () => void) {
  window.addEventListener('generic-outcome-change', callback);
  return () => window.removeEventListener('generic-outcome-change', callback);
}
function rememberOutcome(value: boolean) {
  try {
    if (value) sessionStorage.setItem('generic-outcome-unknown', 'true');
    else sessionStorage.removeItem('generic-outcome-unknown');
    window.dispatchEvent(new Event('generic-outcome-change'));
  } catch {
    /* Browser storage is optional. */
  }
}

export function GenericPlanner({
  datasetId,
  datasetName,
  columns,
}: {
  datasetId: string;
  datasetName: string;
  columns: { name: string; type: string; unavailable?: boolean }[];
}) {
  const [question, setQuestion] = useState('');
  const [proposal, setProposal] = useState<GenericProposal | null>(null);
  const [detail, setDetail] = useState<GenericDetail | GenericWorkflowDetailV2 | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [includePrevious, setIncludePrevious] = useState(false);
  const storedOutcome = useSyncExternalStore(subscribeOutcome, savedOutcome, () => false);
  const abort = useRef<AbortController | null>(null);
  const numeric = columns.find(
    (column) => ['integer', 'decimal'].includes(column.type) && !column.unavailable,
  );
  const category = columns.find((column) => ['text', 'boolean'].includes(column.type));
  const examples = [
    'How many rows are in this dataset?',
    ...(numeric ? [`What is the total of ${numeric.name}?`] : []),
    ...(numeric && category ? [`What is the total of ${numeric.name} by ${category.name}?`] : []),
  ].filter((example) => example.length <= 500);
  useEffect(() => () => abort.current?.abort(), []);
  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    setProposal(null);
    setShowDetail(false);
    const controller = new AbortController();
    abort.current = controller;
    try {
      let previousWorkflowId =
        includePrevious && detail?.status === 'succeeded' ? detail.workflowId : undefined;
      if (includePrevious && !previousWorkflowId) {
        try {
          const saved = JSON.parse(sessionStorage.getItem('generic-followup') ?? 'null');
          if (saved?.datasetId === datasetId && typeof saved.workflowId === 'string')
            previousWorkflowId = saved.workflowId;
        } catch {
          /* History context is optional and checked again by the server. */
        }
      }
      const response = await fetch('/api/generic-interpret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          genericQuestionRequest(question, datasetId, includePrevious, previousWorkflowId),
        ),
        signal: controller.signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? 'Unable to prepare the plan.');
      const parsed = checkGenericProposal(body, datasetId, question);
      if (!controller.signal.aborted) setProposal(parsed);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : 'Unable to prepare the plan.');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  async function execute() {
    if (!proposal?.approvalToken || pending) return;
    const previouslyUncertain = uncertain || storedOutcome;
    setPending(true);
    setError('');
    setUncertain(true);
    rememberOutcome(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const v2 = proposal.planVersion === 2;
      const response = await fetch(v2 ? '/api/generic-executions/v2' : '/api/generic-executions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          approvalToken: proposal.approvalToken,
          approved: true,
          ...(v2 ? { datasetId } : {}),
        }),
        signal: controller.signal,
      });
      const body = await response.json();
      if (!response.ok) {
        if (
          !previouslyUncertain &&
          ((response.status === 400 && body.error?.code === 'INVALID_APPROVAL') ||
            (response.status === 422 &&
              ['RESULT_TOO_LARGE', 'ANALYSIS_FAILED'].includes(body.error?.code)))
        ) {
          setProposal(null);
          setUncertain(false);
          rememberOutcome(false);
        }
        throw new Error(body.error?.message ?? 'Check history or retry this same approval.');
      }
      const result = v2
        ? genericWorkflowDetailV2Schema.parse(body)
        : genericDetailSchema.parse(body);
      if (result.datasetId !== datasetId || result.requestText !== proposal.question)
        throw new Error('The result does not match the approved question and dataset.');
      if (!controller.signal.aborted) {
        setDetail(result);
        setShowDetail(true);
        try {
          sessionStorage.removeItem('generic-followup');
        } catch {
          /* Optional context. */
        }
        setProposal(null);
        setIncludePrevious(false);
        setUncertain(false);
        rememberOutcome(false);
      }
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof Error
            ? e.message
            : 'Connection interrupted. Check history or retry this same approval.',
        );
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <section className="intent-card commerce-hero" aria-label="Ask about the selected dataset">
      <div className="intent-heading">
        <div>
          <span className="hero-eyebrow">YOUR DATASET, IN FOCUS</span>
          <h2>What would you like to know about this dataset?</h2>
          <p>Selected dataset: {datasetName}</p>
          <p>Ask a question about your dataset. Review the plan before it runs.</p>
        </div>
      </div>
      <div className="intent-body">
        {(uncertain || storedOutcome) && !pending && (
          <p role="alert">
            The execution outcome may be unknown. <Link href="/executions">Check history</Link>
            {proposal ? ' or retry the same approval' : ''}; do not create a replacement until its
            outcome is known.{' '}
            <button
              type="button"
              onClick={() => {
                setProposal(null);
                setUncertain(false);
                rememberOutcome(false);
              }}
            >
              Dismiss warning
            </button>
          </p>
        )}
        <form className="intent-form" onSubmit={prepare}>
          <label className="sr-only" htmlFor="generic-question">
            Dataset question
          </label>
          <input
            id="generic-question"
            value={question}
            required
            maxLength={500}
            disabled={pending || uncertain || storedOutcome}
            placeholder="What is the total by category?"
            onChange={(e) => {
              setQuestion(e.target.value);
              setProposal(null);
              setIncludePrevious(false);
              setShowDetail(false);
              setError('');
            }}
          />
          <button
            className="intent-submit"
            type="submit"
            disabled={pending || uncertain || storedOutcome}
          >
            {pending ? 'Working…' : 'Review plan'}
          </button>
        </form>
        <label>
          <input
            type="checkbox"
            checked={includePrevious}
            disabled={pending || uncertain || storedOutcome}
            onChange={(event) => {
              setIncludePrevious(event.target.checked);
              setProposal(null);
            }}
          />
          Use my previous analysis as context for this question
        </label>
        <div className="commerce-suggestions" aria-label="Example dataset questions">
          {examples.map((example) => (
            <button
              key={example}
              type="button"
              disabled={pending || uncertain || storedOutcome}
              onClick={() => {
                setQuestion(example);
                setProposal(null);
                setIncludePrevious(false);
                setShowDetail(false);
                setError('');
              }}
            >
              {example} <span aria-hidden="true">→</span>
            </button>
          ))}
        </div>
        <p className="hero-privacy">
          Questions and column names are sent to the configured AI provider; dataset rows are not.
          Do not include sensitive information.
        </p>
        {error && <p role="alert">{error}</p>}
        {proposal?.status === 'clarification' && <p role="status">{proposal.clarification}</p>}
        {proposal?.status === 'ready' && (
          <div>
            <h3>Proposed analysis for {proposal.datasetName}</h3>
            <p>This plan has not run.</p>
            <ol>
              {proposal.actions.map((action, index) => (
                <li key={index}>
                  {action.operation === 'metric'
                    ? `${action.metric.replaceAll('_', ' ')}${action.columnIndex === null ? '' : ` · ${columns[action.columnIndex]?.name ?? 'unknown column'}`}`
                    : `Sum ${columns[action.valueIndex]?.name ?? 'unknown column'} by ${columns[action.groupIndex]?.name ?? 'unknown column'} (up to 100 groups, sorted by total)`}
                </li>
              ))}
            </ol>
            {proposal.plan && (
              <>
                <p>
                  Review every calculation, filter, grouping and sort before approving. Column
                  indexes start at zero:
                </p>
                <ul>
                  {columns.map((column, index) => (
                    <li key={index}>
                      {index}: {column.name}
                    </li>
                  ))}
                </ul>
                <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {JSON.stringify(proposal.plan, null, 2)}
                </pre>
              </>
            )}
            <button
              className="intent-submit"
              type="button"
              disabled={pending || !proposal.approvalToken}
              onClick={() => void execute()}
            >
              {pending
                ? 'Executing…'
                : uncertain
                  ? 'Retry same approval'
                  : 'Approve and run analysis'}
            </button>
            <button type="button" disabled={pending || uncertain} onClick={() => setProposal(null)}>
              Reject plan
            </button>
          </div>
        )}
        {detail && showDetail && (
          <>
            {detail.kind === 'generic_v2' ? (
              <GenericV2Results detail={detail} />
            ) : (
              <GenericResults detail={detail} />
            )}
            <p>
              <Link href={`/generic-executions/${detail.workflowId}`}>Open saved execution</Link>
            </p>
          </>
        )}
      </div>
    </section>
  );
}
