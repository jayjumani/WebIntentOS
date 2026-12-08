import { describe, expect, it } from 'vitest';
import {
  checkGenericProposal,
  genericQuestionRequest,
} from '@/lib/intent-planning/generic-proposal';

const dataset = '50000000-0000-4000-8000-000000000011';
const other = '50000000-0000-4000-8000-000000000012';
const previous = '50000000-0000-4000-8000-000000000013';
const proposal = {
  status: 'ready',
  datasetId: dataset,
  datasetName: 'Sales',
  question: 'Total sales',
  actions: [{ operation: 'metric', metric: 'sum', columnIndex: 1 }],
  approvalToken: 'synthetic',
};

describe('generic analyst proposal freshness', () => {
  it('does not send previous context unless it was explicitly requested', () => {
    expect(genericQuestionRequest('New question', dataset, false, previous)).toEqual({
      question: 'New question',
      datasetId: dataset,
    });
    expect(genericQuestionRequest('Follow-up', dataset, true, previous)).toEqual({
      question: 'Follow-up',
      datasetId: dataset,
      previousWorkflowId: previous,
    });
    expect(() => genericQuestionRequest('Follow-up', dataset, true)).toThrow('previous analysis');
  });
  it('accepts a valid proposal only for the current question and selected dataset', () => {
    expect(checkGenericProposal(proposal, dataset, '  Total sales  ').actions).toEqual(
      proposal.actions,
    );
    expect(() => checkGenericProposal(proposal, other, 'Total sales')).toThrow(
      'current question and dataset',
    );
    expect(() => checkGenericProposal(proposal, dataset, 'How many customers?')).toThrow(
      'current question and dataset',
    );
  });
  it('rejects invented actions and inconsistent approval states', () => {
    for (const invalid of [
      { ...proposal, actions: [{ operation: 'sql', sql: 'select 1' }] },
      { ...proposal, actions: [] },
      { ...proposal, approvalToken: null },
      { ...proposal, status: 'clarification', clarification: 'Which field?' },
    ])
      expect(() => checkGenericProposal(invalid, dataset, 'Total sales')).toThrow(
        'could not be verified',
      );
  });
  it('accepts an explicit advanced plan without permitting mixed or stale plans', () => {
    const plan = {
      version: 2,
      steps: [
        {
          id: 'count',
          kind: 'aggregate',
          where: null,
          groupBy: [],
          metrics: [{ id: 'n', op: 'count_rows', where: null }],
        },
      ],
    };
    const advanced = { ...proposal, planVersion: 2, plan, actions: [] };
    expect(checkGenericProposal(advanced, dataset, 'Total sales').plan).toEqual(plan);
    expect(() =>
      checkGenericProposal({ ...advanced, actions: proposal.actions }, dataset, 'Total sales'),
    ).toThrow();
    expect(() => checkGenericProposal(advanced, other, 'Total sales')).toThrow(
      'current question and dataset',
    );
    expect(() =>
      checkGenericProposal(
        { ...advanced, plan: { ...plan, steps: [{ ...plan.steps[0], sql: 'select 1' }] } },
        dataset,
        'Total sales',
      ),
    ).toThrow();
  });
});
