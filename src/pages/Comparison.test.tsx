import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { format, startOfMonth } from 'date-fns';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Comparison } from './Comparison';
import { fetchExpenseComparisonSummary } from '../lib/backend';
import { writeTabState } from '../lib/tabState';

const state = vi.hoisted(() => ({ user: { id: 'user-1' }, current: [] as any[], previous: [] as any[], drafts: [] as any[] }));

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('../contexts/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string, values?: Record<string, string | number>) => {
      const labels: Record<string, string> = {
        'reports.thisMonth': 'This Month',
        'reports.customRangeTitle': 'Custom Date Range',
        'reports.fromDate': 'From Date',
        'reports.toDate': 'To Date',
        'reports.invalidDateRange': 'Invalid date range',
        'reports.pendingIncluded': 'Including {count} pending transaction(s).',
      };
      return Object.entries(values || {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), labels[key] || key);
    },
  }),
}));
vi.mock('../contexts/PrivacyContext', () => ({ usePrivacy: () => ({ privacyMode: false, formatPrivateCurrency: (value: number) => `${value} VND` }) }));
vi.mock('../contexts/ThemeContext', () => ({ useTheme: () => ({ actualTheme: 'light' }) }));
vi.mock('../contexts/OfflineSyncContext', () => ({ useOfflineSync: () => ({ drafts: state.drafts }) }));
vi.mock('../lib/backend', () => ({
  logBackendError: vi.fn(),
  OperationType: { GET: 'GET' },
  subscribeToCategories: (_userId: string, onData: (items: any[]) => void) => {
    onData([{ id: 'food', name: 'Food', color: '#ef4444', icon: 'Utensils' }]);
    return vi.fn();
  },
  subscribeToExpenseChanges: () => vi.fn(),
  fetchExpenseComparisonSummary: vi.fn(async () => {
    const map = (items: any[]) => {
      const total = items.reduce((sum, item) => sum + item.amount, 0);
      return { totalAmount: total, largestAmount: Math.max(0, ...items.map(item => item.amount)), transactionCount: items.length, categoryTotals: total ? [{ categoryId: 'food', amount: total }] : [], timeTotals: [], populatedBucketCount: 0, inclusivePeriodDays: 31 };
    };
    return { current: map(state.current), comparison: map(state.previous) };
  }),
}));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <>{children}</>,
  BarChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Bar: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

