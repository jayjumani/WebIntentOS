import { afterEach, describe, expect, it, vi } from 'vitest';
import { interpretQuestion } from '@/lib/intent-planning/interpret';
import { validatePlan } from '@/lib/intent-planning/contracts';
import {
  configuredProvider,
  openAIProvider,
  type IntentProvider,
} from '@/lib/intent-planning/provider';

vi.mock('server-only', () => ({}));

const date = '2026-11-30';
function obj(operation: string, options: Record<string, unknown> = {}) {
  return {
    operation,
    grouping: null,
    startDate: null,
    endDate: null,
    lastMonths: null,
    ...options,
  };
}
function ready(...objectives: unknown[]) {
  return { status: 'ready', clarification: null, objectives };
}
const fake = (value: unknown): IntentProvider => ({ propose: async () => value });

describe('validated intent plans from deterministic provider responses', () => {
  it.each([
    ['What is my total revenue?', obj('revenue_summary'), 'revenue_summary'],
    ['Which region generates the highest revenue?', obj('revenue_by_region'), 'revenue_by_region'],
    ['Show me my top five products.', obj('top_products'), 'top_products'],
    ['Show daily revenue.', obj('revenue_trends', { grouping: 'day' }), 'revenue_trends'],
    ['Show weekly revenue.', obj('revenue_trends', { grouping: 'week' }), 'revenue_trends'],
    ['Show monthly revenue.', obj('revenue_trends', { grouping: 'month' }), 'revenue_trends'],
  ])('validates %s', async (question, proposal, expected) => {
    const plan = await interpretQuestion(question as string, date, fake(ready(proposal)));
    expect(plan.status).toBe('ready');
    if (plan.status === 'ready') expect(plan.objectives[0].action.operation).toBe(expected);
  });
  it('resolves a six-calendar-month range including the business date', async () => {
    const result = await interpretQuestion(
      'Monthly revenue for the last six months',
      date,
      fake(ready(obj('revenue_trends', { grouping: 'month', lastMonths: 6 }))),
    );
    expect(result).toMatchObject({
      status: 'ready',
      question: 'Monthly revenue for the last six months',
      objectives: [
        {
          action: {
            operation: 'revenue_trends',
            grouping: 'month',
            startDate: '2026-06-01',
            endDate: date,
          },
        },
      ],
    });
  });
  it('preserves all four objectives and the date on the trend', async () => {
    const result = await interpretQuestion(
      'Revenue, best region, top products and last three months of revenue',
      date,
      fake(
        ready(
          obj('revenue_summary'),
          obj('revenue_by_region'),
          obj('top_products'),
          obj('revenue_trends', { grouping: 'month', lastMonths: 3 }),
        ),
      ),
    );
    if (result.status !== 'ready') throw new Error('Expected plan');
    expect(result.objectives.map(({ action }) => action.operation)).toEqual([
      'revenue_summary',
      'revenue_by_region',
      'top_products',
      'revenue_trends',
    ]);
    expect(result.objectives[3].action).toMatchObject({
      grouping: 'month',
      startDate: '2026-09-01',
      endDate: date,
    });
  });
  it.each(['How much tax did I pay?', 'Show my best products'])(
    'returns a non-executable clarification for %s',
    async (question) => {
      const result = await interpretQuestion(
        question,
        date,
        fake({
          status: 'clarification',
          clarification: 'Please clarify your request.',
          objectives: [],
        }),
      );
      expect(result).toMatchObject({
        status: 'clarification',
        validation: 'not_executable',
        objectives: [],
      });
    },
  );
  it.each([
    ready(obj('execute_sql')),
    ready(obj('revenue_summary', { sql: 'select * from users' })),
    ready(obj('top_products', { limit: 10 })),
    ready(obj('revenue_summary', { startDate: '2026-02-30' })),
    ready(obj('revenue_summary', { startDate: '' })),
    ready(obj('revenue_summary', { startDate: '2026-12-01', endDate: '2026-11-01' })),
    ready(obj('revenue_summary', { grouping: 'day' })),
    ready(obj('revenue_trends', { grouping: 'year' })),
    ready(obj('revenue_trends')),
    ready(obj('revenue_summary'), obj('revenue_summary')),
    ready(obj('revenue_summary', { lastMonths: 3, startDate: '2026-01-01' })),
    { status: 'ready', clarification: null, objectives: [] },
    { status: 'clarification', clarification: 'No', objectives: [obj('revenue_summary')] },
    {
      status: 'ready',
      clarification: null,
      objectives: [obj('revenue_summary')],
      workspaceId: 'evil',
    },
    'not json',
  ])('rejects malformed, unsafe or conflicting plans', async (proposal) => {
    await expect(interpretQuestion('Question', date, fake(proposal))).rejects.toMatchObject({
      status: 502,
      code: 'INVALID_PROVIDER_RESPONSE',
    });
  });
  it('passes validated actions to the existing analytics contract', () => {
    const plan = validatePlan('Revenue', date, ready(obj('revenue_summary')));
    if (plan.status !== 'ready') throw new Error('Expected ready');
    expect(plan.objectives[0].action).toEqual({ operation: 'revenue_summary' });
  });
});

