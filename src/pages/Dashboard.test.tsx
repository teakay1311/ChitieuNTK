import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { format, startOfMonth, subMonths } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from './Dashboard';
import { createCategory, createExpense, createExpenses, deleteExpense, fetchExpensesByIds, getCategorySuggestionV3, saveExpenseV3, saveExpensesV3, subscribeToExpenses } from '../lib/backend';
import { enqueueOfflineDrafts, getOfflineDrafts, offlineDraftRevision, updateOfflineDraft } from '../lib/offlineQueue';

const expense = {
  id: 'expense-1',
  amount: 50_000,
  categoryId: 'category-1',
  date: format(new Date(), 'yyyy-MM-dd'),
  timestamp: Date.now(),
  note: 'Bữa trưa',
  createdAt: new Date().toISOString(),
};

const savedResult = (record: any, created = true) => ({ records: [record], createdIds: created ? [record.id] : [] });

const category = {
  id: 'category-1',
  name: 'Ăn uống',
  icon: 'Utensils',
  color: '#ef4444',
  suggestionIntent: 'food_drink',
  hiddenAt: null,
  archivedAt: null,
  mergedIntoCategoryId: null,
};

const frequentCategory = {
  ...category,
  id: 'category-2',
  name: 'Di chuyển',
  icon: 'Car',
};

const historicalExpenses = [
  expense,
  { ...expense, id: 'expense-2', categoryId: 'category-2', timestamp: Date.now() - 1 },
  { ...expense, id: 'expense-3', categoryId: 'category-2', timestamp: Date.now() },
];

const contexts = vi.hoisted(() => ({
  auth: { user: { id: 'user-1' } },
  profile: { monthlyBudget: 0 } as Record<string, unknown>,
  language: { language: 'vi', t: (key: string) => key },
  privacy: { formatPrivateCurrency: String },
  undo: { registerUndo: vi.fn() },
  feedback: { notify: vi.fn() },
  offline: {
    status: 'synced', drafts: [] as any[], isSyncing: false, knownOffline: false,
    queueDrafts: vi.fn(), syncNow: vi.fn(), retryDraft: vi.fn(),
    discardDraft: vi.fn(), updateDraft: vi.fn(),
  },
}));

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => contexts.auth }));
vi.mock('../contexts/LanguageContext', () => ({ useLanguage: () => contexts.language }));
vi.mock('../contexts/PrivacyContext', () => ({ usePrivacy: () => contexts.privacy }));
vi.mock('../contexts/UndoContext', () => ({ useUndo: () => contexts.undo }));
vi.mock('../contexts/FeedbackContext', () => ({ useFeedback: () => contexts.feedback }));
vi.mock('../contexts/OfflineSyncContext', () => ({
  useOfflineSync: () => contexts.offline,
}));
vi.mock('../lib/backend', () => ({
  ExpenseConfirmationError: class extends Error {},
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', GET: 'get' },
  createCategory: vi.fn(), createExpense: vi.fn(), createExpenses: vi.fn(),
  fetchExpensesByIds: vi.fn(),
  saveExpenseV2: vi.fn(), saveExpensesV2: vi.fn(), initializeCategorySuggestionsV2: vi.fn(),
  getCategorySuggestionStatusV3: vi.fn().mockResolvedValue({ enabled: true, status: 'ready', modelVersion: 3 }),
  initializeCategorySuggestionsV3: vi.fn().mockResolvedValue({ status: 'ready', modelVersion: 3 }),
  getCategorySuggestionV3: vi.fn(async (note: string) => ({
    status: 'ready', proposalId: note ? 'proposal-1' : undefined,
    confidence: note ? 'high' : 'none',
    candidates: note ? [{ categoryId: 'category-1', score: 65, source: 'catalog', reasonKey: 'categorySuggestions.reason.catalog' }] : [], modelVersion: 3,
  })),
  saveExpenseV3: vi.fn(async (data: any) => ({ ...expense, ...data, id: data.expenseId || 'saved-expense', userId: 'user-1', updatedAt: new Date().toISOString(), deletedAt: null, pending: false })),
  saveExpensesV3: vi.fn().mockResolvedValue([]),
  fetchCategorySuggestionEvidence: vi.fn().mockResolvedValue([]),
  deleteExpense: vi.fn(), restoreExpense: vi.fn(), updateExpense: vi.fn(),
  logBackendError: vi.fn(),
  isCategorySelectable: () => true,
  subscribeToCategories: (_userId: string, onData: (items: unknown[]) => void) => {
    onData([category, frequentCategory]);
    return vi.fn();
  },
  subscribeToProfile: (_userId: string, onData: (profile: unknown) => void) => {
    onData(contexts.profile);
    return vi.fn();
  },
  subscribeToCategorySuggestionAliases: (_userId: string, onData: (items: unknown[]) => void) => {
    onData([]);
    return vi.fn();
  },
  subscribeToCategorySuggestionStats: () => vi.fn(),
  subscribeToExpenses: vi.fn((_userId: string, options: { limit?: number }, onData: (items: unknown[]) => void) => {
    onData(options.limit ? [expense] : historicalExpenses);
    return vi.fn();
  }),
}));

