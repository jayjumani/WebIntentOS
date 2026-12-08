import { expect, test } from '@playwright/test';

test('shows workspace analytics returned by the existing APIs', async ({ page }) => {
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/dataset', (route) =>
    route.fulfill({ json: { dataset: { id: 'example', name: 'Commerce sales' } } }),
  );
  await page.route('**/api/analytics', (route) => {
    const input = route.request().postDataJSON();
    const base = { currency: 'USD', startDate: null, endDate: null };
    const responses: Record<string, unknown> = {
      revenue_summary: {
        ...base,
        operation: 'revenue_summary',
        grouping: null,
        result: {
          totalRevenue: '31.50',
          orderCount: 2,
          unitsSold: '3',
          averageOrderValue: '15.75',
        },
      },
      revenue_trends: {
        ...base,
        operation: 'revenue_trends',
        grouping: 'month',
        result: {
          rows: [{ period: '2026-11-01', revenue: '31.50', orderCount: 2 }],
          truncated: false,
        },
      },
      top_products: {
        ...base,
        operation: 'top_products',
        grouping: null,
        result: {
          rows: [{ productName: 'Example product', unitsSold: '3', revenue: '31.50', rank: 1 }],
        },
      },
      revenue_by_region: {
        ...base,
        operation: 'revenue_by_region',
        grouping: null,
        result: {
          rows: [{ region: 'North', revenue: '31.50', orderCount: 2, revenuePercentage: '100' }],
          truncated: false,
        },
      },
    };
    return route.fulfill({ json: responses[input.operation] });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Business overview' })).toBeVisible();
  await expect(page.getByText('Commerce dataset: Commerce sales')).toBeVisible();
  await expect(page.getByText(/general-purpose datasets are not included/)).toBeVisible();
  await expect(page.getByText('USD 31.5').first()).toBeVisible();
  await expect(page.getByText('Example product')).toBeVisible();
  await expect(page.getByText('North', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: /Monthly revenue/ })).toBeVisible();
});

test('offers import when the workspace has no dataset', async ({ page }) => {
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/dataset', (route) => route.fulfill({ json: { dataset: null } }));
  await page.goto('/');
  await expect(page.getByText('Your business overview starts here')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Import your data' })).toHaveAttribute(
    'href',
    '/dataset',
  );
});

test('shows the dashboard and handles suggested objectives and safe errors', async ({ page }) => {
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/workflows', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { message: 'The workspace service is not configured.' } },
    }),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'No activity yet' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What would you like to do?' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'View execution history' })).toBeVisible();
  await expect(page.getByText('Demo clock')).toHaveCount(0);
  await expect(page.getByText('Total orders')).toHaveCount(0);
  await page.getByRole('button', { name: 'Find orders with pending payments.' }).click();
  await expect(page.getByLabel('Your business objective')).toHaveValue(
    'Find orders with pending payments.',
  );
  await page.getByLabel('Your business objective').press('Enter');
  await expect(page.locator('.intent-feedback')).toContainText('not configured');
});

test('keeps the objective and navigation usable on a narrow screen', async ({ page }) => {
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'No activity yet' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Overview' })).toBeVisible();
  await page.getByRole('button', { name: 'Show my recent orders.' }).click();
  await expect(page.getByLabel('Your business objective')).toHaveValue('Show my recent orders.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('provides an honest sign-in screen', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
  await page.getByRole('link', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.getByLabel('Confirm password')).toBeVisible();
});

test('rejects cross-origin and invalid API requests before execution', async ({
  request,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const otherLoopbackOrigin = origin.replace('127.0.0.1', 'localhost');
  const crossOrigin = await request.post('/api/workflows', {
    headers: { Origin: 'https://example.invalid', 'Idempotency-Key': '1234567890123456' },
    data: { text: 'Find orders with pending payments.' },
  });
  expect(crossOrigin.status()).toBe(403);
  const otherLoopback = await request.post('/api/workflows', {
    headers: { Origin: otherLoopbackOrigin, 'Idempotency-Key': '1234567890123456' },
    data: { text: 'Find orders with pending payments.' },
  });
  expect(otherLoopback.status()).toBe(403);
  const invalid = await request.post('/api/workflows', {
    headers: { Origin: origin, 'Idempotency-Key': '1234567890123456' },
    data: { text: 'Find orders with pending payments.', workspace: 'forged' },
  });
  expect(invalid.status()).toBe(400);
  expect(invalid.headers()['cache-control']).toContain('no-store');
  expect(invalid.headers()['x-correlation-id']).toBeTruthy();
});

test('rejects untrusted import requests before authentication', async ({ request }) => {
  const response = await request.post('/api/imports/preview', {
    headers: { Origin: 'https://example.invalid', 'Content-Type': 'text/csv' },
    data: 'order_id\nforged',
  });
  expect(response.status()).toBe(403);
});

test('renders and reloads an execution using synthetic API responses', async ({ page }) => {
  const id = '00000000-0000-4000-8000-000000000001';
  const detail = {
    workflowId: id,
    status: 'succeeded',
    actionLabel: 'Orders with pending payments',
    requestText: 'Find orders with pending payments.',
    question: null,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:01Z',
    errorCode: null,
    dateRange: { start: '2026-11-24', endExclusive: '2026-12-01', timezone: 'Asia/Kolkata' },
    clock: { mode: 'demo', businessDate: '2026-11-30' },
    steps: [{ stepId: 'step-1', status: 'succeeded' }],
    verification: 'verified',
    result: {
      rows: [
        {
          orderId: 'synthetic-1',
          orderDate: '2026-11-30',
          orderStatus: 'shipped',
          total: '123.45',
          currency: 'INR',
          paymentStatus: 'pending',
          pendingPaymentAmount: '0.30',
          customer: 'Synthetic Customer',
        },
      ],
      nextCursor: null,
      matchingOrders: 1,
      pendingTotals: [{ currency: 'INR', amount: '0.30', orders: 1 }],
      source: 'orders and payments',
      verification: 'verified',
    },
  };
  await page.route('**/api/executions?*', (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  let submissions = 0;
  await page.route('**/api/workflows', (route) => {
    submissions++;
    expect(route.request().postDataJSON()).toEqual({ text: 'Find orders with pending payments.' });
    return route.fulfill({ json: detail });
  });
  await page.route(`**/api/executions/${id}`, (route) => route.fulfill({ json: detail }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'No activity yet' })).toBeVisible();
  await page.getByRole('button', { name: 'Find orders with pending payments.' }).click();
  await expect(page.getByLabel('Your business objective')).toHaveValue(
    'Find orders with pending payments.',
  );
  await page.getByRole('button', { name: 'Get started' }).click();
  await expect.poll(() => submissions).toBe(1);
  await expect(page).toHaveURL(new RegExp(`/executions/${id}$`));
  await expect(page.getByText('synthetic-1')).toBeVisible();
  await expect(page.getByText('Synthetic Customer')).toBeVisible();
  await expect(page.getByText('Pending payment amount')).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Pending amount' })).toHaveCount(0);
  await expect(page.getByText('shipped')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Pending', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('synthetic-1')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByPlaceholder('Filter this page').fill('missing');
  await expect(page.getByText('No orders on this page match the filter.')).toBeVisible();
});
