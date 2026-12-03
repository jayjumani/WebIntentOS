import Link from 'next/link';
import { ExecutionList } from '@/components/executions/execution-list';

export default function ExecutionHistoryPage() {
  return (
    <main className="results-page">
      <Link className="auth-back" href="/">
        Overview
      </Link>
      <div className="results-heading">
        <h1>Execution history</h1>
        <p>View requests and their current status.</p>
      </div>
      <ExecutionList />
    </main>
  );
}
