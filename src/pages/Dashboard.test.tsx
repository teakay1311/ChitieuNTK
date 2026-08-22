import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from './Dashboard';
import { createCategory, createExpenses, getCategorySuggestionV3, saveExpenseV3 } from '../lib/supabase';

const expense = {
  id: 'expense-1',
  amount: 50_000,
  categoryId: 'category-1',
  date: new Date().toISOString().slice(0, 10),
  timestamp: Date.now(),
  note: 'Bữa trưa',
  createdAt: new Date().toISOString(),
};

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
    status: 'synced', drafts: [] as any[], isSyncing: false,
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
vi.mock('../lib/supabase', () => ({
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', GET: 'get' },
  createCategory: vi.fn(), createExpense: vi.fn(), createExpenses: vi.fn(),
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
  logSupabaseError: vi.fn(),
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
  subscribeToExpenses: (_userId: string, options: { limit?: number }, onData: (items: unknown[]) => void) => {
    onData(options.limit ? [expense] : historicalExpenses);
    return vi.fn();
  },
}));

describe('Dashboard expense editor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    contexts.offline.drafts = [];
    contexts.profile = { monthlyBudget: 0 };
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    vi.mocked(saveExpenseV3).mockImplementation(async (data) => ({
      ...expense,
      ...data,
      id: data.id || 'saved-expense',
      userId: 'user-1',
      updatedAt: new Date().toISOString(),
      deletedAt: null,
      pending: false,
    }));
    vi.mocked(createExpenses).mockResolvedValue([]);
    vi.spyOn(window, 'confirm').mockReturnValue(false);
  });

  afterEach(cleanup);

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
