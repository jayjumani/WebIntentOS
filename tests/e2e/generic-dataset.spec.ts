import { expect, test } from '@playwright/test';

test('reports an unavailable dataset service instead of an empty workspace', async ({ page }) => {
  await page.route('**/api/dataset', (route) => route.fulfill({ json: { dataset: null } }));
  await page.route('**/api/generic-datasets', (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: { message: 'The generic dataset database function is unavailable (PGRST202).' },
      },
    }),
  );
  await page.goto('/dataset');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('PGRST202');
  await expect(page.getByText('No general-purpose datasets yet.')).toHaveCount(0);
});

test('previews and revisits a synthetic generic dataset', async ({ page }) => {
  let imported = false;
  const id = '50000000-0000-4000-8000-000000000003';
  const columns = [
    { name: 'Campaign', type: 'text', missing: 0 },
    { name: 'Visitors', type: 'integer', missing: 0 },
  ];
  const rows = [['East, A', '12']];
  await page.route('**/api/dataset', (route) => route.fulfill({ json: { dataset: null } }));
  await page.route('**/api/generic-datasets', (route) =>
    route.fulfill({
      json: {
        datasets: imported
          ? [
              {
                id,
                name: 'Marketing',
                createdAt: '2026-12-04T00:00:00Z',
                rowCount: 1,
                duplicateRows: 0,
                columns,
                rows,
              },
            ]
          : [],
      },
    }),
  );
  await page.route('**/api/generic-datasets/preview', (route) =>
    route.fulfill({
      json: {
        importId: '50000000-0000-4000-8000-000000000002',
        columns,
        rows,
        rowCount: 1,
        duplicateRows: 0,
      },
    }),
  );
  await page.route('**/api/generic-datasets/confirm', (route) => {
    imported = true;
    return route.fulfill({ json: { datasetId: id } });
  });
  await page.goto('/dataset');
  await page.getByRole('button', { name: 'Upload a dataset' }).click();
  await page.getByLabel('General CSV file').setInputFiles({
    name: 'Marketing.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Campaign,Visitors\n"East, A",12'),
  });
  await page.getByRole('button', { name: 'Upload and preview' }).first().click();
  await expect(
    page.getByRole('heading', { name: 'Review before importing dataset' }),
  ).toBeVisible();
  await expect(page.getByText('East, A')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm dataset import' }).click();
  await expect(page.getByText('Import complete. Your dataset is saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('option', { name: 'Marketing' })).toBeAttached();
  await expect(page.getByText('East, A')).toBeVisible();
});
