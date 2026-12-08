'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { genericDetailSchema, type GenericDetail } from '@/lib/generic-workflows/contracts';
import {
  genericWorkflowDetailV2Schema,
  type GenericWorkflowDetailV2,
} from '@/lib/generic-workflows/workflow-detail-v2';
import { GenericV2Results } from './generic-v2-results';
import { GenericResults } from '@/components/dashboard/generic-planner';
import { useRouter } from 'next/navigation';
import { setActiveDataset } from '@/lib/datasets/active';

export function GenericExecutionDetail({ id }: { id: string }) {
  const [detail, setDetail] = useState<GenericDetail | GenericWorkflowDetailV2 | null>(null);
  const [error, setError] = useState('');
  const router = useRouter();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/generic-executions/${encodeURIComponent(id)}`, {
          signal: controller.signal,
          cache: 'no-store',
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error?.message ?? 'Unable to load the execution.');
        const result =
          body?.kind === 'generic_v2'
            ? genericWorkflowDetailV2Schema.parse(body)
            : genericDetailSchema.parse(body);
        if (result.workflowId !== id) throw new Error('The execution could not be verified.');
        if (!controller.signal.aborted) setDetail(result);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : 'Unable to load the execution.');
      }
    }
    void load();
    return () => controller.abort();
  }, [id]);
  return (
    <main className="analytics-overview">
      <Link href="/executions">Back to history</Link>
      {error ? (
        <p role="alert">{error}</p>
      ) : detail ? (
        <>
          {detail.kind === 'generic_v2' ? (
            <GenericV2Results detail={detail} />
          ) : (
            <GenericResults detail={detail} />
          )}
          {detail.datasetId && detail.status === 'succeeded' && (
            <button
              type="button"
              onClick={() => {
                try {
                  sessionStorage.setItem(
                    'generic-followup',
                    JSON.stringify({ datasetId: detail.datasetId, workflowId: detail.workflowId }),
                  );
                } catch {
                  /* The dashboard still opens the dataset. */
                }
                setActiveDataset(detail.datasetId!);
                router.push('/');
              }}
            >
              Ask a follow-up about this dataset
            </button>
          )}
        </>
      ) : (
        <p role="status">Loading execution…</p>
      )}
    </main>
  );
}
