import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from './Dashboard';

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

const contexts = vi.hoisted(() => ({
  auth: { user: { id: 'user-1' } },
  language: { language: 'vi', t: (key: string) => key },
  privacy: { formatPrivateCurrency: String },
  undo: { registerUndo: vi.fn() },
  feedback: { notify: vi.fn() },
  offline: {
    status: 'synced', drafts: [], isSyncing: false,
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
    onData([category]);
    return vi.fn();
  },
  subscribeToProfile: (_userId: string, onData: (profile: unknown) => void) => {
    onData({ monthlyBudget: 0 });
    return vi.fn();
  },
  subscribeToExpenses: (_userId: string, _options: unknown, onData: (items: unknown[]) => void) => {
    onData([expense]);
    return vi.fn();
  },
}));

describe('Dashboard expense editor', () => {
  beforeEach(() => vi.spyOn(window, 'confirm').mockReturnValue(false));

  it('keeps the editor open when deletion is cancelled', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'common.edit' }));

    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('dashboard.noteLabel'), { target: { value: 'Nội dung chưa lưu' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'dashboard.deleteAction' }));

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(screen.getByDisplayValue('Nội dung chưa lưu')).toBeInTheDocument();
  });
});
