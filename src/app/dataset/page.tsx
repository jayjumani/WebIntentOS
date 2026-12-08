import Link from 'next/link';
import { DatasetWorkspace } from '@/components/dataset/dataset-workspace';

export default function DatasetPage() {
  return (
    <main className="results-page">
      <Link className="auth-back" href="/">
        Overview
      </Link>
      <div className="results-heading">
        <h1>Business data</h1>
        <p>Upload business datasets or import order items for commerce analytics.</p>
      </div>
      <DatasetWorkspace />
    </main>
  );
}
