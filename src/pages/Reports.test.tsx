import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { format, startOfMonth } from 'date-fns';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Reports } from './Reports';

const state = vi.hoisted(() => ({ user: { id: 'user-1' }, expenses: [] as any[], drafts: [] as any[] }));

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('../contexts/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string, values?: Record<string, string | number>) => {
      const labels: Record<string, string> = {
        'common.edit': 'Edit',
        'common.delete': 'Delete',
        'reports.thisMonth': 'This Month',
        'reports.customRangeTitle': 'Custom Date Range',
        'reports.fromDate': 'From Date',
        'reports.toDate': 'To Date',
        'reports.invalidDateRange': 'Invalid date range',
        'reports.openPendingDraft': 'Open pending transaction',
        'reports.nextPage': 'Next page',
        'reports.previousPage': 'Previous page',
        'reports.pageStatus': 'Page {current}/{total}',
        'reports.paginationLabel': 'Transaction pages',
        'reports.pendingIncluded': 'Including {count} pending transaction(s).',
        'globalTools.pending': 'Pending sync',
      };
      return Object.entries(values || {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), labels[key] || key);
    },
  }),
}));
vi.mock('../contexts/PrivacyContext', () => ({ usePrivacy: () => ({ privacyMode: false, formatPrivateCurrency: (value: number) => `${value} VND` }) }));
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ actualTheme: 'light' }) }));
vi.mock('../contexts/UndoContext', () => ({ useUndo: () => ({ registerUndo: vi.fn() }) }));
vi.mock('../contexts/FeedbackContext', () => ({ useFeedback: () => ({ notify: vi.fn() }) }));
vi.mock('../contexts/OfflineSyncContext', () => ({ useOfflineSync: () => ({ drafts: state.drafts }) }));
vi.mock('../lib/supabase', () => ({
  deleteExpense: vi.fn(),
  fetchExpenseById: vi.fn(),
  isCategorySelectable: () => true,
  logSupabaseError: vi.fn(),
  OperationType: { GET: 'GET' },
  restoreExpense: vi.fn(),
  fetchExpenseReportPage: vi.fn(async (filter: { categoryId?: string; pendingIds?: string[] }, _sort: unknown, page: number, pageSize: number) => {
    const saved = state.expenses.filter(expense => !filter.categoryId || expense.categoryId === filter.categoryId);
    const total = saved.reduce((sum, item) => sum + item.amount, 0);
    const summary = {
      totalAmount: total, largestAmount: Math.max(0, ...saved.map(item => item.amount)), transactionCount: saved.length,
      categoryTotals: total ? [{ categoryId: 'food', amount: total }] : [], timeTotals: [], populatedBucketCount: 0,
      inclusivePeriodDays: 0, savedPendingIds: state.expenses.map(item => item.id).filter(id => filter.pendingIds?.includes(id)),
    };
    return { rows: saved.slice((page - 1) * pageSize, page * pageSize), totalCount: saved.length, page, pageSize, summary };
  }),
  subscribeToCategories: (_userId: string, onData: (items: any[]) => void) => {
    onData([{ id: 'food', name: 'Food', color: '#ef4444', icon: 'Utensils' }]);
    return vi.fn();
  },
  subscribeToExpenseChanges: () => vi.fn(),
  updateExpense: vi.fn(),
}));

const LocationProbe = () => {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}{location.hash}</output>;
};

const renderReports = () => render(<MemoryRouter><Reports /><LocationProbe /></MemoryRouter>);

describe('Reports data states', () => {
  beforeEach(() => {
    sessionStorage.clear();
    state.expenses = [];
    state.drafts = [];
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    });
  });
  afterEach(cleanup);

  it('hides the previous range as soon as the custom date range becomes invalid', async () => {
    state.expenses = [{ id: 'saved', amount: 123, categoryId: 'food', date: format(startOfMonth(new Date()), 'yyyy-MM-dd'), timestamp: Date.now(), note: 'Old range expense' }];
    renderReports();
    expect(await screen.findByText('Old range expense')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'This Month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Custom Date Range' }));
    fireEvent.change(screen.getByLabelText('From Date'), { target: { value: '2099-12-31' } });

    expect(screen.getAllByText('Invalid date range').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('From Date')).toHaveAttribute('aria-describedby', 'reports-date-range-error');
    expect(screen.queryByText('Old range expense')).not.toBeInTheDocument();
  });

  it('announces the selected chart view', async () => {
    renderReports();
    expect(await screen.findByRole('button', { name: 'reports.table' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'reports.barChart' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps the mobile filter sheet within the visual viewport', () => {
    renderReports();
    fireEvent.click(screen.getByRole('button', { name: /^reports\.filters/ }));
    expect(screen.getByRole('dialog', { name: 'reports.filters' })).toHaveClass('max-h-full', 'overflow-y-auto');
  });

  it('restores report filters and the selected chart after remounting', async () => {
    const firstRender = renderReports();
    fireEvent.change(screen.getByLabelText('common.search'), { target: { value: 'cafe' } });
    fireEvent.click(await screen.findByRole('button', { name: 'reports.barChart' }));
    await waitFor(() => expect(sessionStorage.getItem('chi-tieu-ntk-tab-state-v1:user-1:reports')).toContain('cafe'));

    firstRender.unmount();
    renderReports();

    expect(screen.getByLabelText('common.search')).toHaveValue('cafe');
    expect(await screen.findByRole('button', { name: 'reports.barChart' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('renders one desktop table with at most 50 expenses per page', async () => {
    const date = format(startOfMonth(new Date()), 'yyyy-MM-dd');
    state.expenses = Array.from({ length: 51 }, (_, index) => ({ id: `expense-${index}`, amount: index + 1, categoryId: 'food', date, timestamp: index, note: `Expense ${index}` }));
    renderReports();

    expect(within(await screen.findByRole('table')).getAllByRole('row')).toHaveLength(52);
    expect(screen.getByText('Page 1/2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(async () => expect(within(await screen.findByRole('table')).getAllByRole('row')).toHaveLength(3));
  });

  it('shows a pending draft without Supabase edit or delete actions', async () => {
    state.drafts = [{ id: 'draft-1', userId: 'user-1', amount: 200, categoryId: 'food', date: format(startOfMonth(new Date()), 'yyyy-MM-dd'), timestamp: Date.now(), note: 'Pending expense' }];
    renderReports();

    const openDraft = await screen.findByRole('button', { name: 'Open pending transaction' });
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    fireEvent.click(openDraft);
    expect(screen.getByTestId('location')).toHaveTextContent('/?draft=draft-1#offline-drafts');
  });

  it('keeps keyboard focus inside the period dialog and restores the trigger', async () => {
    renderReports();
    const trigger = screen.getByRole('button', { name: 'This Month' });
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Custom Date Range' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Custom Date Range' }));

    const lastInput = within(dialog).getByLabelText('To Date');
    lastInput.focus();
    fireEvent.keyDown(lastInput, { key: 'Tab' });
    expect(within(dialog).getByRole('button', { name: 'This Month' })).toHaveFocus();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Custom Date Range' })).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});
