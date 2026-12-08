import { expect, test } from '@playwright/test';
import { parseCommerceCsv } from '../../src/lib/imports/commerce-csv';

test('previews, confirms and revisits a synthetic dataset', async ({ page }) => {
  let imported = false;
  const row = {
    order_id: 'A1',
    order_date: '2026-11-30',
    customer_name: 'Ava',
    product_name: 'Widget',
    region: 'West',
    quantity: '2',
    unit_price: '12.25',
  };
  const mapping = Object.fromEntries(Object.keys(row).map((key) => [key, key]));
  await page.route('**/api/dataset', (route) =>
    route.fulfill({
      json: {
        dataset: imported
          ? {
              id: '50000000-0000-4000-8000-000000000003',
              name: 'My sales',
              createdAt: '2026-12-04T00:00:00Z',
              status: 'completed',
              rowCount: 1,
              metadata: { currency: 'USD', mapping },
              rows: [row],
            }
          : null,
      },
    }),
  );
  await page.route('**/api/imports/preview', (route) =>
    route.fulfill({
      json: {
        importId: '50000000-0000-4000-8000-000000000002',
        headers: Object.keys(row),
        mapping,
        rowCount: 1,
        rows: [row],
        errors: [],
      },
    }),
  );
  await page.route('**/api/imports/confirm', (route) => {
    imported = true;
    return route.fulfill({ json: { datasetId: '50000000-0000-4000-8000-000000000003' } });
  });
  await page.goto('/dataset');
  await page.getByLabel('Dataset name').fill('My sales');
  await page.getByLabel('Currency code').fill('USD');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'sales.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'order_id,order_date,customer_name,product_name,region,quantity,unit_price\nA1,2026-11-30,Ava,Widget,West,2,12.25',
    ),
  });
  await page.getByRole('button', { name: 'Upload and preview' }).click();
  await expect(page.getByRole('heading', { name: 'Review before import' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByRole('heading', { name: 'My sales' })).toBeVisible();
  await expect(page.getByText('Import complete. Your data is ready.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Analyze this data' })).toHaveAttribute(
    'href',
    '/#commerce-planner-title',
  );
  await page.reload();
  await expect(page.getByRole('heading', { name: 'My sales' })).toBeVisible();
  await expect(page.getByText('Widget')).toBeVisible();
});

test('does not report import success when the saved dataset does not match', async ({ page }) => {
  let imported = false;
  await page.route('**/api/dataset', (route) =>
    route.fulfill({
      json: {
        dataset: imported
          ? {
              id: '50000000-0000-4000-8000-000000000099',
              name: 'Different dataset',
              createdAt: '2026-12-04T00:00:00Z',
              status: 'completed',
              rowCount: 1,
              metadata: { currency: 'USD', mapping: {} },
              rows: [],
            }
          : null,
      },
    }),
  );
  await page.route('**/api/imports/preview', (route) =>
    route.fulfill({
      json: {
        importId: '50000000-0000-4000-8000-000000000002',
        rowCount: 1,
        rows: [],
        errors: [],
      },
    }),
  );
  await page.route('**/api/imports/confirm', (route) => {
    imported = true;
    return route.fulfill({ json: { datasetId: '50000000-0000-4000-8000-000000000003' } });
  });
  await page.goto('/dataset');
  await page.getByLabel('Currency code').fill('USD');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'sales.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('synthetic test fixture'),
  });
  await page.getByRole('button', { name: 'Upload and preview' }).click();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/saved dataset could not be verified/)).toBeVisible();
  await expect(page.getByText('Import complete. Your data is ready.')).toHaveCount(0);
});

test('rechecks a confirmed import after dataset retrieval fails', async ({ page }) => {
  let imported = false;
  let readsAfterConfirmation = 0;
  await page.route('**/api/dataset', (route) => {
    if (!imported) return route.fulfill({ json: { dataset: null } });
    readsAfterConfirmation++;
    if (readsAfterConfirmation === 1)
      return route.fulfill({ status: 503, json: { error: { message: 'Unavailable.' } } });
    return route.fulfill({
      json: {
        dataset: {
          id: '50000000-0000-4000-8000-000000000003',
          name: 'Verified sales',
          createdAt: '2026-12-04T00:00:00Z',
          status: 'completed',
          rowCount: 1,
          metadata: { currency: 'USD', mapping: {} },
          rows: [],
        },
      },
    });
  });
  await page.route('**/api/imports/preview', (route) =>
    route.fulfill({
      json: {
        importId: '50000000-0000-4000-8000-000000000002',
        rowCount: 1,
        rows: [],
        errors: [],
      },
    }),
  );
  await page.route('**/api/imports/confirm', (route) => {
    imported = true;
    return route.fulfill({ json: { datasetId: '50000000-0000-4000-8000-000000000003' } });
  });
  await page.goto('/dataset');
  await page.getByLabel('Currency code').fill('USD');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'sales.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('synthetic test fixture'),
  });
  await page.getByRole('button', { name: 'Upload and preview' }).click();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(page.getByText(/saved dataset could not be verified/)).toBeVisible();
  await expect(page.getByText('Import complete. Your data is ready.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Verified sales' })).toBeVisible();
  await expect(page.getByText('Import complete. Your data is ready.')).toBeVisible();
  expect(readsAfterConfirmation).toBe(2);
});

