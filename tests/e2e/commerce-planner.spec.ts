import { expect, test } from '@playwright/test';

test('reviews a synthetic interpretation plan without executing analytics', async ({ page }) => {
  let executions = 0;
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/analytics', (route) => {
    executions++;
    return route.abort();
  });
  await page.route('**/api/interpret', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ question: 'Revenue and monthly trends' });
    await route.fulfill({
      json: {
        status: 'ready',
        question: 'Revenue and monthly trends',
        businessDate: '2026-11-30',
        timezone: 'Asia/Kolkata',
        validation: 'validated',
        objectives: [
          { label: 'Revenue and orders', action: { operation: 'revenue_summary' } },
          {
            label: 'Revenue trend',
            action: {
              operation: 'revenue_trends',
              grouping: 'month',
              startDate: '2026-09-01',
              endDate: '2026-11-30',
            },
          },
        ],
      },
    });
  });
  await page.goto('/');
  await page
    .getByRole('textbox', { name: 'Commerce question', exact: true })
    .fill('Revenue and monthly trends');
  await page.getByRole('button', { name: 'Review plan' }).click();
  await expect(page.getByRole('heading', { name: 'Proposed analysis' })).toBeVisible();
  await expect(page.getByText('Revenue trend · month · 2026-09-01 to 2026-11-30')).toBeVisible();
  await expect(page.getByText(/it has not been executed/)).toBeVisible();
  expect(executions).toBe(0);
});

test('approves a reviewed plan and opens its persisted synthetic execution', async ({ page }) => {
  const id = '70000000-0000-4000-8000-000000000001';
  const action = { operation: 'revenue_summary' };
  let confirmations = 0;
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/interpret', (route) =>
    route.fulfill({
      json: {
        status: 'ready',
        question: 'Revenue?',
        businessDate: '2026-11-30',
        timezone: 'Asia/Kolkata',
        validation: 'validated',
        approvalToken: 'signed-test-token',
        objectives: [{ label: 'Revenue and orders', action }],
      },
    }),
  );
  await page.route('**/api/commerce-executions', (route) => {
    confirmations++;
    expect(route.request().postDataJSON()).toEqual({
      approvalToken: 'signed-test-token',
      approved: true,
    });
    return route.fulfill({ json: { workflowId: id, status: 'succeeded' } });
  });
  await page.route(`**/api/executions/${id}`, (route) =>
    route.fulfill({
      json: {
        kind: 'commerce',
        workflowId: id,
        status: 'succeeded',
        createdAt: '2026-11-30T00:00:00Z',
        updatedAt: '2026-11-30T00:00:00Z',
        requestText: 'Revenue?',
        businessDate: '2026-11-30',
        clockMode: 'demo',
        plan: [action],
        results: [
          {
            operation: 'revenue_summary',
            currency: 'USD',
            startDate: null,
            endDate: null,
            grouping: null,
            result: {
              totalRevenue: '27.60',
              orderCount: 1,
              unitsSold: '3',
              averageOrderValue: '27.60',
            },
          },
        ],
        errorCode: null,
      },
    }),
  );
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Commerce question', exact: true }).fill('Revenue?');
  await page.getByRole('button', { name: 'Review plan' }).click();
  await expect(page.getByRole('button', { name: 'Approve and run analysis' })).toBeVisible();
  expect(confirmations).toBe(0);
  await page.getByRole('button', { name: 'Approve and run analysis' }).click();
  await expect(page).toHaveURL(new RegExp(`/executions/${id}$`));
  await expect(page.getByRole('heading', { name: 'Commerce analysis' })).toBeVisible();
  await expect(page.getByText('Approval: Approved')).toBeVisible();
  await expect(page.getByText(/Revenue is quantity multiplied by unit price/)).toBeVisible();
  await expect(page.getByText('27.60').first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Commerce analysis' })).toBeVisible();
  expect(confirmations).toBe(1);
});

test('retains a non-sensitive warning after an uncertain approval and refresh', async ({
  page,
}) => {
  const recoveryId = '73000000-0000-4000-8000-000000000001';
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/interpret', (route) =>
    route.fulfill({
      json: {
        status: 'ready',
        question: 'Revenue?',
        businessDate: '2026-11-30',
        timezone: 'Asia/Kolkata',
        validation: 'validated',
        approvalToken: 'sensitive-test-token',
        recoveryId,
        objectives: [{ label: 'Revenue and orders', action: { operation: 'revenue_summary' } }],
      },
    }),
  );
  await page.route('**/api/commerce-executions', (route) => route.abort());
  await page.route('**/api/commerce-executions/reconcile', (route) => {
    expect(route.request().postDataJSON()).toEqual({ recoveryId });
    return route.fulfill({ json: { status: 'unknown' } });
  });
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Commerce question', exact: true }).fill('Revenue?');
  await page.getByRole('button', { name: 'Review plan' }).click();
  await page.getByRole('button', { name: 'Approve and run analysis' }).click();
  await expect(page.getByText(/An analysis outcome is unconfirmed/)).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain(
    'sensitive-test-token',
  );
  await page.reload();
  await expect(page.getByText(/An analysis outcome is unconfirmed/)).toBeVisible();
  await page.getByRole('button', { name: 'Check this execution' }).click();
  await expect(page.getByText(/The outcome is still unknown/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Check execution history' })).toHaveAttribute(
    'href',
    '/executions',
  );
  await expect(page.getByText(/an absent entry may still be running/i)).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss warning' }).click();
  await expect(page.getByText(/An analysis outcome is unconfirmed/)).toHaveCount(0);
});
