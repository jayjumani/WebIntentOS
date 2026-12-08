import { describe, expect, it, vi } from 'vitest';
import { interpretGenericQuestionV2 } from '@/lib/intent-planning/generic-interpret-v2';
import { openAIProvider } from '@/lib/intent-planning/provider';

vi.mock('server-only', () => ({}));
const columns = [
  { name: 'Region', type: 'text' },
  { name: 'Sales', type: 'decimal' },
];
const plan = {
  version: 2,
  steps: [
    {
      id: 'groups',
      kind: 'aggregate',
      where: null,
      groupBy: [{ kind: 'column', column: 0, equality: 'source_text_exact' }],
      metrics: [{ id: 'sales', op: 'sum', expression: { kind: 'column', column: 1 }, where: null }],
    },
  ],
};

describe('advanced interpretation', () => {
  it('validates a provider plan against server metadata', async () => {
    const proposeGenericV2 = vi
      .fn()
      .mockResolvedValue({ status: 'ready', clarification: null, plan });
    const result = await interpretGenericQuestionV2('Sales by region', '2026-11-30', columns, {
      proposeGeneric: vi.fn(),
      proposeGenericV2,
    });
    expect(result).toMatchObject({ status: 'ready', plan });
    expect(proposeGenericV2).toHaveBeenCalledWith('Sales by region', '2026-11-30', [
      { name: 'Region', type: 'text', index: 0 },
      { name: 'Sales', type: 'decimal', index: 1 },
    ]);
  });
  it('rejects an invalid plan without executing it', async () => {
    const unsafe = structuredClone(plan);
    unsafe.steps[0].metrics[0].expression.column = 99;
    await expect(
      interpretGenericQuestionV2('Sales', '2026-11-30', columns, {
        proposeGeneric: vi.fn(),
        proposeGenericV2: vi
          .fn()
          .mockResolvedValue({ status: 'ready', clarification: null, plan: unsafe }),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_PROVIDER_RESPONSE' });
  });
  it('requires clarification for ungrounded or empty text filters', async () => {
    const filtered = (value: string) => ({
      ...plan,
      steps: [
        {
          ...plan.steps[0],
          where: {
            kind: 'compare',
            column: 0,
            op: 'contains',
            value: { type: 'text', value },
            textMode: 'case_sensitive_literal',
          },
        },
      ],
    });
    for (const value of ['', 'Cancelled']) {
      const result = await interpretGenericQuestionV2('Sales by region', '2026-11-30', columns, {
        proposeGeneric: vi.fn(),
        proposeGenericV2: vi
          .fn()
          .mockResolvedValue({ status: 'ready', clarification: null, plan: filtered(value) }),
      });
      expect(result.status).toBe('clarification');
    }
    const explicit = await interpretGenericQuestionV2('Sales for East', '2026-11-30', columns, {
      proposeGeneric: vi.fn(),
      proposeGenericV2: vi
        .fn()
        .mockResolvedValue({ status: 'ready', clarification: null, plan: filtered('East') }),
    });
    expect(explicit.status).toBe('ready');
    const substring = await interpretGenericQuestionV2(
      'Show the least sales',
      '2026-11-30',
      columns,
      {
        proposeGeneric: vi.fn(),
        proposeGenericV2: vi
          .fn()
          .mockResolvedValue({ status: 'ready', clarification: null, plan: filtered('East') }),
      },
    );
    expect(substring.status).toBe('clarification');
  });
  it('does not present a grouped summary as an answer to opposing-trend selection', async () => {
    const result = await interpretGenericQuestionV2(
      'Which categories have decreasing sales and increasing order volume between January and February?',
      '2026-11-30',
      columns,
      {
        proposeGeneric: vi.fn(),
        proposeGenericV2: vi.fn().mockResolvedValue({ status: 'ready', clarification: null, plan }),
      },
    );
    expect(result.status).toBe('clarification');
    expect(result.plan).toBeNull();
  });
  it('does not approve a trend comparison that omits requested percentage changes', async () => {
    const dateColumns = [...columns, { name: 'Date', type: 'date' }];
    const comparison = {
      version: 2,
      steps: [
        {
          ...plan.steps[0],
          id: 'monthly',
          groupBy: [
            plan.steps[0].groupBy[0],
            { kind: 'date', column: 2, bucket: 'month', weekStarts: 'monday' },
          ],
          metrics: [plan.steps[0].metrics[0], { id: 'count', op: 'count_rows', where: null }],
        },
        {
          id: 'compare',
          kind: 'period_compare',
          source: 'monthly',
          earlierPeriod: '2024-01-01',
          laterPeriod: '2024-02-01',
          conditions: [
            { metric: 'sales', direction: 'decrease' },
            { metric: 'count', direction: 'increase' },
          ],
        },
      ],
    };
    const result = await interpretGenericQuestionV2(
      'Which regions have decreasing sales and increasing rows? Show percentage changes.',
      '2026-11-30',
      dateColumns,
      {
        proposeGeneric: vi.fn(),
        proposeGenericV2: vi
          .fn()
          .mockResolvedValue({ status: 'ready', clarification: null, plan: comparison }),
      },
    );
    expect(result.status).toBe('clarification');
    expect(result.plan).toBeNull();
  });
  it('passes only authorized question and plan as follow-up context', async () => {
    const proposeGenericV2 = vi
      .fn()
      .mockResolvedValue({ status: 'ready', clarification: null, plan });
    const previous = { question: 'Earlier question', plan };
    await interpretGenericQuestionV2(
      'Group that by region',
      '2026-11-30',
      columns,
      { proposeGeneric: vi.fn(), proposeGenericV2 },
      previous,
    );
    expect(proposeGenericV2).toHaveBeenCalledWith(
      'Group that by region',
      '2026-11-30',
      expect.any(Array),
      previous,
    );
  });
  it('uses the Responses API structured contract without sending dataset rows', async () => {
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
                  text: JSON.stringify({ status: 'ready', clarification: null, plan }),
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
    await interpretGenericQuestionV2('Sales by region', '2026-11-30', columns, provider);
    const body = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(body.input[0].content).toContain(
      'separate ungrouped aggregate for the total denominator',
    );
    expect(body.input[0].content).toContain('rather than inventing a limit');
    expect(body.text.format.name).toBe('generic_advanced_plan');
    expect(JSON.stringify(body.text.format.schema)).not.toContain('oneOf');
    const schema = body.text.format.schema;
    function depth(node: Record<string, unknown>, seen = new Set<string>()): number {
      if (typeof node.$ref === 'string') {
        expect(node.$ref.startsWith('#/definitions/')).toBe(true);
        expect(seen.has(node.$ref)).toBe(false);
        const target = schema.definitions[node.$ref.slice('#/definitions/'.length)];
        expect(target).toBeDefined();
        return depth(target, new Set([...seen, node.$ref]));
      }
      const children: Record<string, unknown>[] = [
        ...Object.values((node.properties ?? {}) as Record<string, Record<string, unknown>>),
        ...((node.anyOf ?? []) as Record<string, unknown>[]),
        ...(node.items ? [node.items as Record<string, unknown>] : []),
      ];
      if (node.type === 'object') {
        expect(node.additionalProperties).toBe(false);
        expect(node.required).toEqual(Object.keys(node.properties ?? {}));
      }
      return (
        (node.type === 'object' ? 1 : 0) +
        (children.length ? Math.max(...children.map((x) => depth(x, seen))) : 0)
      );
    }
    expect(depth(schema)).toBeLessThanOrEqual(10);
    expect(JSON.parse(body.input[1].content)).toEqual({
      question: 'Sales by region',
      businessDate: '2026-11-30',
      columns: [
        { name: 'Region', type: 'text', index: 0 },
        { name: 'Sales', type: 'decimal', index: 1 },
      ],
    });
  });
});
