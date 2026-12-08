import { expect, test } from '@playwright/test';

test('reviews and approves a dataset-bound plan, displays saved results and follows up', async ({
  page,
}) => {
  const dataset = '50000000-0000-4000-8000-000000000011';
  const other = '50000000-0000-4000-8000-000000000012';
  const workflow = '50000000-0000-4000-8000-000000000013';
  const columns = [
    { name: 'Region', type: 'text', missing: 0 },
    { name: 'Sales', type: 'decimal', missing: 0 },
  ];
  const actions = [{ operation: 'metric', metric: 'sum', columnIndex: 1 }];
  const detail = {
    kind: 'generic',
    workflowId: workflow,
    status: 'succeeded',
    createdAt: '2026-12-01',
    updatedAt: '2026-12-01',
    requestText: 'Total sales',
    datasetId: dataset,
    datasetName: 'Sales CSV',
    plan: actions,
    results: [
      {
        operation: 'metric',
        metric: 'sum',
        columnIndex: 1,
        columnName: 'Sales',
        value: '10000',
        missing: 0,
      },
    ],
    errorCode: null,
  };
  let executions = 0;
  let previous = '';
  let failNextPlan = false;
  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            workflowId: workflow,
            status: 'succeeded',
            createdAt: '2026-12-01T00:00:00Z',
            actionLabel: 'Dataset analytics',
            requestText: 'Total sales',
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.route('**/api/dataset', (route) => route.fulfill({ json: { dataset: null } }));
  await page.route('**/api/generic-datasets', (route) =>
    route.fulfill({
      json: {
        datasets: [dataset, other].map((id, i) => ({
          id,
          name: i ? 'Retail CSV' : 'Sales CSV',
          createdAt: '2026-12-01T00:00:00Z',
          columns,
          rowCount: 4,
          duplicateRows: 0,
          rows: [],
        })),
      },
    }),
  );
  await page.route('**/api/generic-datasets/profile?*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('id');
    return route.fulfill({
      json: {
        id,
        name: id === dataset ? 'Sales CSV' : 'Retail CSV',
        rowCount: 4,
        duplicateRows: 0,
        columns,
      },
    });
  });
  await page.route('**/api/generic-datasets/group-totals?*', (route) => route.abort());
  await page.route('**/api/generic-interpret', (route) => {
    const input = route.request().postDataJSON();
    previous = input.previousWorkflowId ?? '';
    if (failNextPlan) {
      failNextPlan = false;
      return route.fulfill({
        status: 502,
        json: { error: { message: 'The proposed plan could not be validated.' } },
      });
    }
    return route.fulfill({
      json: {
        status: 'ready',
        datasetId: input.datasetId,
        datasetName: input.datasetId === dataset ? 'Sales CSV' : 'Retail CSV',
        question: input.question,
        actions,
        approvalToken: 'synthetic-approval',
      },
    });
  });
  await page.route('**/api/generic-executions', (route) => {
    executions++;
    expect(route.request().postDataJSON()).toEqual({
      approvalToken: 'synthetic-approval',
      approved: true,
    });
    return route.fulfill({ json: detail });
  });
  await page.route(`**/api/generic-executions/${workflow}`, (route) =>
    route.fulfill({ json: detail }),
  );
  await page.goto('/');
  await page.getByLabel('Active dataset').selectOption(dataset);
  await page.getByLabel('Dataset question').fill('Total sales');
  await page.getByRole('button', { name: 'Review plan' }).click();
  await expect(
    page.getByRole('heading', { name: 'Proposed analysis for Sales CSV' }),
  ).toBeVisible();
  expect(executions).toBe(0);
  await page.getByRole('button', { name: 'Reject plan' }).click();
  expect(executions).toBe(0);
  await page.getByRole('button', { name: 'Review plan' }).click();
  await page.getByRole('button', { name: 'Approve and run analysis' }).click();
  await expect(page.getByRole('region', { name: 'Analysis results' })).toContainText('10000');
  expect(executions).toBe(1);
  await page.getByLabel('Dataset question').fill('And the count?');
  await expect(page.getByRole('region', { name: 'Analysis results' })).toHaveCount(0);
  failNextPlan = true;
  await page.getByRole('button', { name: 'Review plan' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'could not be validated' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Analysis results' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Review plan' }).click();
  expect(previous).toBe('');
  await page.getByLabel('Use my previous analysis as context for this question').check();
  await page.getByRole('button', { name: 'Review plan' }).click();
  expect(previous).toBe(workflow);
  await expect(page.getByRole('region', { name: 'Analysis results' })).toHaveCount(0);
  await page.getByLabel('Active dataset').selectOption(other);
  await expect(page.getByRole('heading', { name: 'Retail CSV' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Analysis results' })).toHaveCount(0);
  await page.route('**/api/generic-executions', (route) =>
    route.fulfill({
      status: 400,
      json: {
        error: {
          code: 'INVALID_APPROVAL',
          message: 'This plan is invalid or expired. Prepare it again.',
        },
      },
    }),
  );
  await page.getByLabel('Dataset question').fill('Total sales');
  await page.getByRole('button', { name: 'Review plan' }).click();
  await page.getByRole('button', { name: 'Approve and run analysis' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'invalid or expired' })).toBeVisible();
  await expect(page.getByLabel('Dataset question')).toBeEnabled();
  await page.getByLabel('Active dataset').selectOption(dataset);
  await expect(page.getByRole('region', { name: 'Analysis results' })).toHaveCount(0);
  await page.goto('/executions');
  await page.getByRole('link', { name: /Total sales/ }).click();
  await expect(page.getByRole('region', { name: 'Analysis results' })).toContainText('10000');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Analysis results' })).toContainText('10000');
});