describe('OpenAI provider transport using fake fetch', () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    ['', 'test-model'],
    ['   ', 'test-model'],
    ['test-key', '  '],
  ])('fails safely when a provider setting is missing or blank', (key, model) => {
    vi.stubEnv('OPENAI_API_KEY', key);
    vi.stubEnv('OPENAI_MODEL', model);
    expect(() => configuredProvider()).toThrow('AI interpretation is not configured.');
  });
  const payload = {
    status: 'completed',
    output: [
      {
        type: 'message',
        content: [{ type: 'output_text', text: JSON.stringify(ready(obj('revenue_summary'))) }],
      },
    ],
  };
  it('extracts structured JSON from a completed response', async () => {
    const provider = openAIProvider(
      { key: 'synthetic-key', model: 'synthetic-model' },
      async (_url, init) => {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          store: false,
          model: 'synthetic-model',
          text: { format: { type: 'json_schema', strict: true } },
        });
        return Response.json(payload);
      },
    );
    expect(await provider.propose('Revenue?', date)).toEqual(ready(obj('revenue_summary')));
  });
  it('handles provider rate limits, failures and timeouts without returning internals', async () => {
    for (const [status, code] of [
      [429, 'PROVIDER_RATE_LIMITED'],
      [500, 'PROVIDER_UNAVAILABLE'],
    ] as const) {
      const provider = openAIProvider(
        { key: 'synthetic-key', model: 'test' },
        async () => new Response('secret details', { status }),
      );
      await expect(provider.propose('Revenue?', date)).rejects.toMatchObject({ code });
    }
    const provider = openAIProvider({ key: 'synthetic-key', model: 'test' }, async () => {
      throw new DOMException('timeout', 'TimeoutError');
    });
    await expect(provider.propose('Revenue?', date)).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
  });
  it('logs only a safe network category or HTTP status for provider failures', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const network = openAIProvider({ key: 'synthetic-secret', model: 'test' }, async () => {
        throw new Error('synthetic-secret', {
          cause: { code: 'ENOTFOUND', detail: 'synthetic-secret' },
        });
      });
      await expect(network.propose('private question', date)).rejects.toMatchObject({
        code: 'PROVIDER_UNAVAILABLE',
      });
      expect(warn).toHaveBeenCalledWith('AI provider request failed', { category: 'dns' });
      const http = openAIProvider(
        { key: 'synthetic-secret', model: 'test' },
        async () => new Response('synthetic-secret', { status: 401 }),
      );
      await expect(http.propose('private question', date)).rejects.toMatchObject({
        code: 'PROVIDER_UNAVAILABLE',
      });
      expect(warn).toHaveBeenCalledWith('AI provider returned an error', { status: 401 });
      expect(JSON.stringify(warn.mock.calls)).not.toContain('synthetic-secret');
      expect(JSON.stringify(warn.mock.calls)).not.toContain('private question');
    } finally {
      warn.mockRestore();
    }
  });
  it.each([
    { status: 'incomplete', output: [] },
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] },
    {
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'no JSON' }] }],
    },
    { status: 'completed', output: [] },
  ])('rejects incomplete, refused or malformed provider output', async (body) => {
    const provider = openAIProvider({ key: 'synthetic-key', model: 'test' }, async () =>
      Response.json(body),
    );
    await expect(provider.propose('Revenue?', date)).rejects.toMatchObject({
      code: 'INVALID_PROVIDER_RESPONSE',
    });
  });
});
