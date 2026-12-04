import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from './Settings';
import Papa from 'papaparse';
import { commitExpenseImport, deleteCategory, fetchCategoryUsage, fetchExpenses, permanentlyDeleteExpenses, updateDefaultExpenseCategory } from '../lib/supabase';

const contextState = vi.hoisted(() => ({
  auth: { user: { id: 'user-1', email: 'user@example.com' as string | undefined }, logout: vi.fn() },
  categories: [] as any[],
  deletedExpenses: [] as any[],
  profile: { monthlyBudget: 0, defaultExpenseCategoryId: null } as Record<string, unknown>,
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => contextState.auth,
}));
vi.mock('../contexts/LanguageContext', () => ({
  useLanguage: () => ({
    t: (key: string, values?: Record<string, string | number>) => {
      if (key === 'settings.demoAccount') return 'Demo account';
      if (key === 'settings.loggedInAs') return `Logged in as ${values?.email}`;
      return key;
    },
  }),
}));
vi.mock('../contexts/ThemeContext', async importOriginal => {
  const original = await importOriginal<typeof import('../contexts/ThemeContext')>();
  return {
    ...original,
    useTheme: () => ({
      theme: 'light', setTheme: vi.fn(), accentColor: '#DF6247', setAccentColor: vi.fn(), actualTheme: 'light',
    }),
  };
});
vi.mock('../contexts/PrivacyContext', () => ({ usePrivacy: () => ({ formatPrivateCurrency: String }) }));
vi.mock('../contexts/UndoContext', () => ({ useUndo: () => ({ registerUndo: vi.fn() }) }));
vi.mock('../contexts/FeedbackContext', () => ({ useFeedback: () => ({ notify: vi.fn() }) }));
vi.mock('../lib/offlineQueue', () => ({
  getOfflineDrafts: () => [],
  OFFLINE_QUEUE_EVENT: 'offline-event',
  replaceOfflineDraftCategory: vi.fn(),
}));
vi.mock('papaparse', () => ({
  default: {
    parse: vi.fn((_file: File, options: { complete: (result: { data: unknown[] }) => void }) => {
      options.complete({ data: [{ Date: '2026-07-01', Amount: '50000', Category: 'Food', Note: 'Lunch' }] });
    }),
    unparse: vi.fn(),
  },
}));
vi.mock('../lib/supabase', () => ({
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', GET: 'get' },
  commitExpenseImport: vi.fn(),
  previewExpenseImport: vi.fn().mockResolvedValue(null),
  fetchCategoryUsage: vi.fn().mockResolvedValue({}),
  isCategorySelectable: () => true,
  subscribeToProfile: (_userId: string, onData: (profile: unknown) => void) => { onData(contextState.profile); return vi.fn(); },
  subscribeToCategories: (_userId: string, onData: (items: unknown[]) => void) => { onData(contextState.categories); return vi.fn(); },
  subscribeToDeletedExpenses: (_userId: string, onData: (items: unknown[]) => void) => { onData(contextState.deletedExpenses); return vi.fn(); },
  createCategory: vi.fn(), deleteExpense: vi.fn(), deleteCategory: vi.fn(), fetchExpenses: vi.fn(),
  isCategoryInUseError: vi.fn(), logSupabaseError: vi.fn(), mergeCategory: vi.fn(), permanentlyDeleteExpense: vi.fn(),
  permanentlyDeleteExpenses: vi.fn(), restoreExpense: vi.fn(), restoreStarterCategories: vi.fn(), runSystemChecks: vi.fn(),
  updateCategoryState: vi.fn(), updateDefaultExpenseCategory: vi.fn(), updateMonthlyBudget: vi.fn(),
  getCategorySuggestionStatusV3: vi.fn().mockResolvedValue({ enabled: false, status: 'disabled', modelVersion: 3 }),
  resetCategorySuggestionsV3: vi.fn(),
}));

