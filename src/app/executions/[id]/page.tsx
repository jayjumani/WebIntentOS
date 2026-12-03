import { ExecutionDetailView } from '@/components/executions/execution-detail';

export default async function ExecutionPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="results-page">
      <ExecutionDetailView id={(await params).id} />
    </main>
  );
}
