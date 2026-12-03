'use client';

import { Search } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

const examples = [
  'Find orders with pending payments.',
  'Show my recent orders.',
  'Which products need attention?',
];

export function IntentInput() {
  const [intent, setIntent] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const router = useRouter();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!intent.trim()) {
      setMessage('Enter an objective to continue.');
      return;
    }
    setPending(true);
    setMessage('Preparing your request…');
    try {
      const response = await fetch('/api/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ text: intent }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        const data = body as { error?: { message?: string } };
        setMessage(
          data.error?.message ??
            'Unable to complete the request. Check execution history before retrying.',
        );
        return;
      }
      const data = body as { workflowId?: string; status?: string; question?: string | null };
      if (data.status === 'needs_clarification') {
        setMessage(data.question ?? 'Please clarify your request.');
      } else if (data.workflowId) {
        router.push(`/executions/${encodeURIComponent(data.workflowId)}`);
      } else {
        setMessage('Unable to verify the response. Check execution history before retrying.');
      }
    } catch {
      setMessage('The connection was interrupted. Check execution history before retrying.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="intent-body">
      <form onSubmit={submit} className="intent-form">
        <label className="sr-only" htmlFor="objective">
          Your business objective
        </label>
        <Search size={19} className="search-icon" aria-hidden="true" />
        <input
          id="objective"
          value={intent}
          onChange={(event) => {
            setIntent(event.target.value);
            setMessage('');
          }}
          placeholder="Ask WebIntentOS about your orders, payments, inventory…"
          maxLength={500}
        />
        <button type="submit" className="intent-submit" disabled={pending}>
          {pending ? 'Preparing…' : 'Get started'}
        </button>
      </form>
      <div className="intent-bottom">
        <span className="try-label">Try asking</span>
        <div className="suggestions">
          {examples.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setIntent(example);
                setMessage('');
              }}
            >
              {example}
            </button>
          ))}
        </div>
      </div>
      <p className="intent-feedback" role="status" aria-live="polite">
        {message}
      </p>
    </div>
  );
}