describe('Settings CSV import', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    contextState.auth.user.email = 'user@example.com';
    contextState.categories = [];
    contextState.deletedExpenses = [];
    contextState.profile = { monthlyBudget: 0, defaultExpenseCategoryId: null };
    vi.mocked(fetchCategoryUsage).mockClear();
    vi.mocked(fetchCategoryUsage).mockResolvedValue({});
    vi.mocked(commitExpenseImport).mockResolvedValue({
      operationId: 'operation-1', insertedCount: 1, skippedCount: 0, alreadyCompleted: false,
    });
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {
        randomUUID: () => 'operation-1',
        subtle: { digest: async () => new Uint8Array([1, 2, 3]).buffer },
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('keeps the import action keyboard accessible and passes a valid resolution', async () => {
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'settings.data' }));

    const importButton = screen.getByRole('button', { name: 'settings.importCSV' });
    expect(importButton).toBeEnabled();
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();
    fireEvent.change(fileInput as HTMLInputElement, {
      target: { files: [new File(['csv'], 'expenses.csv', { type: 'text/csv' })] },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'settings.importConfirm' }));
    await waitFor(() => expect(commitExpenseImport).toHaveBeenCalledTimes(1));
    expect(vi.mocked(commitExpenseImport).mock.calls[0][4]).toBe('import_all');
  });

  it('labels an anonymous session as a demo account instead of showing undefined', () => {
    contextState.auth.user.email = undefined;
    render(<Settings />);

    expect(screen.getByText('Logged in as Demo account')).toBeInTheDocument();
  });

  it('restores an unsaved budget without the profile subscription overwriting it', async () => {
    const firstRender = render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'settings.finance' }));
    fireEvent.change(screen.getByLabelText('settings.monthlyBudgetLabel'), { target: { value: '123456' } });
    await waitFor(() => expect(sessionStorage.getItem('chi-tieu-ntk-tab-state-v1:user-1:settings')).toContain('123.456'));

    firstRender.unmount();
    render(<Settings />);

    expect(screen.getByLabelText('settings.monthlyBudgetLabel')).toHaveValue('123.456');
  });

  it('saves a selectable cloud default category without changing the monthly budget', async () => {
    contextState.categories = [{ id: 'food', name: 'Food', icon: 'Utensils', color: '#ef4444', hiddenAt: null, archivedAt: null, mergedIntoCategoryId: null }];
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'settings.finance' }));

    const select = await screen.findByLabelText('settings.defaultCategoryLabel');
    expect(select).toHaveValue('');
    fireEvent.change(select, { target: { value: 'food' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'settings.save' })[1]);

    await waitFor(() => expect(updateDefaultExpenseCategory).toHaveBeenCalledWith('user-1', 'food'));
  });

  it('escapes spreadsheet formulas when exporting CSV', async () => {
    const downloadClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.mocked(fetchExpenses).mockResolvedValueOnce([{
      id: 'expense-1', userId: 'user-1', amount: 50000, categoryId: 'category-1',
      date: '2026-07-01', timestamp: 1, note: '=HYPERLINK("https://example.invalid")',
      createdAt: '2026-07-01T00:00:00Z', updatedAt: '2026-07-01T00:00:00Z', deletedAt: null,
    }]);
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'settings.data' }));
    fireEvent.click(screen.getByRole('button', { name: 'settings.exportCSV' }));

    await waitFor(() => expect(Papa.unparse).toHaveBeenCalledWith(
      expect.any(Array),
      { escapeFormulae: true },
    ));
    downloadClick.mockRestore();
  });

  it('refreshes category usage after permanently deleting an expense', async () => {
    contextState.categories = [{ id: 'food', name: 'Food', icon: 'Utensils', color: '#ef4444' }];
    contextState.deletedExpenses = [{ id: 'expense-1', categoryId: 'food', amount: 50000, date: '2026-07-01', note: 'Lunch', deletedAt: '2026-07-02' }];
    vi.mocked(fetchCategoryUsage).mockResolvedValueOnce({ food: 1 }).mockResolvedValue({ food: 0 });
    vi.mocked(permanentlyDeleteExpenses).mockResolvedValue(undefined);
    vi.mocked(fetchExpenses).mockResolvedValueOnce([]);
    vi.stubGlobal('confirm', () => true);

    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'settings.trash' }));
    fireEvent.click(await screen.findByRole('button', { name: 'settings.deleteForever' }));

    await waitFor(() => expect(fetchCategoryUsage).toHaveBeenCalledTimes(2));
  });

  it('removes a deleted category without waiting for a realtime delete event', async () => {
    contextState.categories = [{ id: 'food', name: 'Food', icon: 'Utensils', color: '#ef4444' }];
    vi.mocked(deleteCategory).mockResolvedValue(undefined);
    vi.stubGlobal('confirm', () => true);

    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'settings.categories' }));
    fireEvent.click(screen.getByRole('button', { name: 'common.delete' }));

    await waitFor(() => expect(screen.queryByText('Food')).not.toBeInTheDocument());
  });
});
