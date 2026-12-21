import { beforeEach, describe, expect, it, vi } from 'vitest';

const { syncOfflineExpenseDraft, fetchExpensesByIds } = vi.hoisted(() => ({
  syncOfflineExpenseDraft: vi.fn(), fetchExpensesByIds: vi.fn(),
}));

vi.mock('./backend', () => ({ syncOfflineExpenseDraft, fetchExpensesByIds }));

import {
  addOfflineExpenseDiscard,
  dismissConflictingOfflineDraft,
  enqueueOfflineDrafts,
  finishOfflineDraftDismissals,
  getOfflineExpenseDiscards,
  getOfflineDrafts,
  isNetworkLikeError,
  mergeRecoveredDrafts,
  removeOfflineDrafts,
  syncOfflineDrafts,
  updateOfflineDraft,
} from './offlineQueue';
import { getReportDrafts } from './reportDrafts';

const USER_ID = 'user-1';
const QUEUE_KEY = 'chi-tieu-ntk-offline-expenses-v1';
const DISMISSAL_KEY = 'chi-tieu-ntk-offline-expense-dismissals-v1';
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
    fetchExpensesByIds.mockReset();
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

  it('keeps an edited draft when the duplicate UUID has different saved values', async () => {
    enqueueOfflineDrafts(USER_ID, [{ ...DRAFT, amount: 85_000 }]);
    syncOfflineExpenseDraft.mockRejectedValueOnce({ code: '23505' });
    fetchExpensesByIds.mockResolvedValueOnce([{ ...DRAFT, deletedAt: null }]);

    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({
      synced: 0, failed: 1,
      remaining: [expect.objectContaining({ amount: 85_000, lastError: 'OFFLINE_DRAFT_CONFLICT' })],
    });
  });

  it('keeps the latest edit if sync confirms the version sent before the edit', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    syncOfflineExpenseDraft.mockImplementationOnce(async () => {
      updateOfflineDraft(USER_ID, DRAFT.id, { categoryId: 'category-2' });
      return 'saved';
    });

    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({
      synced: 0, failed: 1,
      remaining: [expect.objectContaining({ categoryId: 'category-2', lastError: 'OFFLINE_DRAFT_CONFLICT' })],
    });
  });

  it('keeps a newer revision when an older cancellation arrives', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    syncOfflineExpenseDraft.mockImplementationOnce(async () => {
      updateOfflineDraft(USER_ID, DRAFT.id, { amount: 77000 });
      return 'cancelled';
    });
    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({ synced: 0, failed: 1,
      remaining: [expect.objectContaining({ amount: 77000, lastError: 'EXPENSE_CANCELLED' })] });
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

  it.each(['validation', 'server'] as const)('ignores an obsolete category error from %s', async source => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    const edit = () => updateOfflineDraft(USER_ID, DRAFT.id, { categoryId: 'category-2' });
    if (source === 'server') {
      syncOfflineExpenseDraft.mockImplementationOnce(async () => {
        edit();
        throw new Error('CATEGORY_NEEDS_REVIEW');
      });
    }
    const result = await syncOfflineDrafts(USER_ID, {
      validateDraft: source === 'validation' ? async () => {
        edit();
        return 'CATEGORY_NEEDS_REVIEW';
      } : undefined,
    });
    expect(result.failed).toBe(0);
    const [corrected] = result.remaining;
    expect(corrected.categoryId).toBe('category-2');
    expect(corrected.attempts).toBe(0);
    expect(corrected.lastError).toBeUndefined();

    syncOfflineExpenseDraft.mockResolvedValueOnce('saved');
    await expect(syncOfflineDrafts(USER_ID)).resolves.toMatchObject({ synced: 1, remaining: [] });
    expect(syncOfflineExpenseDraft).toHaveBeenLastCalledWith(USER_ID, expect.objectContaining({
      id: DRAFT.id, categoryId: 'category-2',
    }));
  });

  it('retains UUID conflict evidence from an earlier submission without setting an error on the edit', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    syncOfflineExpenseDraft.mockImplementationOnce(async () => {
      updateOfflineDraft(USER_ID, DRAFT.id, { categoryId: 'category-2' });
      throw new Error('OFFLINE_DRAFT_CONFLICT');
    });
    const { remaining: [corrected] } = await syncOfflineDrafts(USER_ID);
    expect(corrected).toMatchObject({ categoryId: 'category-2', hasConfirmedConflict: true, attempts: 0 });
    expect(corrected.lastError).toBeUndefined();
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
    expect(getOfflineExpenseDiscards(USER_ID)).toEqual([
      expect.objectContaining({ id: DRAFT.id, date: DRAFT.date, categoryId: DRAFT.categoryId }),
    ]);
  });

  it('retains conflict evidence across editing and retries local cleanup without cancelling the expense', async () => {
    enqueueOfflineDrafts(USER_ID, [DRAFT]);
    syncOfflineExpenseDraft.mockRejectedValueOnce(new Error('OFFLINE_DRAFT_CONFLICT'));
    await syncOfflineDrafts(USER_ID);
    const [beforeEdit] = getOfflineDrafts(USER_ID);
    const [edited] = updateOfflineDraft(USER_ID, DRAFT.id, { categoryId: 'category-2' });
    expect(edited.hasConfirmedConflict).toBe(true);
    expect(edited.lastError).toBeUndefined();
    expect(dismissConflictingOfflineDraft(beforeEdit)).toBe(false);

    const write = Storage.prototype.setItem;
    const failWrites = (keyToFail: string) => vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === keyToFail) throw new Error('Storage full');
      write.call(this, key, value);
    });
    const failMarker = failWrites(DISMISSAL_KEY);
    expect(() => dismissConflictingOfflineDraft(edited)).toThrow('Storage full');
    expect(getOfflineDrafts(USER_ID)).toEqual([edited]);
    failMarker.mockRestore();

    const failCleanup = failWrites(QUEUE_KEY);
    expect(dismissConflictingOfflineDraft(edited)).toBe(true);
    expect(JSON.parse(localStorage.getItem(QUEUE_KEY)!)).toHaveLength(1);
    expect(getOfflineDrafts(USER_ID)).toEqual([]);
    expect(getOfflineExpenseDiscards(USER_ID)).toEqual([]);
    const markers = JSON.parse(localStorage.getItem(DISMISSAL_KEY)!);
    expect(getReportDrafts([edited], [], true, markers)).toEqual([]);
    const newer = { ...edited, categoryId: 'category-3', updatedAt: '2099-01-01T00:00:00.000Z' };
    expect(getReportDrafts([newer], [], true, markers)).toEqual([newer]);
    syncOfflineExpenseDraft.mockClear();
    await syncOfflineDrafts(USER_ID);
    expect(syncOfflineExpenseDraft).not.toHaveBeenCalled();

    failCleanup.mockRestore();
    finishOfflineDraftDismissals(USER_ID);
    expect(JSON.parse(localStorage.getItem(QUEUE_KEY)!)).toEqual([]);
    expect(JSON.parse(localStorage.getItem(DISMISSAL_KEY)!)).toEqual([]);
  });

  it('proves a draft was unsent only before its first write and never from a backup', async () => {
    const [draft] = enqueueOfflineDrafts(USER_ID, [{ ...DRAFT, neverSubmitted: true }]);
    mergeRecoveredDrafts(USER_ID, { userId: USER_ID, drafts: [{ ...draft, id: 'restored' }], discards: [] });
    expect(addOfflineExpenseDiscard(USER_ID, 'restored').find(marker => marker.id === 'restored')?.neverSubmitted).toBeUndefined();

    enqueueOfflineDrafts(USER_ID, [{ ...DRAFT, id: 'unsent', neverSubmitted: true }]);
    expect(addOfflineExpenseDiscard(USER_ID, 'unsent').find(marker => marker.id === 'unsent')?.neverSubmitted).toBe(true);

    syncOfflineExpenseDraft.mockImplementationOnce(async () => {
      expect(getOfflineDrafts(USER_ID).find(item => item.id === draft.id)?.neverSubmitted).toBeUndefined();
      throw new TypeError('Failed to fetch');
    });
    await syncOfflineDrafts(USER_ID, { ids: [draft.id] });
    expect(addOfflineExpenseDiscard(USER_ID, draft.id).find(marker => marker.id === draft.id)?.neverSubmitted).toBeUndefined();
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
