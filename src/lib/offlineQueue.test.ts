import { beforeEach, describe, expect, it, vi } from 'vitest';

const { syncOfflineExpenseDraft, fetchExpensesByIds } = vi.hoisted(() => ({
  syncOfflineExpenseDraft: vi.fn(), fetchExpensesByIds: vi.fn(),
}));

vi.mock('./supabase', () => ({ syncOfflineExpenseDraft, fetchExpensesByIds }));

import {
  addOfflineExpenseDiscard,
  enqueueOfflineDrafts,
  getOfflineExpenseDiscards,
  getOfflineDrafts,
  isNetworkLikeError,
  removeOfflineDrafts,
  syncOfflineDrafts,
  updateOfflineDraft,
} from './offlineQueue';

const USER_ID = 'user-1';
const DRAFT = {
  id: 'expense-1',
  amount: 50_000,
  categoryId: 'category-1',
  date: '2026-07-11',
  timestamp: 1_783_702_800_000,
  note: 'cà phê',
};

describe('offline expense queue', () => {
  beforeEach(() => {
    localStorage.clear();
    syncOfflineExpenseDraft.mockReset();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  it('keeps one draft per expense id and clears it after sync', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT, { ...DRAFT, note: 'cà phê sáng' }]);
    expect(getOfflineDrafts(USER_ID)).toHaveLength(1);
    expect(getOfflineDrafts(USER_ID)[0]?.note).toBe('cà phê sáng');

    syncOfflineExpenseDraft.mockResolvedValue('saved');
    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({ synced: 1, failed: 0, remaining: [] });
    expect(syncOfflineExpenseDraft).toHaveBeenCalledWith(USER_ID, expect.objectContaining({ id: DRAFT.id, note: 'cà phê sáng' }));
  });

  it('treats an already-created UUID as a successful cross-tab sync', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    syncOfflineExpenseDraft.mockResolvedValue('saved');

    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({ synced: 1, failed: 0, remaining: [] });
  });

  it('keeps a draft when a conflict cannot be confirmed for the current account', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    syncOfflineExpenseDraft.mockRejectedValueOnce({ code: '23505' });
    fetchExpensesByIds.mockResolvedValueOnce([]);
    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({ synced: 0, failed: 1 });
    expect(getOfflineDrafts(USER_ID)).toHaveLength(1);

    syncOfflineExpenseDraft.mockRejectedValueOnce({ code: '23505' });
    fetchExpensesByIds.mockResolvedValueOnce([{ ...DRAFT, deletedAt: '2026-07-12' }]);
    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({ synced: 0, failed: 0, remaining: [] });
  });

  it('retains a draft that needs a category review and permits editing it', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    await expect(syncOfflineDrafts(USER_ID, { validateDraft: () => 'CATEGORY_NEEDS_REVIEW' }))
      .resolves.toMatchObject({ synced: 0, failed: 1 });
    expect(getOfflineDrafts(USER_ID)[0]?.lastError).toBe('CATEGORY_NEEDS_REVIEW');

    updateOfflineDraft(USER_ID, DRAFT.id, { categoryId: 'category-2' });
    expect(getOfflineDrafts(USER_ID)[0]?.categoryId).toBe('category-2');
    expect(getOfflineDrafts(USER_ID)[0]?.lastError).toBeUndefined();
    removeOfflineDrafts(USER_ID, [DRAFT.id]);
    expect(getOfflineDrafts(USER_ID)).toEqual([]);
  });

  it('does not create a draft discarded before its sync request starts', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    await syncOfflineDrafts(USER_ID, {
      validateDraft: () => {
        removeOfflineDrafts(USER_ID, [DRAFT.id]);
        return null;
      },
    });
    expect(syncOfflineExpenseDraft).not.toHaveBeenCalled();
    expect(getOfflineDrafts(USER_ID)).toEqual([]);
  });

  it('removes a discarded draft locally without sending it to the sync RPC', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    addOfflineExpenseDiscard(USER_ID, DRAFT.id);

    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({ synced: 0, failed: 0, remaining: [] });
    expect(syncOfflineExpenseDraft).not.toHaveBeenCalled();
    expect(getOfflineExpenseDiscards(USER_ID)).toHaveLength(1);
  });

  it('accepts a server-cancelled draft as complete', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    syncOfflineExpenseDraft.mockResolvedValue('cancelled');

    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({ synced: 0, failed: 0, remaining: [] });
  });

  it('does not treat navigator.onLine as proof that an unrelated error is a network failure', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    expect(isNetworkLikeError(new Error('permission denied'))).toBe(false);
    expect(isNetworkLikeError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkLikeError({ message: 'TypeError: Load failed', details: '', code: '' })).toBe(true);
    expect(isNetworkLikeError({ message: 'OFFLINE_DRAFT_INVALID', code: 'P0001' })).toBe(false);
    expect(isNetworkLikeError({ message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' })).toBe(true);
  });

  it('ignores malformed stored drafts instead of crashing the authenticated app', () => {
    localStorage.setItem('chi-tieu-ntk-offline-expenses-v1', JSON.stringify([
      null,
      {},
      { ...DRAFT, userId: USER_ID, createdAt: 'invalid', updatedAt: 'invalid', attempts: 0 },
      { ...DRAFT, id: 'valid-expense', userId: USER_ID, createdAt: '2026-07-11T00:00:00.000Z', updatedAt: '2026-07-11T00:00:00.000Z', attempts: 0 },
    ]));

    expect(getOfflineDrafts(USER_ID).map(draft => draft.id)).toEqual(['valid-expense']);
  });

  it('ignores malformed stored discard markers instead of crashing sync startup', () => {
    localStorage.setItem('chi-tieu-ntk-offline-expense-discards-v1', JSON.stringify([
      null,
      {},
      { id: 'valid-expense', userId: USER_ID, createdAt: '2026-07-11T00:00:00.000Z' },
    ]));

    expect(getOfflineExpenseDiscards(USER_ID)).toEqual([
      { id: 'valid-expense', userId: USER_ID, createdAt: '2026-07-11T00:00:00.000Z' },
    ]);
  });
});
