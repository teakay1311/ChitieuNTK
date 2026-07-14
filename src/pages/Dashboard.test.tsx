import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from './Dashboard';
import { createExpense, createExpenses } from '../lib/supabase';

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
  deleteExpense: vi.fn(), restoreExpense: vi.fn(), updateExpense: vi.fn(),
  logSupabaseError: vi.fn(),
  isCategorySelectable: () => true,
  subscribeToCategories: (_userId: string, onData: (items: unknown[]) => void) => {
    onData([category, frequentCategory]);
    return vi.fn();
  },
  subscribeToProfile: (_userId: string, onData: (profile: unknown) => void) => {
    onData({ monthlyBudget: 0 });
    return vi.fn();
  },
  subscribeToExpenses: (_userId: string, options: { limit?: number }, onData: (items: unknown[]) => void) => {
    onData(options.limit ? [expense] : historicalExpenses);
    return vi.fn();
  },
}));

describe('Dashboard expense editor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    contexts.offline.drafts = [];
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    vi.mocked(createExpense).mockImplementation(async (_userId, data, id) => ({
      ...expense,
      ...data,
      id: id || 'saved-expense',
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

  it('defaults to the most frequent selectable category from loaded history', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByLabelText('dashboard.categoryLabel')).toHaveValue('category-2');
  });

  it('replaces the optimistic pending row with the saved expense immediately', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('dashboard.amountLabel'), { target: { value: '75000' } });
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveTransaction' }));

    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText('dashboard.syncSaving')).not.toBeInTheDocument());
  });

  it('still attempts to save when navigator.onLine is a false negative', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('dashboard.amountLabel'), { target: { value: '75000' } });
    fireEvent.click(screen.getByRole('button', { name: 'dashboard.saveTransaction' }));

    await waitFor(() => expect(createExpense).toHaveBeenCalledTimes(1));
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
