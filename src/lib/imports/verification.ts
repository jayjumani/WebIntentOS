export function matchesConfirmedImport(
  dataset: { id: string; rowCount: number } | null | undefined,
  confirmedId: unknown,
  previewRowCount: number | undefined,
): boolean {
  return (
    typeof confirmedId === 'string' &&
    confirmedId.length > 0 &&
    Number.isSafeInteger(previewRowCount) &&
    (previewRowCount ?? 0) > 0 &&
    dataset?.id === confirmedId &&
    dataset.rowCount === previewRowCount
  );
}
