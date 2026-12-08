import { GenericExecutionDetail } from '@/components/executions/generic-detail';
export default async function GenericExecutionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <GenericExecutionDetail id={(await params).id} />;
}
