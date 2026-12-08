import { describe, expect, it } from 'vitest';
import { matchesConfirmedImport } from '@/lib/imports/verification';

describe('confirmed import verification', () => {
  const dataset = { id: 'dataset-a', rowCount: 2 };

  it('accepts only the confirmed dataset with the previewed row count', () => {
    expect(matchesConfirmedImport(dataset, 'dataset-a', 2)).toBe(true);
    expect(matchesConfirmedImport(dataset, 'dataset-b', 2)).toBe(false);
    expect(matchesConfirmedImport(dataset, 'dataset-a', 1)).toBe(false);
  });

  it('does not report success when confirmation or retrieval is incomplete', () => {
    expect(matchesConfirmedImport(null, 'dataset-a', 2)).toBe(false);
    expect(matchesConfirmedImport(undefined, 'dataset-a', 2)).toBe(false);
    expect(matchesConfirmedImport(dataset, undefined, 2)).toBe(false);
    expect(matchesConfirmedImport(dataset, 'dataset-a', undefined)).toBe(false);
    expect(matchesConfirmedImport({ id: '', rowCount: 0 }, '', 0)).toBe(false);
  });
});
