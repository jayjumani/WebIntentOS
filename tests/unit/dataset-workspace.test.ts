import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DatasetWorkspace } from '@/components/dataset/dataset-workspace';
import { useActiveDataset } from '@/lib/datasets/active';

vi.mock('@/lib/datasets/active', () => ({ useActiveDataset: vi.fn() }));
vi.mock('@/components/dataset/dataset-manager', () => ({
  DatasetManager: () => createElement('p', null, 'Commerce preview'),
}));
vi.mock('@/components/dataset/generic-dataset-manager', () => ({
  GenericDatasetManager: () => createElement('p', null, 'Generic import workspace'),
}));

describe('current dataset workspace', () => {
  beforeEach(() => vi.resetAllMocks());
  it('shows commerce only when commerce is selected', () => {
    vi.mocked(useActiveDataset).mockReturnValue('commerce');
    const html = renderToStaticMarkup(createElement(DatasetWorkspace));
    expect(html).toContain('Commerce preview');
    expect(html).toContain('Generic import workspace');
  });
  it('does not show stale commerce data when a generic dataset is selected', () => {
    vi.mocked(useActiveDataset).mockReturnValue('8a15a48c-0465-4fee-9945-bf464c09ad98');
    const html = renderToStaticMarkup(createElement(DatasetWorkspace));
    expect(html).not.toContain('Commerce preview');
    expect(html).toContain('Generic import workspace');
  });
});
