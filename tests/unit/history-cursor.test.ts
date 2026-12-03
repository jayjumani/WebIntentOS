import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeHistoryCursor, encodeHistoryCursor } from '../../src/lib/workflows/history-cursor';

const actor = '00000000-0000-4000-8000-000000000001';
const workspace = '00000000-0000-4000-8000-000000000002';
const id = '00000000-0000-4000-8000-000000000003';
const context = { actor, workspace, secret: 'synthetic-testing-key-only-1234567890' };
afterEach(() => vi.useRealTimers());

describe('history cursor', () => {
  it('binds the cursor to its actor, workspace and scope and rejects tampering', () => {
    const cursor = encodeHistoryCursor(context, 'mine', '2026-12-01T10:00:00Z', id);
    expect(decodeHistoryCursor(context, 'mine', cursor).id).toBe(id);
    expect(() => decodeHistoryCursor(context, 'shared', cursor)).toThrow();
    expect(() => decodeHistoryCursor({ ...context, actor: id }, 'mine', cursor)).toThrow();
    expect(() => decodeHistoryCursor({ ...context, workspace: id }, 'mine', cursor)).toThrow();
    expect(() => decodeHistoryCursor(context, 'mine', `${cursor}x`)).toThrow();
  });
  it('expires using real time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const cursor = encodeHistoryCursor(context, 'mine', '2026-12-01T10:00:00Z', id);
    vi.advanceTimersByTime(31 * 60_000);
    expect(() => decodeHistoryCursor(context, 'mine', cursor)).toThrow();
  });
});
