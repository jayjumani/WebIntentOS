import { expect, test } from '@playwright/test';

test('switches chart data between generic datasets and the commerce dashboard', async ({
  page,
}) => {
  // Fail closed if this synthetic test ever requests an unmocked API.
  await page.route('**/api/**', (route) => route.abort());
  const a = '50000000-0000-4000-8000-000000000011';
  const b = '50000000-0000-4000-8000-000000000012';
  const columns = [
    {
      name: 'Region',
      type: 'text',
      missing: 0,
      uniqueValues: 2,
      categories: [
        { value: 'West', count: 1 },
        { value: 'East', count: 1 },
      ],
    },
    { name: 'Amount', type: 'decimal', missing: 0 },
    { name: 'Quantity', type: 'integer', missing: 0 },
  ];
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/dataset', (route) => route.fulfill({ json: { dataset: null } }));
  await page.route('**/api/generic-datasets', (route) =>
    route.fulfill({
      json: {
        datasets: [a, b].map((id, i) => ({
          id,
          name: `Data ${i + 1}`,
          createdAt: '2026-12-04T00:00:00Z',
          columns,
          rowCount: 2,
          duplicateRows: 0,
          rows: [],
        })),
      },
    }),
  );
  await page.route('**/api/generic-datasets/profile?*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('id');
    const sum = id === a ? '10' : '20';
    return route.fulfill({
      json: {
        id,
        name: id === a ? 'Data 1' : 'Data 2',
        rowCount: 2,
        duplicateRows: 0,
        columns: [
          columns[0],
          { ...columns[1], count: 2, sum, average: '5', min: '1', max: '9', median: '5' },
          columns[2],
        ],
      },
    });
  });
  await page.route('**/api/generic-datasets/group-totals?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const id = params.get('id');
    return route.fulfill({
      json: {
        datasetId: id,
        groupIndex: Number(params.get('group')),
        valueIndex: Number(params.get('value')),
        groupName: 'Region',
        valueName: 'Amount',
        excludedRows: 0,
        truncated: false,
        groups: [
          {
            value: id === a ? 'First region' : 'Second region',
            total: id === a ? '10' : '20',
            count: 2,
          },
        ],
      },
    });
  });
  await page.route('**/api/generic-datasets/numeric-points?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        datasetId: params.get('id'),
        xIndex: Number(params.get('x')),
        yIndex: Number(params.get('y')),
        xName: 'Amount',
        yName: 'Quantity',
        excludedRows: 0,
        validCount: 1,
        truncated: false,
        points: [{ x: '10', y: '2' }],
      },
    });
  });
  await page.goto('/');
  await page.getByLabel('Active dataset').selectOption(a);
  await expect(page.getByRole('heading', { name: 'Data 1' })).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Bar chart of Amount totals by Region' }),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: 'Donut chart of Region frequencies' })).toBeVisible();
  await expect(
    page.getByRole('img', { name: 'Scatter chart of Quantity against Amount' }),
  ).toBeVisible();
  const barChart = page.getByRole('img', { name: 'Bar chart of Amount totals by Region' });
  await expect(barChart.getByText('First region', { exact: true })).toBeVisible();
  await page.getByLabel('Active dataset').selectOption(b);
  await expect(page.getByRole('heading', { name: 'Data 2' })).toBeVisible();
  await expect(barChart.getByText('Second region', { exact: true })).toBeVisible();
  await expect(page.getByText('First region')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Data 2' })).toBeVisible();
  await expect(barChart.getByText('Second region', { exact: true })).toBeVisible();
  await page.getByLabel('Active dataset').selectOption('commerce');
  await expect(page.getByText('Your business overview starts here')).toBeVisible();
  await expect(page.getByText('Second region')).toHaveCount(0);
});