test('shows validation errors, upload progress and supports mapping correction', async ({
  page,
}) => {
  let uploads = 0;
  let releaseInitial!: () => void;
  const initialGate = new Promise<void>((resolve) => {
    releaseInitial = resolve;
  });
  const events: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) events.push(`navigation: ${frame.url()}`);
  });
  page.on('pageerror', (error) => events.push(`page error: ${error.message}`));
  page.on('requestfailed', (request) => {
    if (request.url().endsWith('/api/imports/preview'))
      events.push(`preview request failed: ${request.failure()?.errorText ?? 'unknown'}`);
  });
  await page.route('**/api/dataset', (route) => route.fulfill({ json: { dataset: null } }));
  await page.route('**/api/imports/preview', async (route) => {
    uploads++;
    const mapping = JSON.parse(decodeURIComponent(route.request().headers()['x-column-mapping']));
    const bytes = route.request().postDataBuffer();
    if (!bytes) throw new Error('The preview request did not include the CSV file.');
    const parsed = parseCommerceCsv(bytes, 'USD', mapping);
    events.push(`preview ${uploads}: ${parsed.errors.length ? 'validation error' : 'valid'}`);
    if (uploads === 1) {
      await initialGate;
      expect(parsed.errors).toContain('Missing required column: order_id.');
      return route.fulfill({
        status: 422,
        json: { headers: parsed.headers, mapping: parsed.mapping, errors: parsed.errors },
      });
    }
    expect(mapping.order_id).toBe('Reference');
    expect(parsed.errors).toEqual([]);
    return route.fulfill({
      json: {
        importId: '50000000-0000-4000-8000-000000000002',
        headers: parsed.headers,
        mapping: parsed.mapping,
        rowCount: parsed.rows.length,
        rows: parsed.rows,
        errors: [],
      },
    });
  });
  try {
    await page.goto('/dataset');
    await page.getByLabel('Currency code').fill('USD');
    await page.getByLabel('CSV file').setInputFiles({
      name: 'sales.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Reference,order_date,customer_name,product_name,region,quantity,unit_price\nA1,2026-11-30,Ava,Widget,West,2,12.25',
      ),
    });
    await page.getByRole('button', { name: 'Upload and preview' }).click();
    await expect(page.getByText(/Uploading and validating/)).toBeVisible();
    releaseInitial();
    await expect(page.getByText('Missing required column: order_id.')).toBeVisible();
    await page.getByRole('combobox', { name: 'order id', exact: true }).selectOption('Reference');
    const secondResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/imports/preview') && response.request().method() === 'POST',
      { timeout: 5000 },
    );
    await page.getByRole('button', { name: 'Validate again' }).click();
    const response = await secondResponse;
    events.push(`second preview response: ${response.status()}`);
    expect(response.status()).toBe(200);
    expect(
      JSON.parse(decodeURIComponent(response.request().headers()['x-column-mapping'])),
    ).toMatchObject({
      order_id: 'Reference',
    });
    expect((await response.json()).importId).toBe('50000000-0000-4000-8000-000000000002');
    await expect(page.getByRole('heading', { name: 'Review before import' })).toBeVisible();
    expect(uploads).toBe(2);
  } finally {
    releaseInitial();
    await test.info().attach('preview-events', {
      body: events.join('\n'),
      contentType: 'text/plain',
    });
  }
});

test('asks signed-out users to sign in instead of showing an upload form', async ({ page }) => {
  await page.route('**/api/dataset', (route) =>
    route.fulfill({ status: 401, json: { error: { message: 'Please sign in to continue.' } } }),
  );
  await page.goto('/dataset');
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByLabel('CSV file')).toHaveCount(0);
});
