import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CategoryDonut,
  GroupTotals,
  NumericRelationship,
} from '@/components/dashboard/generic-visualizations';

describe('generic chart rendering', () => {
  it('renders an accessible donut for a complete category distribution', () => {
    const html = renderToStaticMarkup(
      createElement(CategoryDonut, {
        column: {
          name: 'Region',
          type: 'text',
          uniqueValues: 2,
          categories: [
            { value: 'West', count: 2 },
            { value: 'East', count: 1 },
          ],
        },
      }),
    );
    expect(html).toContain('Donut chart of Region frequencies');
    expect(html).toContain('conic-gradient');
  });
  it('explains when too many categories are unsuitable', () => {
    expect(
      renderToStaticMarkup(
        createElement(CategoryDonut, {
          column: { name: 'Customer', type: 'text', uniqueValues: 30, categories: [] },
        }),
      ),
    ).toContain('Too many categories');
  });
  it('offers explicit controls for high-cardinality categories and two numeric columns', () => {
    const columns = [
      { name: 'Customer', type: 'text', uniqueValues: 30 },
      { name: 'Sales', type: 'decimal' },
      { name: 'Quantity', type: 'integer' },
    ];
    expect(
      renderToStaticMarkup(
        createElement(GroupTotals, { id: '50000000-0000-4000-8000-000000000011', columns }),
      ),
    ).toContain('high-cardinality');
    const html = renderToStaticMarkup(
      createElement(NumericRelationship, { id: '50000000-0000-4000-8000-000000000011', columns }),
    );
    expect(html).toContain('Horizontal axis');
    expect(html).toContain('Vertical axis');
  });
});