describe('Dashboard expense editor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    contexts.offline.drafts = [];
    contexts.offline.knownOffline = false;
    contexts.offline.queueDrafts.mockReset();
    contexts.profile = { monthlyBudget: 0 };
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    vi.mocked(saveExpenseV3).mockImplementation(async (data) => savedResult({
      ...expense,
      ...data,
      id: data.id || 'saved-expense',
      userId: 'user-1',
      updatedAt: new Date().toISOString(),
      deletedAt: null,
      pending: false,
    }));
    vi.mocked(createExpenses).mockResolvedValue([]);
    vi.mocked(createExpense).mockReset();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
  });

  afterEach(cleanup);

  it.each(['save', 'server-confirmed', 'server-moved', 'rejected'] as const)(
    'reconciles a previous-month expense while a save is in flight (%s)',
    async outcome => {
      let finish!: (error?: Error) => void;
      const hold = (input: Parameters<typeof createExpense>[1], id: string) =>
        new Promise<Awaited<ReturnType<typeof createExpense>>>((resolve, reject) => {
          finish = error => error ? reject(error) : resolve({
            ...expense, ...input, id, updatedAt: expense.createdAt, userId: 'user-1', deletedAt: null,
          });
        });
      vi.mocked(createExpense).mockImplementation((_userId, input, id) => hold(input, id!));
      vi.mocked(saveExpenseV3).mockImplementation(input => hold(input, input.id).then(record => savedResult(record)));
      render(<MemoryRouter><Dashboard /></MemoryRouter>);
      const comparison = screen.getByText('dashboard.monthComparisonTitle').parentElement!;
      const date = format(startOfMonth(subMonths(new Date(), 1)), 'yyyy-MM-dd');
      fireEvent.change(screen.getByLabelText('dashboard.amountLabel'), { target: { value: '42000' } });
      fireEvent.change(screen.getByLabelText('dashboard.categoryLabel'), { target: { value: category.id } });
      fireEvent.change(document.querySelector('#quick-entry-date')!, { target: { value: date } });
      fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveTransaction' }));
      await waitFor(() => expect(finish).toBeTypeOf('function'));
      expect(comparison).toHaveTextContent('dashboard.monthComparisonUp');

      const refreshHistory = vi.mocked(subscribeToExpenses).mock.calls.find(([, options]) => !options.limit)![2];
      const standard = vi.mocked(createExpense).mock.calls[0];
      const input = standard ? { ...standard[1], id: standard[2]! } : vi.mocked(saveExpenseV3).mock.calls[0][0];
      const confirmed = { ...expense, ...input, updatedAt: expense.createdAt, userId: 'user-1', deletedAt: null };
      const confirmInHistory = outcome === 'server-confirmed' || outcome === 'server-moved';
      await act(async () => {
        refreshHistory([{
          ...expense, updatedAt: expense.createdAt, userId: 'user-1', deletedAt: null,
        }, ...(confirmInHistory ? [{ ...confirmed, date: outcome === 'server-moved' ? expense.date : date }] : [])]);
      });
      expect(comparison).toHaveTextContent(outcome === 'server-moved'
        ? 'dashboard.monthComparisonPreviousEmpty' : 'dashboard.monthComparisonUp');
      if (outcome !== 'server-moved') expect(comparison).toHaveTextContent('8000');
      await act(async () => { finish(outcome === 'rejected' ? new Error('Rejected') : undefined); });
      if (outcome === 'rejected') expect(comparison).toHaveTextContent('dashboard.monthComparisonPreviousEmpty');
    },
  );

  it('refreshes expenses once for a local dismissal and keeps confirmed rows and newer drafts', async () => {
    const subscription = vi.mocked(subscribeToExpenses);
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const recent = screen.getByRole('heading', { name: 'dashboard.recentTransactions' }).parentElement!.parentElement!;
    expect(within(recent).getByText(expense.note)).toBeInTheDocument();
    expect(subscription).toHaveBeenCalledTimes(2);
    const marker = { id: expense.id, userId: 'user-1', revision: 'dismissed-revision', createdAt: expense.createdAt, updatedAt: expense.createdAt };
    const emit = (value: typeof marker) => window.dispatchEvent(new StorageEvent('storage', {
      key: 'chi-tieu-ntk-offline-expense-dismissals-v1',
      newValue: JSON.stringify([value]),
    }));
    const [draft] = enqueueOfflineDrafts('user-1', [{ ...expense, id: 'edited-draft' }]);
    const [newer] = updateOfflineDraft('user-1', draft.id, { amount: 85_000 });
    await act(async () => {
      emit({ ...marker, userId: 'user-2' });
      emit({ ...marker, id: draft.id, revision: offlineDraftRevision(draft) });
    });
    expect(subscription).toHaveBeenCalledTimes(2);
    expect(getOfflineDrafts('user-1')).toEqual([newer]);

    await subscription.withImplementation(() => vi.fn(), async () => {
      await act(async () => { emit(marker); });
      await act(async () => { emit(marker); });
      expect(subscription).toHaveBeenCalledTimes(4);
      expect(within(recent).getByText(expense.note)).toBeInTheDocument();
    });
  });

  it('keeps the editor open when deletion is cancelled', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'common.edit' }));

    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('dashboard.noteLabel'), { target: { value: 'Nội dung chưa lưu' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'dashboard.deleteAction' }));

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(screen.getByDisplayValue('Nội dung chưa lưu')).toBeInTheDocument();
  });

  it('starts a new transaction with no selected category', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByLabelText('dashboard.categoryLabel')).toHaveValue('');
  });

  it('preselects the cloud default again after a single transaction saves', async () => {
    contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
    render(<MemoryRouter><Dashboard /></MemoryRouter>);

    const select = await screen.findByLabelText('dashboard.categoryLabel');
    expect(select).toHaveValue('category-1');
    fireEvent.change(screen.getByLabelText('dashboard.amountLabel'), { target: { value: '75000' } });
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveTransaction' }));

    await waitFor(() => expect(saveExpenseV3).toHaveBeenCalledTimes(1));
    expect(select).toHaveValue('category-1');
  });

  it('keeps an offline entry editable when the queue is full and reuses its ID on retry', async () => {
    contexts.offline.knownOffline = true;
    contexts.offline.queueDrafts.mockImplementationOnce(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);

    const amount = screen.getByLabelText('dashboard.amountLabel');
    const note = screen.getByLabelText('dashboard.noteLabel');
    const category = await screen.findByLabelText('dashboard.categoryLabel');
    const date = document.querySelector<HTMLInputElement>('#quick-entry-date')!;
    const save = screen.getByRole('button', { name: 'dashboard.saveTransaction' });
    const originalDate = date.value;
    fireEvent.change(amount, { target: { value: '76k' } });
    fireEvent.change(note, { target: { value: 'Keep this note' } });
    fireEvent.change(category, { target: { value: 'category-2' } });
    fireEvent.click(save);

    expect(contexts.feedback.notify).toHaveBeenCalledWith('common.error', 'error');
    expect(contexts.undo.registerUndo).not.toHaveBeenCalled();
    expect(amount).not.toHaveValue('');
    expect(note).toHaveValue('Keep this note');
    expect(category).toHaveValue('category-2');
    expect(date).toHaveValue(originalDate);
    fireEvent.click(save);

    const [first, second] = contexts.offline.queueDrafts.mock.calls;
    expect(second).toEqual(first);
    expect(first[0][0]).toMatchObject({ amount: 76000, note: 'Keep this note', categoryId: 'category-2', date: originalDate });
    expect(contexts.undo.registerUndo).toHaveBeenCalledTimes(1);
    expect(amount).toHaveValue('');
    expect(note).toHaveValue('');
  });

  it('reconciles a lost response by the original ID and preserves a new entry on a delayed success', async () => {
    contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
    vi.mocked(saveExpenseV3).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.mocked(fetchExpensesByIds).mockResolvedValueOnce([]);
    contexts.offline.queueDrafts.mockImplementationOnce(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const note = screen.getByLabelText('dashboard.noteLabel');
    const amount = screen.getByLabelText('dashboard.amountLabel');
    const save = screen.getByRole('button', { name: 'dashboard.saveTransaction' });
    await waitFor(() => expect(screen.getByLabelText('dashboard.categoryLabel')).toHaveValue('category-1'));
    fireEvent.change(amount, { target: { value: '76k' } });
    fireEvent.change(note, { target: { value: 'First expense' } });
    fireEvent.click(save);
    await waitFor(() => expect(contexts.feedback.notify).toHaveBeenCalledWith('common.error', 'error'));

    const first = vi.mocked(saveExpenseV3).mock.calls[0][0];
    expect(fetchExpensesByIds).toHaveBeenCalledWith('user-1', [first.id]);
    expect(note).toHaveValue('First expense');
    let finishSave!: () => void;
    vi.mocked(fetchExpensesByIds).mockResolvedValueOnce([]);
    vi.mocked(saveExpenseV3).mockImplementationOnce(data => new Promise(resolve => {
      finishSave = () => resolve(savedResult({ ...expense, ...data, userId: 'user-1', updatedAt: expense.createdAt, deletedAt: null }));
    }));
    fireEvent.click(save);
    await waitFor(() => expect(saveExpenseV3).toHaveBeenCalledTimes(2));
    expect(saveExpenseV3).toHaveBeenLastCalledWith(expect.objectContaining({ id: first.id }), null);
    expect(screen.getByRole('button', { name: 'dashboard.addToBatch' })).toBeDisabled();
    fireEvent.change(amount, { target: { value: '92k' } });
    fireEvent.change(note, { target: { value: 'Next expense' } });
    await act(async () => { finishSave(); });
    expect(note).toHaveValue('Next expense');
    expect(amount).not.toHaveValue('');
    expect(contexts.undo.registerUndo).toHaveBeenCalledTimes(1);
  });

  it('checks the original UUID before retrying an edited quick entry after a server error', async () => {
    contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
    vi.mocked(saveExpenseV3).mockRejectedValueOnce({ status: 500, code: 'INTERNAL_ERROR', message: 'INTERNAL_ERROR' });
    vi.mocked(fetchExpensesByIds).mockRejectedValueOnce(new Error('Unavailable'));
    contexts.offline.queueDrafts.mockImplementationOnce(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const amount = screen.getByLabelText('dashboard.amountLabel');
    const save = screen.getByRole('button', { name: 'dashboard.saveTransaction' });
    await waitFor(() => expect(screen.getByLabelText('dashboard.categoryLabel')).toHaveValue('category-1'));
    fireEvent.change(amount, { target: { value: '92k' } });
    fireEvent.click(save);
    await waitFor(() => expect(contexts.feedback.notify).toHaveBeenCalledWith('common.error', 'error'));

    const first = vi.mocked(saveExpenseV3).mock.calls[0][0];
    fireEvent.change(amount, { target: { value: '95k' } });
    vi.mocked(fetchExpensesByIds).mockRejectedValueOnce(new Error('Still unavailable'));
    fireEvent.click(save);
    await waitFor(() => expect(contexts.feedback.notify).toHaveBeenCalledWith('dashboard.quickRetryOnline', 'error'));
    expect(contexts.offline.queueDrafts).toHaveBeenCalledTimes(1);
    expect(amount).toHaveValue('95k');

    vi.mocked(fetchExpensesByIds).mockResolvedValueOnce([{ ...expense, ...first, userId: 'user-1', updatedAt: expense.createdAt, deletedAt: null }]);
    fireEvent.click(save);
    await waitFor(() => expect(contexts.feedback.notify).toHaveBeenCalledWith('dashboard.quickSaveConflict', 'error'));

    expect(fetchExpensesByIds).toHaveBeenLastCalledWith('user-1', [first.id]);
    expect(saveExpenseV3).toHaveBeenCalledTimes(1);
    expect(amount).toHaveValue('95k');
    expect(contexts.undo.registerUndo).not.toHaveBeenCalled();
  });

  it('keeps a tombstone-only quick entry and its UUID on repeated cancellation', async () => {
    contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
    vi.mocked(saveExpenseV3).mockRejectedValue({status:400,code:'P0001',message:'EXPENSE_CANCELLED'});
    vi.mocked(fetchExpensesByIds).mockResolvedValue([]);
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await waitFor(() => expect(screen.getByLabelText('dashboard.categoryLabel')).toHaveValue('category-1'));
    fireEvent.change(screen.getByLabelText('dashboard.amountLabel'), {target:{value:'42000'}});
    const save=screen.getByRole('button',{name:'dashboard.saveTransaction'});
    fireEvent.click(save);
    await waitFor(() => expect(contexts.feedback.notify).toHaveBeenCalledWith('dashboard.quickSaveCancelled','error'));
    const original=vi.mocked(saveExpenseV3).mock.calls[0][0].id;
    fireEvent.click(save);
    await waitFor(() => expect(saveExpenseV3).toHaveBeenCalledTimes(2));
    expect(vi.mocked(saveExpenseV3).mock.calls[1][0].id).toBe(original);
    expect(screen.getByLabelText('dashboard.amountLabel')).not.toHaveValue('');
    expect(contexts.undo.registerUndo).not.toHaveBeenCalled();
  });

  it('confirms an existing active retry without adding a new undo', async () => {
    contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
    vi.mocked(saveExpenseV3).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.mocked(fetchExpensesByIds).mockResolvedValueOnce([]);
    contexts.offline.queueDrafts.mockImplementationOnce(() => { throw new DOMException('Full','QuotaExceededError'); });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await waitFor(() => expect(screen.getByLabelText('dashboard.categoryLabel')).toHaveValue('category-1'));
    fireEvent.change(screen.getByLabelText('dashboard.amountLabel'), {target:{value:'42000'}});
    const save=screen.getByRole('button',{name:'dashboard.saveTransaction'});
    fireEvent.click(save);
    await waitFor(() => expect(contexts.feedback.notify).toHaveBeenCalledWith('common.error','error'));
    const input=vi.mocked(saveExpenseV3).mock.calls[0][0];
    vi.mocked(fetchExpensesByIds).mockResolvedValueOnce([{...expense,...input,userId:'user-1',updatedAt:expense.createdAt,deletedAt:null}]);
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByLabelText('dashboard.amountLabel')).toHaveValue(''));
    expect(saveExpenseV3).toHaveBeenCalledTimes(1);
    expect(contexts.undo.registerUndo).not.toHaveBeenCalled();
  });

  it.each(['clear-same', 'clear-different', 'paste', 'edit-same-entry'] as const)(
    'keeps a delayed empty lookup owned by its original entry (%s)', async action => {
      contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
      const id = 'uncertain-original';
      const date = format(new Date(), 'yyyy-MM-dd');
      const note = 'Original 42k';
      const tabKey = 'chi-tieu-ntk-tab-state-v1:user-1:dashboard';
      sessionStorage.setItem(tabKey, JSON.stringify({ amountStr: '42000', note, date,
        quickSaveAttempt: { id, key: JSON.stringify(['user-1', 42000, note, 'category-1', date]), submitted: true } }));
      let finishLookup!: () => void;
      let finishSave!: () => void;
      vi.mocked(fetchExpensesByIds).mockImplementationOnce(() => new Promise(resolve => { finishLookup = () => resolve([]); }));
      vi.mocked(saveExpenseV3).mockImplementationOnce(input => new Promise(resolve => {
        finishSave = () => resolve(savedResult({ ...expense, ...input, userId: 'user-1', updatedAt: expense.createdAt, deletedAt: null }));
      }));
      render(<MemoryRouter><Dashboard /></MemoryRouter>);
      await waitFor(() => expect(screen.getByLabelText('dashboard.categoryLabel')).toHaveValue('category-1'));
      const amount = screen.getByLabelText('dashboard.amountLabel');
      const save = screen.getByRole('button', { name: 'dashboard.saveTransaction' });
      const state = () => JSON.parse(sessionStorage.getItem(tabKey)!);
      fireEvent.click(save);
      await waitFor(() => expect(finishLookup).toBeTypeOf('function'));
      if (action.startsWith('clear-')) {
        fireEvent.keyDown(amount, { key: 'Backspace', ctrlKey: true });
        fireEvent.change(amount, { target: { value: action === 'clear-same' ? '42000' : '85000' } });
        fireEvent.change(screen.getByLabelText('dashboard.noteLabel'), { target: { value: note } });
      } else if (action === 'paste') {
        fireEvent.paste(screen.getByLabelText('dashboard.noteLabel'), { clipboardData: { getData: () => '31k Cafe\n57k Taxi' } });
      } else {
        fireEvent.change(amount, { target: { value: '85000' } });
        fireEvent.change(amount, { target: { value: '42000' } });
      }
      const sameEntry = action === 'edit-same-entry';
      expect(state().quickSaveAttempt?.id ?? null).toBe(sameEntry ? id : null);
      await act(async () => finishLookup());
      await waitFor(() => expect(finishSave).toBeTypeOf('function'));
      expect(saveExpenseV3).toHaveBeenLastCalledWith(expect.objectContaining({ id }), null);
      // Check while POST is held: an ownership guard must not depend on completion cleanup.
      expect(state().quickSaveAttempt?.id ?? null).toBe(sameEntry ? id : null);
      await act(async () => finishSave());
      expect(contexts.undo.registerUndo).toHaveBeenCalledTimes(1);
      if (action === 'paste') expect(state().queuedExpenses).toHaveLength(2);
      else {
        expect(amount).toHaveValue(action === 'clear-different' ? '85000' : '42000');
        if (action.startsWith('clear-')) {
          fireEvent.click(save);
          await waitFor(() => expect(saveExpenseV3).toHaveBeenCalledTimes(2));
          expect(vi.mocked(saveExpenseV3).mock.calls[1][0].id).not.toBe(id);
          await waitFor(() => expect(amount).toHaveValue(''));
        }
      }
    },
  );

  it('keeps the failed second chunk without undoing the first 100 committed rows', async () => {
    const queued=Array.from({length:120},(_,i)=>({...expense,id:'batch-'+i,note:'batch '+i}));
    sessionStorage.setItem('chi-tieu-ntk-tab-state-v1:user-1:dashboard',JSON.stringify({queuedExpenses:queued}));
    vi.mocked(saveExpensesV3).mockImplementationOnce(async items=>({records:items.map(item=>({...expense,...item,userId:'user-1',updatedAt:expense.createdAt,deletedAt:null})),createdIds:items.map(item=>item.id)}))
      .mockRejectedValueOnce({status:400,code:'P0001',message:'EXPENSE_CANCELLED'});
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole('button',{name:'dashboard.saveBatch'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'dashboard.saveBatch'}));
    await waitFor(() => expect(contexts.feedback.notify).toHaveBeenCalledWith('dashboard.batchPartial','error'));
    expect(saveExpensesV3).toHaveBeenCalledTimes(2);
    expect(vi.mocked(saveExpensesV3).mock.calls.map(([items])=>items.length)).toEqual([100,20]);
    const stored=JSON.parse(sessionStorage.getItem('chi-tieu-ntk-tab-state-v1:user-1:dashboard')!);
    expect(stored.queuedExpenses.map((x:any)=>x.id)).toEqual(queued.slice(100).map(x=>x.id));
    expect(contexts.undo.registerUndo).toHaveBeenCalledTimes(1);
  });

  it('ignores a save response after unmount', async () => {
    contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
    let finish!:()=>void;
    vi.mocked(saveExpenseV3).mockImplementationOnce(input=>new Promise(resolve=>{finish=()=>resolve(savedResult({...expense,...input,userId:'user-1',updatedAt:expense.createdAt,deletedAt:null}));}));
    const view=render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await waitFor(() => expect(screen.getByLabelText('dashboard.categoryLabel')).toHaveValue('category-1'));
    fireEvent.change(screen.getByLabelText('dashboard.amountLabel'),{target:{value:'42k'}});
    fireEvent.click(screen.getByRole('button',{name:'dashboard.saveTransaction'}));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    view.unmount(); await act(async()=>finish());
    expect(contexts.undo.registerUndo).not.toHaveBeenCalled();
  });

  it('REVIEW confirms an already submitted batch retry without creating another undo', async () => {
    const queued={...expense,id:'already-saved-batch',note:'batch retry'};
    const key=JSON.stringify(['user-1',queued.amount,queued.note,queued.categoryId,queued.date]);
    sessionStorage.setItem('chi-tieu-ntk-tab-state-v1:user-1:dashboard',JSON.stringify({queuedExpenses:[{...queued,submittedKey:key}]}));
    vi.mocked(saveExpensesV3).mockResolvedValueOnce(savedResult({...queued,userId:'user-1',updatedAt:expense.createdAt,deletedAt:null},false));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole('button',{name:'dashboard.saveBatch'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'dashboard.saveBatch'}));
    await waitFor(() => expect(saveExpensesV3).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('button',{name:'dashboard.saveBatch'})).toBeNull());
    expect(contexts.undo.registerUndo).not.toHaveBeenCalled();
  });

  it('REVIEW keeps the UUID for newer form edits when an older saved record is confirmed deleted', async () => {
    contexts.profile={monthlyBudget:0,defaultExpenseCategoryId:'category-1'};
    let finish!:()=>void;
    vi.mocked(saveExpenseV3).mockImplementationOnce(input=>new Promise(resolve=>{finish=()=>resolve(savedResult({...expense,...input,userId:'user-1',updatedAt:expense.createdAt,deletedAt:expense.createdAt},false));}));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await waitFor(()=>expect(screen.getByLabelText('dashboard.categoryLabel')).toHaveValue('category-1'));
    fireEvent.change(screen.getByLabelText('dashboard.amountLabel'),{target:{value:'42000'}});
    fireEvent.click(screen.getByRole('button',{name:'dashboard.saveTransaction'}));
    await waitFor(()=>expect(finish).toBeTypeOf('function'));
    const first=vi.mocked(saveExpenseV3).mock.calls[0][0];
    fireEvent.change(screen.getByLabelText('dashboard.amountLabel'),{target:{value:'85000'}});
    await act(async()=>finish());
    expect(screen.getByLabelText('dashboard.amountLabel')).toHaveValue('85000');
    fireEvent.click(screen.getByRole('button',{name:'dashboard.saveTransaction'}));
    await waitFor(()=>expect(saveExpenseV3).toHaveBeenCalledTimes(2));
    expect(vi.mocked(saveExpenseV3).mock.calls[1][0].id).toBe(first.id);
  });

  it.each(['changed-back', 'cleared', 'pasted'] as const)('owns delayed deleted cleanup by revision/entry (%s)', async action => {
    contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
    vi.mocked(fetchExpensesByIds).mockResolvedValue([]);
    let finish!: () => void;
    vi.mocked(saveExpenseV3).mockImplementationOnce(input => new Promise(resolve => {
      finish = () => resolve(savedResult({ ...expense, ...input, userId: 'user-1', updatedAt: expense.createdAt, deletedAt: expense.createdAt }, false));
    }));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await waitFor(() => expect(screen.getByLabelText('dashboard.categoryLabel')).toHaveValue('category-1'));
    const amount = screen.getByLabelText('dashboard.amountLabel');
    fireEvent.change(amount, { target: { value: '42000' } });
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveTransaction' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    const original = vi.mocked(saveExpenseV3).mock.calls[0][0].id;
    if (action === 'changed-back') {
      fireEvent.change(amount, { target: { value: '85000' } });
      fireEvent.change(amount, { target: { value: '42000' } });
    } else if (action === 'cleared') {
      fireEvent.keyDown(amount, { key: 'Backspace', ctrlKey: true });
      fireEvent.change(amount, { target: { value: '85000' } });
    } else {
      fireEvent.paste(screen.getByLabelText('dashboard.noteLabel'), { clipboardData: { getData: () => '31k Cafe\n57k Taxi' } });
    }
    await act(async () => finish());
    const stored = JSON.parse(sessionStorage.getItem('chi-tieu-ntk-tab-state-v1:user-1:dashboard')!);
    if (action === 'changed-back') {
      expect(amount).toHaveValue('42000');
      expect(stored.quickSaveAttempt.id).toBe(original);
    } else {
      expect(stored.quickSaveAttempt).toBeNull();
      if (action === 'cleared') expect(amount).toHaveValue('85000');
      else expect(stored.queuedExpenses).toHaveLength(2);
    }
    expect(contexts.undo.registerUndo).not.toHaveBeenCalled();
  });

  it.each([[], null, ['new-batch']] as const)('uses only receipt-created IDs for batch Undo (%j)', async createdIds => {
    const queued = ['old-batch', 'new-batch'].map(id => ({ ...expense, id, note: id }));
    sessionStorage.setItem('chi-tieu-ntk-tab-state-v1:user-1:dashboard', JSON.stringify({ queuedExpenses: queued }));
    vi.mocked(saveExpensesV3).mockResolvedValueOnce({
      records: queued.map(item => ({ ...item, userId: 'user-1', updatedAt: expense.createdAt, deletedAt: null })),
      createdIds: createdIds ? [...createdIds] : null,
    });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'dashboard.saveBatch' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveBatch' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'dashboard.saveBatch' })).toBeNull());
    if (createdIds?.length) {
      expect(contexts.undo.registerUndo).toHaveBeenCalledTimes(1);
      await contexts.undo.registerUndo.mock.calls[0][0].undo();
      expect(deleteExpense).toHaveBeenCalledExactlyOnceWith('user-1', 'new-batch');
    } else expect(contexts.undo.registerUndo).not.toHaveBeenCalled();
  });

  it('changes category only after the user clicks a V2 suggestion chip', async () => {
    contexts.profile = {
      monthlyBudget: 0,
      categorySuggestionsV2Enabled: true,
      categorySuggestionsV2InitializedAt: new Date().toISOString(),
    };
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const select = await screen.findByLabelText('dashboard.categoryLabel');
    expect(select).toHaveValue('');
    fireEvent.change(screen.getByLabelText('dashboard.noteLabel'), { target: { value: 'Highlands Coffee' } });

    const suggestion = await screen.findByRole('button', { name: /dashboard\.noteCategorySuggestion/ });
    expect(select).toHaveValue('');
    fireEvent.click(suggestion);
    expect(select).toHaveValue('category-1');
  });

  it('does not send a V3 proposal when a matching default was not explicitly chosen', async () => {
    contexts.profile = { monthlyBudget: 0, defaultExpenseCategoryId: 'category-1' };
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const select = await screen.findByLabelText('dashboard.categoryLabel');
    expect(select).toHaveValue('category-1');
    fireEvent.change(screen.getByLabelText('dashboard.noteLabel'), { target: { value: 'Highlands Coffee' } });
    await waitFor(() => expect(getCategorySuggestionV3).toHaveBeenCalledWith('Highlands Coffee'));
    fireEvent.change(screen.getByLabelText('dashboard.amountLabel'), { target: { value: '75000' } });
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveTransaction' }));

    await waitFor(() => expect(saveExpenseV3).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveExpenseV3).mock.calls[0][1]).toBeNull();
  });

  it('matches the mobile date-field height without changing category selection', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const select = await screen.findByLabelText('dashboard.categoryLabel');

    expect(select).toHaveClass('h-[50px]', 'min-h-[50px]', 'w-full', 'appearance-none', 'pr-12', 'text-base', 'sm:h-auto', 'sm:min-h-11', 'sm:appearance-auto');
    expect(select.parentElement?.querySelector('[aria-hidden="true"]')).toHaveClass('pointer-events-none', 'sm:hidden');
    fireEvent.change(select, { target: { value: 'category-1' } });
    expect(select).toHaveValue('category-1');
  });

  it('does not restore a category into a new transaction form', async () => {
    sessionStorage.setItem('chi-tieu-ntk-tab-state-v1:user-1:dashboard', JSON.stringify({ selectedCategory: 'removed-category' }));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);

    expect(await screen.findByLabelText('dashboard.categoryLabel')).toHaveValue('');
  });

  it('provides touch-friendly save and cancel controls for quick category creation', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'dashboard.newCategory' }));

    const input = screen.getByLabelText('dashboard.categoryName');
    expect(input).toHaveClass('min-h-12', 'text-base');
    expect(screen.getByRole('button', { name: 'settings.saveCategory' })).toHaveClass('size-12');
    expect(screen.getByRole('button', { name: 'common.cancel' })).toHaveClass('size-12');

    fireEvent.change(input, { target: { value: 'Danh mục mới' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
    expect(screen.queryByLabelText('dashboard.categoryName')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'dashboard.newCategory' }));
    fireEvent.change(screen.getByLabelText('dashboard.categoryName'), { target: { value: 'Danh mục khác' } });
    fireEvent.keyDown(screen.getByLabelText('dashboard.categoryName'), { key: 'Escape' });
    expect(screen.queryByLabelText('dashboard.categoryName')).not.toBeInTheDocument();
  });

  it('keeps the category name available when creation fails', async () => {
    vi.mocked(createCategory).mockRejectedValueOnce(new Error('network'));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'dashboard.newCategory' }));
    fireEvent.change(screen.getByLabelText('dashboard.categoryName'), { target: { value: 'Chưa lưu' } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.saveCategory' }));

    await waitFor(() => expect(createCategory).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('dashboard.categoryName')).toHaveValue('Chưa lưu');
  });

  it('restores an unfinished quick entry after the page remounts', async () => {
    const firstRender = render(<MemoryRouter><Dashboard /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('dashboard.amountLabel'), { target: { value: '125k' } });
    fireEvent.change(screen.getByLabelText('dashboard.noteLabel'), { target: { value: 'Cà phê với khách' } });

    await waitFor(() => expect(sessionStorage.getItem('chi-tieu-ntk-tab-state-v1:user-1:dashboard')).toContain('125k'));
    firstRender.unmount();
    render(<MemoryRouter><Dashboard /></MemoryRouter>);

    expect(await screen.findByLabelText('dashboard.amountLabel')).toHaveValue('125k');
    expect(screen.getByLabelText('dashboard.noteLabel')).toHaveValue('Cà phê với khách');
  });

  it('replaces the optimistic pending row with the saved expense immediately', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByRole('status')).toHaveTextContent('dashboard.syncSynced');
    fireEvent.change(await screen.findByLabelText('dashboard.amountLabel'), { target: { value: '75000' } });
    fireEvent.change(screen.getByLabelText('dashboard.categoryLabel'), { target: { value: 'category-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveTransaction' }));

    await waitFor(() => expect(saveExpenseV3).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText('dashboard.syncSaving')).not.toBeInTheDocument());
  });

  it('still attempts to save when navigator.onLine is a false negative', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('dashboard.amountLabel'), { target: { value: '75000' } });
    fireEvent.change(screen.getByLabelText('dashboard.categoryLabel'), { target: { value: 'category-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveTransaction' }));

    await waitFor(() => expect(saveExpenseV3).toHaveBeenCalledTimes(1));
    expect(contexts.offline.queueDrafts).not.toHaveBeenCalled();
  });

  it('links a persisted offline draft into monthly totals without exposing server edit actions', async () => {
    contexts.offline.drafts = [{
      id: 'offline-draft-1',
      userId: 'user-1',
      amount: 25_000,
      categoryId: 'category-1',
      date: new Date().toISOString().slice(0, 10),
      timestamp: Date.now() + 1,
      note: 'Khoản chờ từ phiên trước',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      attempts: 0,
    }];

    render(<MemoryRouter><Dashboard /></MemoryRouter>);

    expect((await screen.findAllByText('175000')).length).toBeGreaterThan(0);
    const transactionSummary = screen.getByText('dashboard.transactions').parentElement;
    expect(transactionSummary).not.toBeNull();
    expect(within(transactionSummary as HTMLElement).getByText('4')).toBeInTheDocument();
    expect(screen.getByText('Khoản chờ từ phiên trước')).toBeInTheDocument();
    const openDraft = screen.getByRole('link', { name: 'reports.openPendingDraft' });
    const transactionRow = openDraft.closest('.group');
    expect(transactionRow).not.toBeNull();
    expect(within(transactionRow as HTMLElement).queryByRole('button', { name: 'common.edit' })).not.toBeInTheDocument();
    expect(within(transactionRow as HTMLElement).queryByRole('button', { name: 'common.delete' })).not.toBeInTheDocument();
  });
});
