import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from './AppLayout';
import { searchExpenses } from '../../lib/backend';

const state = vi.hoisted(() => ({
  auth: { user: { id: 'user-1' }, logout: vi.fn() },
  notify: vi.fn(),
  drafts: [] as any[],
  expenses: [] as any[],
  categories: [{
    id: 'category-1', name: 'Food', icon: 'Utensils', color: '#ef4444',
    hiddenAt: null, archivedAt: null, mergedIntoCategoryId: null,
  }],
}));

const labels: Record<string, string> = {
  'nav.dashboard': 'Dashboard',
  'nav.reports': 'Reports',
  'nav.comparison': 'Comparison',
  'nav.settings': 'Settings',
  'nav.logout': 'Log out',
  'nav.expandSidebar': 'Expand sidebar',
  'nav.collapseSidebar': 'Collapse sidebar',
  'nav.switchLanguage': 'Switch language',
  'nav.switchTheme': 'Switch theme',
  'nav.skipToContent': 'Skip to main content',
  'nav.primaryNavigation': 'Primary navigation',
  'privacy.show': 'Show amounts',
  'privacy.hide': 'Hide amounts',
  'settings.appearance': 'Appearance',
  'settings.light': 'Light',
  'settings.dark': 'Dark',
  'globalTools.search': 'Global search',
  'globalTools.searchShortcut': 'Search shortcut',
  'globalTools.alerts': 'Spending alerts',
  'globalTools.alertsEmpty': 'No alerts',
  'globalTools.alertDescription': 'Unusual expense',
  'globalTools.searchHint': 'Search expenses',
  'globalTools.syncedGroup': 'Synced',
  'globalTools.pendingGroup': 'Pending',
};

vi.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn(), actualTheme: 'light' }),
}));
vi.mock('../../contexts/LanguageContext', () => ({
  useLanguage: () => ({ language: 'en', setLanguage: vi.fn(), t: (key: string) => labels[key] || key }),
}));
vi.mock('../../contexts/FeedbackContext', () => ({ useFeedback: () => ({ notify: state.notify }) }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => state.auth }));
vi.mock('../../contexts/PrivacyContext', () => ({ usePrivacy: () => ({ privacyMode: false, togglePrivacyMode: vi.fn(), formatPrivateCurrency: String }) }));
vi.mock('../../contexts/UndoContext', () => ({ useUndo: () => ({ canUndo: false, undoLastAction: vi.fn() }) }));
vi.mock('../../contexts/OfflineSyncContext', () => ({ useOfflineSync: () => ({ drafts: state.drafts }) }));
vi.mock('../../lib/backend', () => ({
  searchExpenses: vi.fn(),
  subscribeToCategories: (_userId: string, onData: (items: unknown[]) => void) => {
    onData(state.categories);
    return vi.fn();
  },
  subscribeToExpenses: (_userId: string, _options: unknown, onData: (items: unknown[]) => void) => {
    onData(state.expenses);
    return vi.fn();
  },
}));

describe('AppLayout accessibility', () => {
  beforeEach(() => {
    localStorage.clear();
    state.notify.mockReset();
    state.auth.logout.mockReset().mockResolvedValue(undefined);
    localStorage.setItem('sidebar-collapsed', 'true');
    state.drafts = [];
    state.expenses = [];
    Element.prototype.scrollIntoView = vi.fn();
    vi.mocked(searchExpenses).mockResolvedValue({ items: [], totalCount: 0, nextOffset: null });
  });
  afterEach(cleanup);

  it('keeps collapsed navigation and utilities named and exposes a skip target', () => {
    render(<MemoryRouter><AppLayout /></MemoryRouter>);

    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeInTheDocument();
    expect(document.querySelector('nav.fixed a[href="/"]')).toHaveAttribute('aria-current', 'page');
    expect(document.querySelector('a[aria-label="Dashboard"]')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Switch language' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Hide amounts' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Switch theme' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Log out' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Search shortcut' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Spending alerts' })).toHaveLength(2);
  });

  it('reports logout failure without an unhandled rejection', async () => {
    state.auth.logout.mockRejectedValueOnce(Error('network'));
    render(<MemoryRouter><AppLayout /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(state.notify).toHaveBeenCalledWith('common.error', 'error'));
  });

  it('opens global search and restores focus when Escape closes it', async () => {
    render(<MemoryRouter><AppLayout /></MemoryRouter>);
    const trigger = screen.getAllByRole('button', { name: 'Search shortcut' })[0];
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Global search' });
    expect(dialog).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Global search' })).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('switches from alerts to search without leaving two dialogs open', async () => {
    render(<MemoryRouter><AppLayout /></MemoryRouter>);
    const alertsTrigger = screen.getAllByRole('button', { name: 'Spending alerts' })[0];
    fireEvent.click(alertsTrigger);
    expect(screen.getByRole('dialog', { name: 'Spending alerts' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

    expect(screen.queryByRole('dialog', { name: 'Spending alerts' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const searchDialog = screen.getByRole('dialog', { name: 'Global search' });
    expect(searchDialog).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus());
    fireEvent.keyDown(searchDialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Global search' })).not.toBeInTheDocument());
    expect(alertsTrigger).toHaveFocus();
  });

  it('uses pending drafts as the anomaly baseline and candidate data', async () => {
    const date = new Date().toISOString().slice(0, 10);
    state.drafts = [10, 10, 10, 10, 10, 30].map((amount, index) => ({
      id: `draft-${index}`,
      userId: 'user-1',
      categoryId: 'category-1',
      amount,
      date,
      timestamp: Date.now() + index,
      note: `Draft ${index}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      attempts: 0,
    }));

    render(<MemoryRouter><AppLayout /></MemoryRouter>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Spending alerts' })[0]);

    expect(screen.queryByText('No alerts')).not.toBeInTheDocument();
    expect(screen.getByText('Unusual expense')).toBeInTheDocument();
  });

  it('does not render a pending search result twice after it is saved', async () => {
    const date = new Date().toISOString().slice(0, 10);
    const duplicatedExpense = {
      id: 'same-expense', userId: 'user-1', categoryId: 'category-1', amount: 50,
      date, timestamp: Date.now(), note: 'Coffee', createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), deletedAt: null,
    };
    state.drafts = [{ ...duplicatedExpense, updatedAt: new Date().toISOString(), attempts: 0 }];
    vi.mocked(searchExpenses).mockResolvedValue({
      items: [{ kind: 'expense', expense: duplicatedExpense, category: state.categories[0], matchReason: 'note' }],
      totalCount: 1,
      nextOffset: null,
    });

    render(<MemoryRouter><AppLayout /></MemoryRouter>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Search shortcut' })[0]);
    fireEvent.change(screen.getByPlaceholderText('Search expenses'), { target: { value: 'coffee' } });

    await waitFor(() => expect(searchExpenses).toHaveBeenCalled());
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
  });
});
