import { describe, expect, it, vi } from 'vitest';
import { interpretGenericQuestion } from '@/lib/intent-planning/generic-interpret';
import { openAIProvider } from '@/lib/intent-planning/provider';

vi.mock('server-only', () => ({}));
const columns = [
  { name: 'Region', type: 'text' },
  { name: 'Sales', type: 'decimal' },
];
const metric = {
  operation: 'metric',
  metric: 'sum',
  columnIndex: 1,
  groupIndex: null,
  valueIndex: null,
};
const grouped = {
  operation: 'group_sum',
  metric: null,
  columnIndex: null,
  groupIndex: 0,
  valueIndex: 1,
};
const day = '2026-11-30';
function mockProvider(answer: unknown) {
  return { proposeGeneric: vi.fn().mockResolvedValue(answer) };
}

describe('generic question interpretation', () => {
  it('validates a multi-objective plan and passes only schema metadata', async () => {
    const provider = mockProvider({
      status: 'ready',
      clarification: null,
      actions: [metric, grouped],
    });
    const result = await interpretGenericQuestion(
      'Total sales and sales by region',
      day,
      columns,
      provider,
    );
    expect(result).toMatchObject({
      status: 'ready',
      actions: [
        { operation: 'metric', metric: 'sum', columnIndex: 1 },
        { operation: 'group_sum', groupIndex: 0, valueIndex: 1 },
      ],
    });
    expect(provider.proposeGeneric).toHaveBeenCalledWith('Total sales and sales by region', day, [
      { name: 'Region', type: 'text', index: 0 },
      { name: 'Sales', type: 'decimal', index: 1 },
    ]);
  });
  it('returns a non-executable clarification', async () => {
    const result = await interpretGenericQuestion(
      'Why did sales fall?',
      day,
      columns,
      mockProvider({
        status: 'clarification',
        clarification: 'Which periods do you mean?',
        actions: [],
      }),
    );
    expect(result).toMatchObject({ status: 'clarification', actions: [] });
  });
  it('tells the provider which numeric columns cannot be calculated', async () => {
    const provider = mockProvider({
      status: 'clarification',
      clarification: 'Numeric statistics are unavailable.',
      actions: [],
    });
    await interpretGenericQuestion(
      'Total sales',
      day,
      [{ name: 'Sales', type: 'decimal', unavailable: true }],
      provider,
    );
    expect(provider.proposeGeneric).toHaveBeenCalledWith('Total sales', day, [
      { name: 'Sales', type: 'decimal', index: 0, unavailable: true },
    ]);
  });
  it('calls the provider for each new question and uses that response rather than the previous plan', async () => {
    const provider = {
      proposeGeneric: vi
        .fn()
        .mockResolvedValueOnce({ status: 'ready', clarification: null, actions: [metric] })
        .mockResolvedValueOnce({ status: 'ready', clarification: null, actions: [grouped] }),
    };
    const first = await interpretGenericQuestion('Total sales', day, columns, provider);
    const second = await interpretGenericQuestion('Total sales by region', day, columns, provider);
    expect(provider.proposeGeneric).toHaveBeenCalledTimes(2);
    expect(first.actions).toEqual([{ operation: 'metric', metric: 'sum', columnIndex: 1 }]);
    expect(second.actions).toEqual([{ operation: 'group_sum', groupIndex: 0, valueIndex: 1 }]);
    expect(provider.proposeGeneric.mock.calls[1]).toHaveLength(3);
  });
  it('accepts a grouped-total plan for a sum by category', async () => {
    const result = await interpretGenericQuestion(
      'What are total sales by region?',
      day,
      columns,
      mockProvider({ status: 'ready', clarification: null, actions: [grouped] }),
    );
    expect(result.actions).toEqual([{ operation: 'group_sum', groupIndex: 0, valueIndex: 1 }]);
  });
  it.each([
    { status: 'ready', clarification: null, actions: [{ ...metric, columnIndex: 10 }] },
    { status: 'ready', clarification: null, actions: [{ ...metric, sql: 'select 1' }] },
    { status: 'clarification', clarification: 'Clarify?', actions: [metric] },
    { status: 'ready', clarification: null, actions: [{ ...grouped, valueIndex: 0 }] },
    { status: 'ready', clarification: null, actions: [{ ...metric, groupIndex: 0 }] },
  ])('rejects malformed or incompatible model output', async (answer) => {
    await expect(
      interpretGenericQuestion('Analyse sales', day, columns, mockProvider(answer)),
    ).rejects.toThrow('could not be validated');
  });
  it('records the rejection stage without logging question or provider output', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(
      interpretGenericQuestion(
        'private question',
        day,
        columns,
        mockProvider({
          status: 'ready',
          clarification: null,
          actions: [{ ...metric, columnIndex: 99 }],
        }),
      ),
    ).rejects.toThrow('could not be validated');
    expect(warning).toHaveBeenCalledWith('Generic interpretation rejected', {
      stage: 'dataset_validation',
    });
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private question');
    warning.mockRestore();
  });
  it('uses the existing Responses transport once, without sending data rows', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'completed',
          output: [
            {
              type: 'message',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    status: 'ready',
                    clarification: null,
                    actions: [metric],
                  }),
                },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const provider = openAIProvider(
      { key: 'synthetic', model: 'synthetic' },
      fetcher as unknown as typeof fetch,
    );
    await interpretGenericQuestion('Total sales', day, columns, provider);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(body.max_output_tokens).toBe(1200);
    expect(body.store).toBe(false);
    expect(body.text.format.name).toBe('generic_intent_plan');
    expect(JSON.parse(body.input[1].content)).toEqual({
      question: 'Total sales',
      businessDate: day,
      columns: [
        { name: 'Region', type: 'text', index: 0 },
        { name: 'Sales', type: 'decimal', index: 1 },
      ],
    });
    expect(body.input[1].content).not.toContain('rows');
  });
});