describe('Comparison data states', () => {
  beforeEach(() => {
    sessionStorage.clear();
    state.current = [];
    state.previous = [];
    state.drafts = [];
  });
  afterEach(cleanup);

  it('hides current and comparison values when the date range becomes invalid', async () => {
    const date = format(startOfMonth(new Date()), 'yyyy-MM-dd');
    state.current = [{ id: 'current', amount: 123, categoryId: 'food', date }];
    state.previous = [{ id: 'previous', amount: 50, categoryId: 'food', date: '2026-06-01' }];
    render(<Comparison />);
    expect((await screen.findAllByText('123 VND')).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'This Month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Custom Date Range' }));
    fireEvent.change(screen.getByLabelText('From Date'), { target: { value: '2099-12-31' } });

    expect(screen.getAllByText('Invalid date range').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('From Date')).toHaveAttribute('aria-describedby', 'comparison-date-range-error');
    expect(screen.queryByText('123 VND')).not.toBeInTheDocument();
  });

  it('includes a current-period pending draft in the comparison totals', async () => {
    state.drafts = [{ id: 'draft', userId: 'user-1', amount: 200, categoryId: 'food', date: format(startOfMonth(new Date()), 'yyyy-MM-dd'), timestamp: Date.now() }];
    render(<Comparison />);

    expect(await screen.findByText('Including 1 pending transaction(s).')).toBeInTheDocument();
    expect(screen.getAllByText('200 VND').length).toBeGreaterThan(0);
  });

  it.each([
    { endDate: '2026-12-31', currentAverage: 1000 },
    { endDate: '2026-12-01', currentAverage: 31000 },
  ])('uses each range for daily averages while the API is unavailable ($endDate)', async ({ endDate, currentAverage }) => {
    writeTabState('user-1', 'comparison', { startDate: '2026-12-01', endDate, activeFilter: 'custom', comparisonMode: 'previous_month' });
    state.drafts = [
      { id: 'current', userId: 'user-1', amount: 31000, date: '2026-12-01' },
      { id: 'previous', userId: 'user-1', amount: 60000, date: '2026-11-30' },
    ].map(draft => ({ ...draft, timestamp: 1, note: '', categoryId: 'food' }));
    vi.mocked(fetchExpenseComparisonSummary).mockRejectedValueOnce(new Error('Unavailable'));
    render(<Comparison />);

    const dailyAverage = (await screen.findByText('reports.dailyAverage')).parentElement!;
    expect(within(dailyAverage).getByText(`${currentAverage} VND`, { exact: true })).toBeInTheDocument();
    expect(within(dailyAverage).getByText('reports.previous: 2000 VND')).toBeInTheDocument();
  });

  it('restores comparison filters after remounting', async () => {
    const firstRender = render(<Comparison />);
    fireEvent.change(screen.getByLabelText('common.search'), { target: { value: 'xăng xe' } });
    await waitFor(() => expect(sessionStorage.getItem('chi-tieu-ntk-tab-state-v1:user-1:comparison')).toContain('xăng xe'));

    firstRender.unmount();
    render(<Comparison />);

    expect(screen.getByLabelText('common.search')).toHaveValue('xăng xe');
  });

  it.each(['excluded', 'previous', 'legacy', 'legacy-absent', 'missing'] as const)('handles discarded UUID membership in the comparison (%s)', async scenario => {
    const date = format(startOfMonth(new Date()), 'yyyy-MM-dd');
    const draft = { id: 'discarded', userId: 'user-1', amount: 33000, categoryId: 'transport', date, timestamp: 1, note: '', createdAt: new Date().toISOString() };
    state.drafts = [draft];
    const current = { totalAmount: 480000, largestAmount: 480000, transactionCount: 1, categoryTotals: [], timeTotals: [],
      populatedBucketCount: 1, inclusivePeriodDays: 31, savedPendingIds: [draft.id], includedPendingIds: [] };
    const comparison = { ...current, totalAmount: 33000, largestAmount: 33000,
      savedPendingIds: scenario === 'missing' ? undefined : scenario === 'legacy-absent' ? [] : current.savedPendingIds,
      includedPendingIds: scenario === 'excluded' ? [] : scenario === 'previous' ? [draft.id] : undefined };
    const request = vi.mocked(fetchExpenseComparisonSummary);
    request.mockResolvedValueOnce({ current, comparison });
    render(<Comparison />);
    await screen.findAllByText('480000 VND');

    request.mockRejectedValueOnce(new Error('Unavailable'));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'chi-tieu-ntk-offline-expense-discards-v1', newValue: JSON.stringify([draft]),
      }));
    });
    if (scenario === 'excluded' || scenario === 'legacy-absent') {
      expect(await screen.findByText('reports.refreshError')).toBeInTheDocument();
      expect(screen.getAllByText('480000 VND').length).toBeGreaterThan(0);
    } else {
      expect(await screen.findByText('reports.discardedRefreshError')).toBeInTheDocument();
      expect(screen.queryByText('480000 VND')).not.toBeInTheDocument();
    }
  });

  it('keeps the mobile filter sheet within the visual viewport', () => {
    render(<Comparison />);
    fireEvent.click(screen.getByRole('button', { name: /^reports\.filters/ }));
    expect(screen.getByRole('dialog', { name: 'reports.filters' })).toHaveClass('max-h-full', 'overflow-y-auto');
  });

  it('keeps keyboard focus inside the period dialog and restores the trigger', async () => {
    render(<Comparison />);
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
