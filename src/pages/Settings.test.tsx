import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from './Settings';
import Papa from 'papaparse';
import { commitExpenseImport, fetchExpenses } from '../lib/supabase';

const contextState = vi.hoisted(() => ({
  auth: { user: { id: 'user-1', email: 'user@example.com' as string | undefined }, logout: vi.fn() },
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
  subscribeToProfile: (_userId: string, onData: (profile: unknown) => void) => { onData({ monthlyBudget: 0 }); return vi.fn(); },
  subscribeToCategories: (_userId: string, onData: (items: unknown[]) => void) => { onData([]); return vi.fn(); },
  subscribeToDeletedExpenses: (_userId: string, onData: (items: unknown[]) => void) => { onData([]); return vi.fn(); },
  createCategory: vi.fn(), deleteExpense: vi.fn(), deleteCategory: vi.fn(), fetchExpenses: vi.fn(),
  isCategoryInUseError: vi.fn(), logSupabaseError: vi.fn(), mergeCategory: vi.fn(), permanentlyDeleteExpense: vi.fn(),
  permanentlyDeleteExpenses: vi.fn(), restoreExpense: vi.fn(), restoreStarterCategories: vi.fn(), runSystemChecks: vi.fn(),
  updateCategoryState: vi.fn(), updateMonthlyBudget: vi.fn(),
}));

describe('Settings CSV import', () => {
  beforeEach(() => {
    localStorage.clear();
    contextState.auth.user.email = 'user@example.com';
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

  afterEach(cleanup);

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
});
