import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Link, useSearchParams } from 'react-router-dom';
import {
  createCategory,
  createExpense,
  createExpenses,
  ExpenseConfirmationError,
  fetchExpensesByIds,
  getCategorySuggestionStatusV3,
  getCategorySuggestionV3,
  initializeCategorySuggestionsV3,
  deleteExpense,
  isCategorySelectable,
  logBackendError,
  OperationType,
  restoreExpense,
  saveExpenseV3,
  saveExpensesV3,
  subscribeToCategorySuggestionAliases,
  subscribeToCategorySuggestionStats,
  subscribeToCategories,
  subscribeToExpenses,
  subscribeToProfile,
  updateExpense,
} from '../lib/backend';
import { parseAmount, cn, dateToTimestamp, expenseSaveKey, getSingleLineCurrencyTextClass } from '../lib/utils';
import { getIcon, AVAILABLE_ICONS } from '../lib/icons';
import { format, parseISO, startOfMonth, endOfMonth, subMonths } from 'date-fns';
import { vi, enUS } from 'date-fns/locale';
import { useLanguage } from '../contexts/LanguageContext';
import { usePrivacy } from '../contexts/PrivacyContext';
import { useUndo } from '../contexts/UndoContext';
import { useOfflineSync } from '../contexts/OfflineSyncContext';
import { useFeedback } from '../contexts/FeedbackContext';
import { motion, AnimatePresence } from 'motion/react';
import {
  dismissConflictingOfflineDraft, getOfflineDrafts, hasOfflineDraftConflict, isNetworkLikeError,
  offlineDraftRevision, subscribeToOfflineDraftDismissals, type OfflineDraftInput, type OfflineExpenseDraft,
} from '../lib/offlineQueue';
import { buildPersonalInsights } from '../lib/insights';
import { parseSmartAmount } from '../lib/amountParser';
import { parseQueuedExpenseAmount, resolveQueuedExpenseCategoryId } from '../lib/batchQueue';
import { CATEGORY_MEMORY_EVENT, recordCategoryMemory } from '../lib/categoryMemory';
import { getBestCategoryScore, scoreCategories } from '../lib/categoryScoring';
import {
  deriveCategorySuggestionSignals,
  getCategorySuggestions,
  type CategorySuggestionAlias,
  type CategorySuggestionResult,
} from '../lib/categorySuggestionV2';
import type { CategorySuggestionV3Result, ExpenseInput } from '../lib/backend';
import {
  cacheCategorySuggestionAliases,
  cacheCategorySuggestionEvidence,
  clearCategorySuggestionCache,
  clearCategorySuggestionEvidence,
  readCategorySuggestionCache,
  readFreshCategorySuggestionEvidence,
} from '../lib/categorySuggestionCache';
import {
  DASHBOARD_VISIBILITY_EVENT,
  DEFAULT_DASHBOARD_VISIBILITY,
  getDashboardVisibility,
  resetDashboardVisibility,
  setDashboardBlockVisibility,
  type DashboardBlockId,
} from '../lib/dashboardPreferences';
import { looksLikeMultilineQuickEntry, parseQuickEntryLines } from '../lib/quickEntryParser';
import { useQuickEntryShortcuts } from '../hooks/useQuickEntryShortcuts';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { detectSpendingAnomaly } from '../lib/spendingAnomaly';
import { mergeExpensesWithPendingDrafts, type DateRange } from '../lib/analytics';
import { readTabState, writeTabState } from '../lib/tabState';
import {
  clearDefaultExpenseCategoryPreference,
  readDefaultExpenseCategoryPreference,
  writeDefaultExpenseCategoryPreference,
} from '../lib/defaultExpenseCategoryPreference';

const COLORS = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e',
  '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1',
  '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e'
];

const NOTE_STOP_WORDS = new Set([
  'hom', 'nay', 'qua', 'today', 'yesterday', 'cho', 'cua', 'voi', 'the',
  'and', 'for', 'from', 'this', 'that', 'mua', 'tien', 'phi', 'lan',
]);

type QuickSaveAttempt = { id: string; key: string; submitted?: boolean };

const getDashboardTabState = (userId: string | undefined) => {
  const saved = readTabState(userId, 'dashboard', {
    amountStr: '',
    note: '',
    selectedCategory: '',
    date: format(new Date(), 'yyyy-MM-dd'),
    queuedExpenses: [] as any[],
    quickSaveAttempt: null as QuickSaveAttempt | null,
    showQuickAdd: false,
    newCatName: '',
  });

  return {
    amountStr: typeof saved.amountStr === 'string' ? saved.amountStr : '',
    note: typeof saved.note === 'string' ? saved.note : '',
    // Category selection is intentionally not restored from a tab. The server-owned
    // default preference is applied after profile and categories are both ready.
    selectedCategory: '',
    date: typeof saved.date === 'string' ? saved.date : format(new Date(), 'yyyy-MM-dd'),
    queuedExpenses: Array.isArray(saved.queuedExpenses) ? saved.queuedExpenses : [],
    quickSaveAttempt: typeof saved.quickSaveAttempt?.id === 'string' && typeof saved.quickSaveAttempt.key === 'string'
      ? saved.quickSaveAttempt : null,
    showQuickAdd: saved.showQuickAdd === true,
    newCatName: typeof saved.newCatName === 'string' ? saved.newCatName : '',
  };
};

const normalizeText = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase();

const getNoteTokens = (value: string) => normalizeText(value)
  .replace(/[^a-z0-9\s]/g, ' ')
  .split(/\s+/)
  .map(token => token.trim())
  .filter(token => token.length >= 3 && !NOTE_STOP_WORDS.has(token));

const getCompactCurrencyTextClass = (value: string) => {
  const length = value.replace(/\s/g, '').length;
  if (length >= 22) return 'text-[0.62rem] sm:text-xs';
  if (length >= 18) return 'text-[0.68rem] sm:text-xs';
  if (length >= 15) return 'text-[0.72rem] sm:text-sm';
  return 'text-xs sm:text-sm';
};

function isUnconfirmedSave(error: unknown) {
  const failure = error as { code?: string; message?: string; status?: number } | null;
  const status = failure?.status ?? 0;
  return isNetworkLikeError(error) || error instanceof ExpenseConfirmationError
    || (status >= 500 && status < 600) || failure?.code === 'PGRST116'
    || /gateway|service unavailable|^5\d\d\b/i.test(failure?.message || '');
}

const mergeRecentExpenses = (current: any[], additions: any[]) => {
  const byId = new Map<string, any>();
  [...additions, ...current].forEach(item => byId.set(item.id, item));
  return Array.from(byId.values())
    .sort((a, b) => b.timestamp - a.timestamp || new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, 10);
};

const mergeMonthExpenses = (current: any[], additions: any[]) => {
  const byId = new Map<string, any>();
  [...additions, ...current].forEach(item => byId.set(item.id, item));
  return Array.from(byId.values());
};

const mergeDashboardExpenses = (saved: any[], drafts: any[], range: DateRange) => {
  const draftIds = new Set(drafts.map(draft => draft.id));
  const withoutStaleOptimisticDrafts = saved.filter(expense => !(expense.pending && draftIds.has(expense.id)));
  return mergeExpensesWithPendingDrafts(withoutStaleOptimisticDrafts, drafts, range);
};

export function Dashboard() {
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const userId = user?.id;
  const { t, language } = useLanguage();
  const { formatPrivateCurrency } = usePrivacy();
  const { registerUndo } = useUndo();
  const { notify } = useFeedback();
  const {
    status: syncStatus,
    knownOffline,
    drafts: offlineDrafts,
    isSyncing: offlineSyncing,
    queueDrafts,
    syncNow,
    retryDraft,
    discardDraft,
    updateDraft,
  } = useOfflineSync();
  const restoredTabState = useMemo(() => getDashboardTabState(user?.id), [user?.id]);
  const [categories, setCategories] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [currentMonthExpenses, setCurrentMonthExpenses] = useState<any[]>([]);
  const [previousMonthExpenses, setPreviousMonthExpenses] = useState<any[]>([]);
  const [historicalExpenses, setHistoricalExpenses] = useState<any[]>([]);
  const [expenseRefreshVersion, setExpenseRefreshVersion] = useState(0);
  const [budget, setBudget] = useState<number>(0);
  const [suggestionProfile, setSuggestionProfile] = useState<any | null>(null);
  const [defaultExpenseCategoryId, setDefaultExpenseCategoryId] = useState<string | null>(
    () => readDefaultExpenseCategoryPreference(user?.id)?.categoryId || null,
  );
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [suggestionV3Status, setSuggestionV3Status] = useState<'ready' | 'initializing' | 'uninitialized' | 'disabled'>('disabled');
  const [suggestionAliases, setSuggestionAliases] = useState<CategorySuggestionAlias[]>([]);
  const [suggestionResult, setSuggestionResult] = useState<CategorySuggestionV3Result>({ status: 'disabled', confidence: 'none', candidates: [], modelVersion: 3 });
  const [suggestionProposalId, setSuggestionProposalId] = useState<string | null>(null);
  const [proposalEligibleId, setProposalEligibleId] = useState<string | null>(null);
  const [queuedSuggestionResults, setQueuedSuggestionResults] = useState<Record<string, CategorySuggestionV3Result & { note: string }>>({});
  const [suggestionStatsVersion, setSuggestionStatsVersion] = useState(0);

  const quickEntry = useRef({ userId: user?.id, entry: 0, revision: 0 });
  if (quickEntry.current.userId !== user?.id) {
    quickEntry.current = { userId: user?.id, entry: quickEntry.current.entry + 1, revision: 0 };
  }
  const [amountStr, setAmountValue] = useState(restoredTabState.amountStr);
  const [note, setNoteValue] = useState(restoredTabState.note);
  const [selectedCategory, setCategoryValue] = useState(restoredTabState.selectedCategory);
  const setAmountStr = useCallback((value: string) => { quickEntry.current.revision++; setAmountValue(value); }, []);
  const setNote = useCallback((value: string) => { quickEntry.current.revision++; setNoteValue(value); }, []);
  const setSelectedCategory = useCallback((value: string) => { quickEntry.current.revision++; setCategoryValue(value); }, []);
  const [selectedCategoryOrigin, setSelectedCategoryOrigin] = useState<'none' | 'default' | 'user-action'>('none');
  const [date, setDateValue] = useState(restoredTabState.date);
  const setDate = useCallback((value: string) => { quickEntry.current.revision++; setDateValue(value); }, []);
  const [storedQuickSaveAttempt, setQuickSaveAttempt] = useState(restoredTabState.quickSaveAttempt);
  const quickSaveAttempt = user && storedQuickSaveAttempt?.key.startsWith(`[${JSON.stringify(user.id)},`)
    ? storedQuickSaveAttempt : null;
  const [quickSavingKey, setQuickSavingKey] = useState<string | null>(null);
  const quickEntryKey = JSON.stringify([user?.id, amountStr, note, selectedCategory, date]);
  const activeSaveUser = useRef<string | null>(user?.id ?? null);
  activeSaveUser.current = user?.id ?? null;
  useEffect(() => {
    activeSaveUser.current = user?.id ?? null;
    return () => { activeSaveUser.current = null; };
  }, [user?.id]);
  const [queuedExpenses, setQueuedExpenses] = useState<any[]>(restoredTabState.queuedExpenses);
  const [batchSaving, setBatchSaving] = useState(false);
  const [mutationStatus, setMutationStatus] = useState<'idle' | 'saving' | 'error'>('idle');
  const [dashboardVisibility, setDashboardVisibilityState] = useState(DEFAULT_DASHBOARD_VISIBILITY);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [categoryMemoryVersion, setCategoryMemoryVersion] = useState(0);
  const [editingExpense, setEditingExpense] = useState<any | null>(null);
  const [editAmountStr, setEditAmountStr] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Quick Add Category State
  const [showQuickAdd, setShowQuickAdd] = useState(restoredTabState.showQuickAdd);
  const [newCatName, setNewCatName] = useState(restoredTabState.newCatName);
  const [addingCat, setAddingCat] = useState(false);
  const quickEntryFormRef = useRef<HTMLFormElement>(null);
  const dashboardDialogRef = useRef<HTMLDialogElement>(null);
  const suggestionCacheUserRef = useRef<string | null>(null);
  const initialDefaultAppliedForUserRef = useRef<string | null>(null);

  const categorySuggestionsV2Ready = suggestionV3Status === 'ready';
  const currentLocale = language === 'vi' ? vi : enUS;
  useEffect(() => {
    if (!user) {
      if (suggestionCacheUserRef.current) clearCategorySuggestionCache(suggestionCacheUserRef.current);
      if (suggestionCacheUserRef.current) clearDefaultExpenseCategoryPreference(suggestionCacheUserRef.current);
      suggestionCacheUserRef.current = null;
      return;
    }
    if (suggestionCacheUserRef.current && suggestionCacheUserRef.current !== user.id) {
      clearCategorySuggestionCache(suggestionCacheUserRef.current);
      clearDefaultExpenseCategoryPreference(suggestionCacheUserRef.current);
    }
    suggestionCacheUserRef.current = user.id;
  }, [user]);
  useEffect(() => {
    writeTabState(user?.id, 'dashboard', {
      amountStr,
      note,
      selectedCategory: '',
      date,
      queuedExpenses,
      quickSaveAttempt,
      showQuickAdd,
      newCatName,
    });
  }, [amountStr, categorySuggestionsV2Ready, date, newCatName, note, queuedExpenses, quickSaveAttempt, selectedCategory, showQuickAdd, user?.id]);
  const highlightedDraftId = searchParams.get('draft');
  const displayedOfflineDrafts = useMemo(() => {
    const firstDrafts = offlineDrafts.slice(0, 4);
    const highlighted = offlineDrafts.find(draft => draft.id === highlightedDraftId);
    if (!highlighted || firstDrafts.some(draft => draft.id === highlighted.id)) return firstDrafts;
    return [...firstDrafts.slice(0, 3), highlighted];
  }, [highlightedDraftId, offlineDrafts]);
  const activeCategories = useMemo(() => categories.filter(isCategorySelectable), [categories]);
  const resetSelectedCategoryToDefault = useCallback(() => {
    const defaultCategory = activeCategories.find(category => category.id === defaultExpenseCategoryId);
    setSelectedCategory(defaultCategory?.id || '');
    setSelectedCategoryOrigin(defaultCategory ? 'default' : 'none');
    setProposalEligibleId(null);
  }, [activeCategories, defaultExpenseCategoryId]);
  const editCategoryOptions = useMemo(() => {
    if (!editCategory || activeCategories.some(category => category.id === editCategory)) return activeCategories;
    const currentCategory = categories.find(category => category.id === editCategory);
    return currentCategory ? [currentCategory, ...activeCategories] : activeCategories;
  }, [activeCategories, categories, editCategory]);
  const [monthKey, setMonthKey] = useState(() => format(new Date(), 'yyyy-MM'));
  useEffect(() => {
    const interval = window.setInterval(() => {
      const key = format(new Date(), 'yyyy-MM');
      setMonthKey(prev => prev !== key ? key : prev);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);
  const { currentMonthStartDate, currentMonthEndDate, previousMonthStartDate, previousMonthEndDate, historyStartDate } = useMemo(() => {
    const now = new Date();
    const previousMonth = subMonths(now, 1);
    return {
      currentMonthStartDate: format(startOfMonth(now), 'yyyy-MM-dd'),
      currentMonthEndDate: format(endOfMonth(now), 'yyyy-MM-dd'),
      previousMonthStartDate: format(startOfMonth(previousMonth), 'yyyy-MM-dd'),
      previousMonthEndDate: format(endOfMonth(previousMonth), 'yyyy-MM-dd'),
      historyStartDate: format(startOfMonth(subMonths(now, 5)), 'yyyy-MM-dd'),
    };
  }, [monthKey]);
  const linkedHistoricalExpenses = useMemo(
    () => mergeDashboardExpenses(historicalExpenses, offlineDrafts, { startDate: historyStartDate, endDate: currentMonthEndDate }),
    [currentMonthEndDate, historicalExpenses, historyStartDate, offlineDrafts]
  );
  const linkedCurrentMonthExpenses = useMemo(
    () => mergeDashboardExpenses(currentMonthExpenses, offlineDrafts, { startDate: currentMonthStartDate, endDate: currentMonthEndDate }),
    [currentMonthEndDate, currentMonthExpenses, currentMonthStartDate, offlineDrafts]
  );
  const linkedPreviousMonthExpenses = useMemo(
    () => mergeDashboardExpenses(previousMonthExpenses, offlineDrafts, { startDate: previousMonthStartDate, endDate: previousMonthEndDate }),
    [offlineDrafts, previousMonthEndDate, previousMonthExpenses, previousMonthStartDate]
  );
  const linkedRecentExpenses = useMemo(() => {
    const draftIds = new Set(offlineDrafts.map(draft => draft.id));
    const saved = expenses.filter(expense => !(expense.pending && draftIds.has(expense.id)));
    return mergeRecentExpenses(saved, offlineDrafts.map(draft => ({ ...draft, pending: true })));
  }, [expenses, offlineDrafts]);
  const smartCategoryScores = useMemo(() => scoreCategories({
    userId: user?.id,
    categories: activeCategories,
    note,
    selectedCategory: selectedCategoryOrigin === 'user-action' ? selectedCategory : undefined,
    recentExpenses: linkedRecentExpenses,
    currentMonthExpenses: linkedCurrentMonthExpenses,
    historicalExpenses: linkedHistoricalExpenses,
  }), [activeCategories, categoryMemoryVersion, linkedCurrentMonthExpenses, linkedHistoricalExpenses, linkedRecentExpenses, note, selectedCategory, selectedCategoryOrigin, user?.id]);
  const smartSortedCategories = useMemo(
    () => categorySuggestionsV2Ready ? activeCategories : smartCategoryScores.map(item => item.category),
    [activeCategories, categorySuggestionsV2Ready, smartCategoryScores]
  );
  const monthlyTotal = useMemo(
    () => linkedCurrentMonthExpenses.reduce((acc: number, curr: any) => acc + curr.amount, 0),
    [linkedCurrentMonthExpenses]
  );
  const previousMonthTotal = useMemo(
    () => linkedPreviousMonthExpenses.reduce((acc: number, curr: any) => acc + curr.amount, 0),
    [linkedPreviousMonthExpenses]
  );
  const monthlyCount = linkedCurrentMonthExpenses.length;
  const monthlyLargest = useMemo(
    () => Math.max(...linkedCurrentMonthExpenses.map(expense => expense.amount), 0),
    [linkedCurrentMonthExpenses]
  );
  const budgetRatio = budget > 0 ? monthlyTotal / budget : 0;
  const budgetPercent = Math.round(budgetRatio * 100);
  const budgetStatus =
    budgetRatio >= 1 ? 'over' :
    budgetRatio >= 0.9 ? 'danger' :
    budgetRatio >= 0.7 ? 'warning' :
    'normal';
  const displaySyncStatus = mutationStatus === 'saving' ? 'saving' : mutationStatus === 'error' ? 'error' : syncStatus;

  const updateLocalExpense = (updatedExpense: any) => {
    setExpenses((current) => mergeRecentExpenses(current.filter(item => item.id !== updatedExpense.id), [updatedExpense]));

    setHistoricalExpenses((current) => {
      const withoutUpdated = current.filter(item => item.id !== updatedExpense.id);
      const isInHistory = updatedExpense.date >= historyStartDate && updatedExpense.date <= currentMonthEndDate;
      return isInHistory ? mergeMonthExpenses(withoutUpdated, [updatedExpense]) : withoutUpdated;
    });

    setCurrentMonthExpenses((current) => {
      const withoutUpdated = current.filter(item => item.id !== updatedExpense.id);
      const isCurrentMonth = updatedExpense.date >= currentMonthStartDate && updatedExpense.date <= currentMonthEndDate;
      return isCurrentMonth ? mergeMonthExpenses(withoutUpdated, [updatedExpense]) : withoutUpdated;
    });
    setPreviousMonthExpenses((current) => {
      const withoutUpdated = current.filter(item => item.id !== updatedExpense.id);
      const isPreviousMonth = updatedExpense.date >= previousMonthStartDate && updatedExpense.date <= previousMonthEndDate;
      return isPreviousMonth ? mergeMonthExpenses(withoutUpdated, [updatedExpense]) : withoutUpdated;
    });
  };

  const removeLocalExpenses = (ids: string[]) => {
    setExpenses((current) => current.filter(item => !ids.includes(item.id)));
    setCurrentMonthExpenses((current) => current.filter(item => !ids.includes(item.id)));
    setPreviousMonthExpenses((current) => current.filter(item => !ids.includes(item.id)));
    setHistoricalExpenses((current) => current.filter(item => !ids.includes(item.id)));
  };

  const buildDraftExpense = (
    id: string = crypto.randomUUID(),
    options: { includeDefaultCategory?: boolean; requireCategory?: boolean } = {},
  ) => {
    const includeDefaultCategory = options.includeDefaultCategory !== false;
    const requireCategory = options.requireCategory !== false;
    if (!user) return null;

    const finalAmount = parseSmartAmount(amountStr);
    const finalNote = note.trim();
    const finalCategory = !includeDefaultCategory && selectedCategoryOrigin === 'default'
      ? ''
      : selectedCategory;

    if (finalAmount <= 0 || (requireCategory && !finalCategory)) return null;

    const expenseDate = date;
    const timestamp = dateToTimestamp(expenseDate);
    const topSuggestion = categorySuggestionsV2Ready ? suggestionResult.candidates[0] : null;

    return {
      id,
      userId: user.id,
      amount: finalAmount,
      categoryId: finalCategory,
      date: expenseDate,
      timestamp,
      note: finalNote,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pending: true,
      suggestionProposalId: topSuggestion
        && suggestionResult.confidence !== 'none'
        && suggestionProposalId === proposalEligibleId
        ? suggestionProposalId
        : null,
    };
  };

  const applyOptimisticExpenses = (items: any[]) => {
    setExpenses((current) => mergeRecentExpenses(current, items));

    const currentMonthItems = items.filter(item => item.date >= currentMonthStartDate && item.date <= currentMonthEndDate);
    if (currentMonthItems.length > 0) {
      setCurrentMonthExpenses((current) => mergeMonthExpenses(current, currentMonthItems));
    }
    const historyItems = items.filter(item => item.date >= historyStartDate && item.date <= currentMonthEndDate);
    if (historyItems.length > 0) setHistoricalExpenses((current) => mergeMonthExpenses(current, historyItems));
    const previousMonthItems = items.filter(item => item.date >= previousMonthStartDate && item.date <= previousMonthEndDate);
    if (previousMonthItems.length > 0) setPreviousMonthExpenses((current) => mergeMonthExpenses(current, previousMonthItems));
  };

  const rollbackOptimisticExpenses = useCallback((ids: string[], pendingOnly = false) => {
    const affectedIds = new Set(ids);
    const keep = (item: { id: string; pending?: boolean }) => !affectedIds.has(item.id) || (pendingOnly && !item.pending);
    setExpenses(current => current.filter(keep));
    setCurrentMonthExpenses(current => current.filter(keep));
    setPreviousMonthExpenses(current => current.filter(keep));
    setHistoricalExpenses(current => current.filter(keep));
  }, []);

  const getSyncLabel = () => {
    if (displaySyncStatus === 'saving') return t('dashboard.syncSaving');
    if (displaySyncStatus === 'error') return t('dashboard.syncError');
    if (displaySyncStatus === 'offline') return t('dashboard.syncOffline');
    if (displaySyncStatus === 'queued' || offlineDrafts.length > 0) return t('dashboard.syncQueued', { count: offlineDrafts.length });
    return t('dashboard.syncSynced');
  };

  const getQueuedExpenseWarnings = (item: any) => {
    const warnings: string[] = [];
    if (!item.categoryId || !resolveQueuedExpenseCategoryId(categories, item.categoryId)) warnings.push(t('dashboard.batchWarningCategory'));
    if (!item.date || Number.isNaN(dateToTimestamp(item.date))) warnings.push(t('dashboard.batchWarningDate'));
    if (parseQueuedExpenseAmount(item.amount, item.amountInput) <= 0) warnings.push(t('dashboard.batchWarningAmount'));
    if (!String(item.note || '').trim()) warnings.push(t('dashboard.batchWarningNote'));
    if (item.needsReview) warnings.push(t('dashboard.batchWarningReview'));
    return warnings;
  };

  const hasInvalidQueuedExpense = queuedExpenses.some(item => {
    const warnings = getQueuedExpenseWarnings(item);
    return warnings.some(warning => warning !== t('dashboard.batchWarningNote') && warning !== t('dashboard.batchWarningReview'));
  });

  useEffect(() => {
    setQueuedExpenses(current => {
      let changed = false;
      const next = current.map(item => {
        const categoryId = item.categoryId ? resolveQueuedExpenseCategoryId(categories, item.categoryId) : null;
        if (!categoryId || categoryId === item.categoryId) return item;
        changed = true;
        return { ...item, categoryId, needsReview: false };
      });
      return changed ? next : current;
    });
  }, [categories]);

  const recordMemoryForExpenses = useCallback((items: Array<{ note?: string; categoryId?: string }>) => {
    if (!user || categorySuggestionsV2Ready) return;
    try {
      items.forEach(item => {
        if (item.note && item.categoryId) {
          recordCategoryMemory(user.id, item.note, item.categoryId);
        }
      });
      setCategoryMemoryVersion(version => version + 1);
    } catch (error) {
      console.warn('Failed to update category memory:', error);
    }
  }, [categorySuggestionsV2Ready, user]);

  const queueOfflineExpenses = useCallback((items: OfflineDraftInput[], label?: string) => {
    try {
      queueDrafts(items.map(({ id, amount, categoryId, date, timestamp, note, suggestionProposalId, neverSubmitted }) => ({
        id, amount, categoryId, date, timestamp, note, suggestionProposalId, neverSubmitted,
      })));
    } catch (error) {
      console.error('Failed to queue expenses:', error);
      return false;
    }
    recordMemoryForExpenses(items);
    if (label) registerUndo({
      label,
      undo: async () => {
        const itemIds = items.map(item => item.id);
        rollbackOptimisticExpenses(itemIds);
        await Promise.all(itemIds.map(id => discardDraft(id)));
      },
    });
    return true;
  }, [discardDraft, queueDrafts, recordMemoryForExpenses, registerUndo, rollbackOptimisticExpenses]);

  const handleRemoveOfflineDraft = async (draft: OfflineExpenseDraft) => {
    if (!user) return;
    if (!confirm(t('dashboard.offlineDiscardConfirm'))) return;
    const latest = getOfflineDrafts(user.id).find(item => item.id === draft.id);
    if (!latest || offlineDraftRevision(latest) !== offlineDraftRevision(draft)) return;
    try {
      if (hasOfflineDraftConflict(latest)) {
        dismissConflictingOfflineDraft(latest);
        return;
      }
      const cancellation = discardDraft(draft.id);
      rollbackOptimisticExpenses([draft.id]);
      await cancellation;
    } catch (error) {
      console.error('Failed to remove offline draft:', error);
      notify(t('common.error'), 'error');
    }
  };

  const chooseCategory = useCallback((categoryId: string) => {
    setSelectedCategory(categoryId);
    setSelectedCategoryOrigin(categoryId ? 'user-action' : 'none');
    setProposalEligibleId(categoryId && suggestionProposalId ? suggestionProposalId : null);
  }, [suggestionProposalId]);

  const updateDashboardBlock = (blockId: DashboardBlockId, visible: boolean) => {
    if (!user) return;
    setDashboardVisibilityState(setDashboardBlockVisibility(user.id, blockId, visible));
  };

  const restoreDashboardBlocks = () => {
    if (!user) return;
    setDashboardVisibilityState(resetDashboardVisibility(user.id));
  };

  useEffect(() => {
    setCategoriesLoaded(false);
    setHistoryLoaded(false);
    setProfileLoaded(false);
    setDefaultExpenseCategoryId(readDefaultExpenseCategoryPreference(user?.id)?.categoryId || null);
    setSelectedCategory('');
    setSelectedCategoryOrigin('none');
    setProposalEligibleId(null);
    setSuggestionProposalId(null);
    initialDefaultAppliedForUserRef.current = null;
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;

    const unsubCats = subscribeToCategories(user.id, (cats) => {
      setCategories(current => JSON.stringify(current) === JSON.stringify(cats) ? current : cats);
      setCategoriesLoaded(true);
    }, (error) => logBackendError(error, OperationType.GET, `users/${user.id}/categories`));

    const unsubBudget = subscribeToProfile(user.id, (profile) => {
      setBudget(profile?.monthlyBudget || 0);
      setSuggestionProfile(profile);
      const nextDefaultCategoryId = profile?.defaultExpenseCategoryId || null;
      setDefaultExpenseCategoryId(nextDefaultCategoryId);
      writeDefaultExpenseCategoryPreference(user.id, nextDefaultCategoryId, profile?.updatedAt);
      setProfileLoaded(true);
    }, (error) => {
      setProfileLoaded(true);
      logBackendError(error, OperationType.GET, `users/${user.id}`);
    });

    return () => {
      unsubCats();
      unsubBudget();
    };
  }, [user]);

  useEffect(() => {
    if (!userId) return;
    const handled = new Set<string>();
    return subscribeToOfflineDraftDismissals(userId, markers => {
      if (!markers.length) return;
      const retiredIds = new Set<string>();
      const current = new Set(getOfflineDrafts(userId).map(draft => draft.id));
      for (const marker of markers) {
        const key = JSON.stringify([marker.id, marker.revision]);
        if (handled.has(key)) continue;
        handled.add(key);
        if (!current.has(marker.id)) retiredIds.add(marker.id);
      }
      if (!retiredIds.size) return;
      rollbackOptimisticExpenses([...retiredIds], true);
      setExpenseRefreshVersion(version => version + 1);
    });
  }, [userId, rollbackOptimisticExpenses]);

  useEffect(() => {
    if (!user) return;
    const unsubHistorical = subscribeToExpenses(user.id, { startDate: historyStartDate, endDate: currentMonthEndDate }, (items) => {
      setHistoricalExpenses((current) => {
        const pendingItems = current.filter(item => item.pending && !items.some(saved => saved.id === item.id));
        return mergeMonthExpenses(items, pendingItems);
      });
      setCurrentMonthExpenses((current) => {
        const currentItems = items.filter(item => item.date >= currentMonthStartDate && item.date <= currentMonthEndDate);
        const pendingItems = current.filter(item => item.pending && !currentItems.some(saved => saved.id === item.id));
        return mergeMonthExpenses(currentItems, pendingItems);
      });
      const previousItems = items.filter(item => item.date >= previousMonthStartDate && item.date <= previousMonthEndDate);
      const savedIds = new Set(items.map(item => item.id));
      setPreviousMonthExpenses(current => {
        const pendingItems = current.filter(item => item.pending && !savedIds.has(item.id)
          && item.date >= previousMonthStartDate && item.date <= previousMonthEndDate);
        return mergeMonthExpenses(previousItems, pendingItems);
      });
      setHistoryLoaded(true);
    }, (error) => logBackendError(error, OperationType.GET, `users/${user.id}/expenses (history)`));

    const unsubExp = subscribeToExpenses(user.id, { limit: 10 }, (items) => {
      setExpenses((current) => {
        const pendingItems = current.filter(item => item.pending && !items.some(saved => saved.id === item.id));
        return mergeRecentExpenses(items, pendingItems);
      });
    }, (error) => logBackendError(error, OperationType.GET, `users/${user.id}/expenses`));

    return () => {
      unsubHistorical();
      unsubExp();
    };
  }, [user, currentMonthEndDate, currentMonthStartDate, historyStartDate, previousMonthEndDate, previousMonthStartDate, expenseRefreshVersion]);

  useEffect(() => {
    if (!user || !profileLoaded || !categoriesLoaded) return;
    if (initialDefaultAppliedForUserRef.current === user.id) return;
    initialDefaultAppliedForUserRef.current = user.id;
    resetSelectedCategoryToDefault();
  }, [categoriesLoaded, profileLoaded, resetSelectedCategoryToDefault, user]);

  useEffect(() => {
    if (!user) {
      setSuggestionV3Status('disabled');
      return;
    }
    let active = true;
    void getCategorySuggestionStatusV3().then(async (status) => {
      if (!active) return;
      setSuggestionV3Status(status.enabled ? status.status : 'disabled');
      if (status.enabled && status.status === 'uninitialized') {
        setSuggestionV3Status('initializing');
        await initializeCategorySuggestionsV3();
        if (active) setSuggestionV3Status('ready');
      }
    }).catch(error => {
      if (active) setSuggestionV3Status('uninitialized');
      logBackendError(error, OperationType.WRITE, `users/${user.id}/category-suggestions-v3/initialize`);
    });
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    if (!user || !categorySuggestionsV2Ready) {
      setSuggestionAliases([]);
      setSuggestionResult({ status: 'disabled', confidence: 'none', candidates: [], modelVersion: 3 });
      setSuggestionProposalId(null);
      setProposalEligibleId(null);
      return;
    }
    const cached = readCategorySuggestionCache(user.id);
    if (cached.aliases.length > 0) setSuggestionAliases(cached.aliases);
    const unsubscribeAliases = subscribeToCategorySuggestionAliases(user.id, (aliases) => {
      setSuggestionAliases(current => JSON.stringify(current) === JSON.stringify(aliases) ? current : aliases);
      cacheCategorySuggestionAliases(user.id, aliases);
    }, (error) => {
      logBackendError(error, OperationType.GET, `users/${user.id}/category-suggestion-aliases`);
    });
    const unsubscribeStats = subscribeToCategorySuggestionStats(user.id, () => {
      clearCategorySuggestionEvidence(user.id);
      setSuggestionStatsVersion(version => version + 1);
    });
    return () => {
      unsubscribeAliases();
      unsubscribeStats();
    };
  }, [categorySuggestionsV2Ready, user]);

  useEffect(() => {
    if (!user || !categorySuggestionsV2Ready || !note.trim()) {
      setSuggestionResult({ status: suggestionV3Status, confidence: 'none', candidates: [], modelVersion: 3 });
      setSuggestionProposalId(null);
      setProposalEligibleId(null);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await getCategorySuggestionV3(note);
          if (active) {
            setSuggestionResult(result);
            setSuggestionProposalId(result.proposalId || null);
            setProposalEligibleId(null);
          }
        } catch (error) {
          const signals = await deriveCategorySuggestionSignals(user.id, note);
          const local = await getCategorySuggestions({
            userId: user.id,
            note,
            categories,
            aliases: suggestionAliases,
            evidence: readFreshCategorySuggestionEvidence(user.id, signals.map(signal => signal.key)),
          }).catch(() => ({ confidence: 'none' as const, candidates: [], modelVersion: 2 as const }));
          if (active) {
            setSuggestionResult({ status: 'ready', confidence: local.confidence, candidates: local.candidates, modelVersion: 3 });
            setSuggestionProposalId(null);
            setProposalEligibleId(null);
          }
          if (!isNetworkLikeError(error)) {
            logBackendError(error, OperationType.GET, `users/${user.id}/category-suggestions-v2/evidence`);
          }
        }
      })();
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [categories, categorySuggestionsV2Ready, note, suggestionAliases, suggestionStatsVersion, suggestionV3Status, user]);

  const queuedSuggestionsCache = useRef<{
    key: object;
    entries: Record<string, CategorySuggestionV3Result & { note: string }>;
  } | undefined>(undefined);
  const queuedSuggestionsKey = useMemo(() => ({}), [user?.id, categories, suggestionAliases, suggestionStatsVersion]);
  const queuedNotesKey = JSON.stringify(queuedExpenses.map(item => [item.id, String(item.note || '').trim()]));
  const queuedNotes = useMemo(() => JSON.parse(queuedNotesKey) as Array<[string, string]>, [queuedNotesKey]);
  useEffect(() => {
    if (batchSaving) return;
    if (!user || !categorySuggestionsV2Ready || queuedNotes.length === 0) {
      queuedSuggestionsCache.current = undefined;
      setQueuedSuggestionResults({});
      return;
    }

    const cached = queuedSuggestionsCache.current?.key === queuedSuggestionsKey
      ? queuedSuggestionsCache.current.entries : {};
    const entries = Object.fromEntries(queuedNotes.flatMap(([id, note]) =>
      cached[id]?.note === note ? [[id, cached[id]]] : []));
    setQueuedSuggestionResults(entries);
    const unresolved = queuedNotes.filter(([id, note]) => note && !entries[id]);
    if (!unresolved.length) return;

    let active = true;
    const timer = window.setTimeout(async () => {
      for (let offset = 0; offset < unresolved.length && active; offset += 4) {
        const results = await Promise.all(unresolved.slice(offset, offset + 4).map(async ([id, itemNote]) => {
          try {
            const result = await getCategorySuggestionV3(itemNote);
            return [id, { ...result, note: itemNote }] as const;
          } catch (error) {
            if (!isNetworkLikeError(error)) {
              logBackendError(error, OperationType.GET, `users/${user.id}/category-suggestions-v2/batch-evidence`);
            }
            const signals = await deriveCategorySuggestionSignals(user.id, itemNote);
            const result = await getCategorySuggestions({
              userId: user.id, note: itemNote, categories, aliases: suggestionAliases,
              evidence: readFreshCategorySuggestionEvidence(user.id, signals.map(signal => signal.key)),
            }).catch(() => ({ confidence: 'none' as const, candidates: [] }));
            return [id, { status: 'ready', confidence: result.confidence, candidates: result.candidates, modelVersion: 3, note: itemNote }] as const;
          }
        }));
        if (!active) return;
        Object.assign(entries, Object.fromEntries(results));
        queuedSuggestionsCache.current = { key: queuedSuggestionsKey, entries };
        setQueuedSuggestionResults({ ...entries });
      }
    }, 300);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [batchSaving, categories, categorySuggestionsV2Ready, queuedNotes, queuedSuggestionsKey, suggestionAliases, user]);

  useEffect(() => {
    if (!user) return;
    const updatePreference = () => setDashboardVisibilityState(getDashboardVisibility(user.id));
    updatePreference();
    window.addEventListener(DASHBOARD_VISIBILITY_EVENT, updatePreference);
    window.addEventListener('storage', updatePreference);
    return () => {
      window.removeEventListener(DASHBOARD_VISIBILITY_EVENT, updatePreference);
      window.removeEventListener('storage', updatePreference);
    };
  }, [user]);

  useEffect(() => {
    if (!user || !categoriesLoaded) return;
    const selectedIsValid = activeCategories.some(category => category.id === selectedCategory);
    if (!selectedIsValid && selectedCategory) {
      setSelectedCategory('');
      setSelectedCategoryOrigin('none');
      setProposalEligibleId(null);
    }
  }, [activeCategories, categoriesLoaded, selectedCategory, user]);

  useEffect(() => {
    const refreshCategoryMemory = () => setCategoryMemoryVersion(version => version + 1);
    window.addEventListener(CATEGORY_MEMORY_EVENT, refreshCategoryMemory);
    window.addEventListener('storage', refreshCategoryMemory);
    return () => {
      window.removeEventListener(CATEGORY_MEMORY_EVENT, refreshCategoryMemory);
      window.removeEventListener('storage', refreshCategoryMemory);
    };
  }, []);

  const closeQuickAddCategory = useCallback(() => {
    setNewCatName('');
    setShowQuickAdd(false);
  }, []);

  const handleQuickAddCategory = async () => {
    if (addingCat || !user || !newCatName.trim()) return;
    setAddingCat(true);
    try {
      const randomColor = COLORS[Math.floor(Math.random() * COLORS.length)];
      const category = await createCategory(user.id, {
        name: newCatName.trim(),
        icon: AVAILABLE_ICONS[Math.floor(Math.random() * 5)], // Pick a random simple icon
        color: randomColor,
      });
      setCategories(current => current.some(item => item.id === category.id) ? current : [...current, category]);
      chooseCategory(category.id);
      closeQuickAddCategory();
    } catch (error) {
      notify(t('common.error'), 'error');
      logBackendError(error, OperationType.CREATE, `users/${user.id}/categories`);
    } finally {
      setAddingCat(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || quickSavingKey !== null) return;

    const optimisticExpense = buildDraftExpense(quickSaveAttempt?.id);
    if (!optimisticExpense) return;
    const attemptKey = expenseSaveKey(user.id, optimisticExpense);
    const submittedAttempt = quickSaveAttempt && quickSaveAttempt.submitted !== false ? quickSaveAttempt : null;
    const editedRetry = Boolean(submittedAttempt && submittedAttempt.key !== attemptKey);
    const attempt = submittedAttempt ?? { id: optimisticExpense.id, key: attemptKey, submitted: false };

    const { entry, revision } = quickEntry.current;
    const ownsEntry = () => activeSaveUser.current === user.id && quickEntry.current.entry === entry;
    setQuickSavingKey(quickEntryKey);
    setQuickSaveAttempt(attempt);
    setMutationStatus('saving');
    applyOptimisticExpenses([optimisticExpense]);

    const completeEntry = () => {
      if (ownsEntry()) {
        setQuickSaveAttempt(null);
        if (quickEntry.current.revision === revision) {
          setAmountStr('');
          setNote('');
          resetSelectedCategoryToDefault();
        }
        quickEntry.current.entry++;
      }
      setMutationStatus('idle');
    };
    const failEntry = (message = t('common.error')) => {
      rollbackOptimisticExpenses([optimisticExpense.id], true);
      setMutationStatus('error');
      notify(message, 'error');
    };
    const saveOffline = (neverSubmitted?: boolean) => {
      if (editedRetry) failEntry(t('dashboard.quickRetryOnline'));
      else if (queueOfflineExpenses([{ ...optimisticExpense, neverSubmitted }], t('undo.addedExpense'))) completeEntry();
      else failEntry();
    };
    const finishSave = (savedExpense: Awaited<ReturnType<typeof createExpense>>, confirmationOnly = false) => {
      if (activeSaveUser.current !== user.id) return;
      if (expenseSaveKey(user.id, savedExpense) !== attemptKey) {
        failEntry(t('dashboard.quickSaveConflict'));
        if (!savedExpense.deletedAt) updateLocalExpense(savedExpense);
        return;
      }
      if (savedExpense.deletedAt) {
        rollbackOptimisticExpenses([optimisticExpense.id]);
        if (ownsEntry() && quickEntry.current.revision !== revision) {
          setQuickSaveAttempt({ id: optimisticExpense.id, key: attemptKey, submitted: true });
          failEntry(t('dashboard.quickSaveCancelled'));
          return;
        }
      } else {
        updateLocalExpense(savedExpense);
        if (!confirmationOnly) registerUndo({
          label: t('undo.addedExpense'),
          undo: async () => { await deleteExpense(user.id, savedExpense.id); },
        });
        if (!confirmationOnly) recordMemoryForExpenses([optimisticExpense]);
      }
      completeEntry();
    };

    try {
      if (knownOffline) {
        saveOffline(!quickSaveAttempt || quickSaveAttempt.submitted === false);
        return;
      }
      if (submittedAttempt) {
        const records = await fetchExpensesByIds(user.id, [optimisticExpense.id]).catch(() => null);
        if (activeSaveUser.current !== user.id) return;
        if (!records) {
          saveOffline();
          return;
        }
        if (records[0]) {
          finishSave(records[0], true);
          return;
        }
      }
      if (ownsEntry()) setQuickSaveAttempt({ id: optimisticExpense.id, key: attemptKey, submitted: true });
      if (categorySuggestionsV2Ready) {
        const result = await saveExpenseV3(optimisticExpense, optimisticExpense.suggestionProposalId);
        finishSave(result.records[0], !result.createdIds?.includes(optimisticExpense.id));
      } else {
        finishSave(await createExpense(user.id, optimisticExpense, optimisticExpense.id));
      }
    } catch (error) {
      if (activeSaveUser.current !== user.id) return;
      if (isUnconfirmedSave(error) || (quickSaveAttempt && (error as { code?: string })?.code === '23505')) {
        const records = await fetchExpensesByIds(user.id, [optimisticExpense.id]).catch(() => null);
        if (activeSaveUser.current !== user.id) return;
        if (records?.[0]) {
          finishSave(records[0], true);
        } else {
          saveOffline();
        }
        return;
      }
      const message = (error as { message?: string })?.message;
      if (ownsEntry() && !submittedAttempt && message !== 'EXPENSE_CANCELLED' && message !== 'OFFLINE_DRAFT_CONFLICT') setQuickSaveAttempt(null);
      console.error('Failed to save expense:', error);
      failEntry(message === 'EXPENSE_CANCELLED' ? t('dashboard.quickSaveCancelled')
        : message === 'OFFLINE_DRAFT_CONFLICT' ? t('dashboard.quickSaveConflict') : t('common.error'));
    } finally {
      if (activeSaveUser.current === user.id) setQuickSavingKey(null);
    }
  };

  const handleAddToBatch = () => {
    if (quickSavingKey !== null) return;
    const draft = buildDraftExpense(quickSaveAttempt?.id, {
      includeDefaultCategory: Boolean(quickSaveAttempt),
      requireCategory: false,
    });
    if (!draft) return;

    const item = quickSaveAttempt && quickSaveAttempt.submitted !== false
      ? { ...draft, submittedKey: quickSaveAttempt.key } : draft;
    setQueuedExpenses(current => current.some(row => row.id === item.id)
      ? current : [...current, { ...item, needsReview: !item.note.trim() }]);
    quickEntry.current.entry++;
    setQuickSaveAttempt(null);
    setAmountStr('');
    setNote('');
  };

  const resolveQuickEntryCategoryId = useCallback(() => '', []);

  const appendQuickEntryLinesToBatch = useCallback((text: string) => {
    if (!user || !looksLikeMultilineQuickEntry(text)) return false;
    const parsed = parseQuickEntryLines(text, {
      userId: user.id,
      defaultDate: date,
      defaultCategoryId: '',
      resolveCategoryId: resolveQuickEntryCategoryId,
    });
    if (parsed.length === 0) return false;

    quickEntry.current.entry++;
    const now = new Date().toISOString();
    setQueuedExpenses((current) => [
      ...current,
      ...parsed.map(item => ({
        ...item,
        userId: user.id,
        createdAt: now,
        updatedAt: now,
        pending: true,
      })),
    ]);
    setAmountStr('');
    setNote('');
    setQuickSaveAttempt(null);
    return true;
  }, [date, resolveQuickEntryCategoryId, user]);

  const handleQuickEntryPaste = (event: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const text = event.clipboardData.getData('text');
    if (appendQuickEntryLinesToBatch(text)) {
      event.preventDefault();
    }
  };

  const handleNoteChange = (value: string) => {
    setSuggestionProposalId(null);
    setProposalEligibleId(null);
    if (value.includes('\n') && appendQuickEntryLinesToBatch(value)) {
      return;
    }
    setNote(value);
  };

  const updateQueuedExpense = (id: string, updates: Record<string, any>) => {
    setQueuedExpenses((current) => current.map(item => {
      if (item.id !== id) return item;
      const next = { ...item, ...updates };
      if ('date' in updates) {
        next.timestamp = dateToTimestamp(next.date);
      }
      if ('amount' in updates || 'categoryId' in updates || 'date' in updates || 'note' in updates) {
        next.needsReview = false;
      }
      return next;
    }));
  };

  const handleQueuedAmountChange = (id: string, amountInput: string) => {
    updateQueuedExpense(id, { amountInput, amount: parseSmartAmount(amountInput) });
  };

  const handleRemoveQueuedExpense = (id: string) => {
    setQueuedExpenses((current) => current.filter(item => item.id !== id));
  };

  const handleClearQueuedExpenses = () => {
    if (queuedExpenses.length === 0) return;
    if (confirm(t('dashboard.batchClearConfirm'))) {
      setQueuedExpenses([]);
    }
  };

  const handleApplyDateToBatch = () => {
    setQueuedExpenses((current) => current.map(item => ({
      ...item,
      date,
      timestamp: dateToTimestamp(date),
      needsReview: false,
    })));
  };

  const handleApplyCategoryToBatch = () => {
    if (!selectedCategory) return;
    setQueuedExpenses((current) => current.map(item => ({
      ...item,
      categoryId: selectedCategory,
      needsReview: false,
    })));
  };

  const handleSaveBatch = async () => {
    if (!user || queuedExpenses.length === 0 || batchSaving) return;
    if (hasInvalidQueuedExpense) {
      notify(t('dashboard.batchFixRequired'), 'error');
      return;
    }

    const itemsToSave = queuedExpenses.map(item => {
      return {
        ...item,
        amount: parseQueuedExpenseAmount(item.amount, item.amountInput),
        categoryId: resolveQueuedExpenseCategoryId(categories, item.categoryId) as string,
        note: String(item.note || '').trim(),
        timestamp: dateToTimestamp(item.date),
        suggestionProposalId: queuedSuggestionResults[item.id]?.note === String(item.note || '').trim()
          ? queuedSuggestionResults[item.id]?.proposalId || null
          : null,
      };
    });
    setBatchSaving(true);
    setMutationStatus('saving');
    applyOptimisticExpenses(itemsToSave);

    const savedIds: string[] = [];
    const newlySavedIds = new Set<string>();
    const conflictingRecords = new Map<string, Awaited<ReturnType<typeof createExpense>>>();
    const submitted = new Map(itemsToSave.map(item => [item.id, expenseSaveKey(user.id, item)]));
    const sentIds = new Set<string>();
    let pending: typeof itemsToSave = [];
    let rejected: typeof itemsToSave = [];
    const dequeue = (items: { id: string }[]) => {
      const ids = new Set(items.map(item => item.id));
      setQueuedExpenses(current => current.filter(item => !ids.has(item.id)));
    };
    const applyConfirmed = (records: Awaited<ReturnType<typeof createExpenses>>, createdIds: readonly string[] = []) => {
      if (activeSaveUser.current !== user.id) return;
      const matching = [];
      for (const record of records) {
        if (submitted.get(record.id) !== expenseSaveKey(user.id, record)) {
          conflictingRecords.set(record.id, record);
          continue;
        }
        matching.push(record);
        if (record.deletedAt) {
          rollbackOptimisticExpenses([record.id]);
        } else {
          updateLocalExpense(record);
          savedIds.push(record.id);
          if (createdIds.includes(record.id)) newlySavedIds.add(record.id);
        }
      }
      dequeue(matching);
    };
    try {
      for (let offset = 0; offset < itemsToSave.length; offset += 100) {
        if (activeSaveUser.current !== user.id) return;
        const batch = itemsToSave.slice(offset, offset + 100);
        if (knownOffline) {
          pending = itemsToSave.slice(offset);
          break;
        }
        try {
          batch.forEach(item => sentIds.add(item.id));
          if (categorySuggestionsV2Ready) {
            const result = await saveExpensesV3(batch);
            applyConfirmed(result.records, result.createdIds ?? []);
          } else {
            const records = await createExpenses(user.id, batch);
            applyConfirmed(records, records.map(record => record.id));
          }
        } catch (error) {
          if (isUnconfirmedSave(error) || (error as { code?: string })?.code === '23505') {
            const known = await fetchExpensesByIds(user.id, batch.map(item => item.id)).catch(() => []);
            if (activeSaveUser.current !== user.id) return;
            applyConfirmed(known);
            const knownIds = new Set(known.map(item => item.id));
            pending = itemsToSave.slice(offset).filter(item => !knownIds.has(item.id));
            const uncertain = new Set(batch.filter(item => !knownIds.has(item.id)).map(item => item.id));
            setQueuedExpenses(current => current.map(item => uncertain.has(item.id) && !item.submittedKey
              ? { ...item, submittedKey: submitted.get(item.id) } : item));
          } else {
            console.error('Failed to save batch expenses:', error);
            rejected = itemsToSave.slice(offset);
          }
          break;
        }
      }

      if (activeSaveUser.current !== user.id) return;
      const editedRetries = pending.filter(item => item.submittedKey && item.submittedKey !== submitted.get(item.id));
      rejected.push(...editedRetries);
      const rejectedIds = new Set(rejected.map(item => item.id));
      pending = pending.filter(item => !rejectedIds.has(item.id));
      if (pending.length) {
        if (queueOfflineExpenses(pending.map(item => ({
          ...item, neverSubmitted: !item.submittedKey && !sentIds.has(item.id),
        })))) {
          dequeue(pending);
          notify(t('dashboard.batchPending', { saved: savedIds.length, pending: pending.length }), 'success');
        } else {
          rejected.push(...pending);
          pending = [];
        }
      }
      if (rejected.length) {
        rollbackOptimisticExpenses(rejected.map(item => item.id), true);
        notify(editedRetries.length === rejected.length
          ? t('dashboard.quickRetryOnline')
          : t('dashboard.batchPartial', { saved: savedIds.length, remaining: rejected.length }), 'error');
      }
      if (conflictingRecords.size) {
        setQueuedExpenses(current => current.map(item => {
          const record = conflictingRecords.get(item.id);
          return record ? { ...item, submittedKey: expenseSaveKey(user.id, record) } : item;
        }));
        rollbackOptimisticExpenses([...conflictingRecords.keys()]);
        for (const record of conflictingRecords.values()) {
          if (!record.deletedAt) updateLocalExpense(record);
        }
        notify(t('dashboard.batchSaveConflict'), 'error');
      }
      const pendingIds = pending.map(item => item.id);
      const confirmed = newlySavedIds;
      recordMemoryForExpenses(itemsToSave.filter(item => confirmed.has(item.id)));
      const undoSavedIds = [...new Set(savedIds.filter(id => newlySavedIds.has(id)))];
      if (undoSavedIds.length || pendingIds.length) {
        registerUndo({
          label: t('undo.addedBatch', { count: undoSavedIds.length + pendingIds.length }),
          undo: async () => {
            rollbackOptimisticExpenses(pendingIds);
            await Promise.all([
              ...undoSavedIds.map(id => deleteExpense(user.id, id)),
              ...pendingIds.map(id => discardDraft(id)),
            ]);
          },
        });
      }
      setMutationStatus(rejected.length || conflictingRecords.size ? 'error' : 'idle');
    } finally {
      if (activeSaveUser.current === user.id) setBatchSaving(false);
    }
  };

  const handleAmountChange = (e: React.ChangeEvent<HTMLInputElement>, setter: (v: string) => void) => {
    setter(e.target.value);
  };

  const startEditingExpense = (expense: any, trigger?: HTMLElement | null) => {
    captureEditTrigger(trigger);
    setEditingExpense(expense);
    setEditAmountStr(new Intl.NumberFormat('vi-VN').format(expense.amount));
    setEditDate(expense.date);
    setEditCategory(expense.categoryId || selectedCategory);
    setEditNote(expense.note || '');
  };

  const cancelEditingExpense = () => {
    setEditingExpense(null);
    setEditAmountStr('');
    setEditDate('');
    setEditCategory('');
    setEditNote('');
  };
  const { dialogRef: editDialogRef, captureTrigger: captureEditTrigger } = useDialogFocus<HTMLFormElement>(Boolean(editingExpense), cancelEditingExpense);

  const handleUpdateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editingExpense || !editCategory) return;

    const amount = parseAmount(editAmountStr);
    if (amount <= 0) return;

    const previousExpense = editingExpense;
    const optimisticExpense = {
      ...editingExpense,
      amount,
      categoryId: editCategory,
      date: editDate,
      timestamp: dateToTimestamp(editDate),
      note: editNote.trim(),
      pending: true,
    };

    setSavingEdit(true);
    setMutationStatus('saving');
    updateLocalExpense(optimisticExpense);

    try {
      const updated = await updateExpense(user.id, editingExpense.id, {
        amount: optimisticExpense.amount,
        categoryId: optimisticExpense.categoryId,
        date: optimisticExpense.date,
        timestamp: optimisticExpense.timestamp,
        note: optimisticExpense.note,
      });
      updateLocalExpense(updated);
      registerUndo({
        label: t('undo.updatedExpense'),
        undo: async () => {
          await updateExpense(user.id, previousExpense.id, {
            amount: previousExpense.amount,
            categoryId: previousExpense.categoryId,
            date: previousExpense.date,
            timestamp: previousExpense.timestamp,
            note: previousExpense.note || '',
          });
        },
      });
      setMutationStatus('idle');
      cancelEditingExpense();
    } catch (error) {
      updateLocalExpense(previousExpense);
      setMutationStatus('error');
      console.error('Failed to update expense:', error);
      notify(t('common.error'), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (expense: any, closeEditor = false) => {
    if (!user) return;
    if (confirm(t('dashboard.deleteConfirm'))) {
      try {
         setMutationStatus('saving');
         removeLocalExpenses([expense.id]);
         await deleteExpense(user.id, expense.id);
         registerUndo({
           label: t('undo.deletedExpense'),
           undo: async () => {
             await restoreExpense(user.id, expense.id);
           },
         });
         if (closeEditor) cancelEditingExpense();
         setMutationStatus('idle');
      } catch (error) {
         updateLocalExpense(expense);
         setMutationStatus('error');
         logBackendError(error, OperationType.DELETE, `users/${user.id}/expenses/${expense.id}`);
      }
    }
  };

  const currentAmount = useMemo(() => parseSmartAmount(amountStr), [amountStr]);
  const clearQuickEntryDraft = useCallback(() => {
    quickEntry.current.entry++;
    setAmountStr('');
    setNote('');
    setQuickSaveAttempt(null);
  }, []);
  const quickEntryShortcutHandler = useQuickEntryShortcuts({
    canSave: currentAmount > 0,
    canAddToBatch: currentAmount > 0,
    showQuickAdd,
    onSave: () => quickEntryFormRef.current?.requestSubmit(),
    onAddToBatch: handleAddToBatch,
    onClearDraft: clearQuickEntryDraft,
    onCloseQuickAdd: closeQuickAddCategory,
  });
  const monthDifference = monthlyTotal - previousMonthTotal;
  const monthDifferencePercent = previousMonthTotal > 0
    ? Math.round((Math.abs(monthDifference) / previousMonthTotal) * 100)
    : null;
  const monthComparisonStatus =
    previousMonthTotal === 0 && monthlyTotal === 0 ? 'empty' :
    previousMonthTotal === 0 ? 'new' :
    monthDifference > 0 ? 'up' :
    monthDifference < 0 ? 'down' :
    'same';

  const topCategories = useMemo(() => {
    const totals = new Map<string, { id: string; amount: number; count: number; name: string; color: string; icon: string }>();

    linkedCurrentMonthExpenses.forEach(expense => {
      const id = expense.categoryId || 'unknown';
      const category = categories.find(cat => cat.id === expense.categoryId);
      const current = totals.get(id) || {
        id,
        amount: 0,
        count: 0,
        name: category?.name || t('dashboard.unknownCategory'),
        color: category?.color || '#94a3b8',
        icon: category?.icon || 'HelpCircle',
      };
      current.amount += expense.amount;
      current.count += 1;
      totals.set(id, current);
    });

    return Array.from(totals.values())
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 3);
  }, [linkedCurrentMonthExpenses, categories, t]);

  const unusualSpendingSuggestion = useMemo(() => {
    if (!selectedCategory || currentAmount <= 0) return null;
    const anomaly = detectSpendingAnomaly({
      amount: currentAmount,
      categoryId: selectedCategory,
      date,
    }, linkedHistoricalExpenses);
    if (!anomaly) return null;
    const category = categories.find(cat => cat.id === selectedCategory);
    return {
      baseline: anomaly.baseline,
      categoryName: category?.name || t('dashboard.unknownCategory'),
      multiplier: anomaly.multiple.toFixed(1),
    };
  }, [categories, currentAmount, date, linkedHistoricalExpenses, selectedCategory, t]);

  useEffect(() => {
    if (!highlightedDraftId || !offlineDrafts.some(draft => draft.id === highlightedDraftId)) return;
    document.getElementById(`offline-draft-${highlightedDraftId}`)?.scrollIntoView({ block: 'center' });
  }, [highlightedDraftId, offlineDrafts]);

  const noteCategorySuggestion = useMemo(() => {
    if (categorySuggestionsV2Ready) return null;
    const bestSmartCategory = getBestCategoryScore(
      smartCategoryScores.filter(item =>
        item.category.id !== selectedCategory &&
        (item.reasons.includes('memory') || item.reasons.includes('history'))
      ),
      45
    );
    if (bestSmartCategory) {
      return {
        category: bestSmartCategory.category,
        matches: bestSmartCategory.matchedTokens.slice(0, 3),
      };
    }

    const tokens = getNoteTokens(note);
    if (tokens.length === 0 || linkedHistoricalExpenses.length === 0) return null;

    const tokenSet = new Set(tokens);
    const scores = new Map<string, { score: number; count: number; matches: Set<string> }>();

    linkedHistoricalExpenses.forEach(expense => {
      if (!expense.categoryId || expense.categoryId === selectedCategory || !expense.note) return;
      const category = categories.find(cat => cat.id === expense.categoryId);
      if (!category) return;

      const historicalTokens = new Set(getNoteTokens(expense.note));
      const matchedTokens = Array.from(tokenSet).filter(token => historicalTokens.has(token));
      if (matchedTokens.length === 0) return;

      const current = scores.get(expense.categoryId) || { score: 0, count: 0, matches: new Set<string>() };
      current.score += matchedTokens.length;
      current.count += 1;
      matchedTokens.forEach(token => current.matches.add(token));
      scores.set(expense.categoryId, current);
    });

    const ranked = Array.from(scores.entries()).sort(([, left], [, right]) =>
      right.score - left.score || right.count - left.count
    );
    const [best, second] = ranked;
    if (!best || best[1].score === 0) return null;
    if (second && second[1].score === best[1].score && second[1].count === best[1].count) return null;

    const category = categories.find(cat => cat.id === best[0]);
    if (!category) return null;

    return {
      category,
      matches: Array.from(best[1].matches).slice(0, 3),
    };
  }, [categories, categorySuggestionsV2Ready, linkedHistoricalExpenses, note, selectedCategory, smartCategoryScores]);

  const visibleCategorySuggestions = useMemo(() => {
    if (categorySuggestionsV2Ready) {
      return suggestionResult.candidates
        .slice(0, suggestionResult.confidence === 'high' ? 1 : 3)
        .filter(candidate => candidate.categoryId !== selectedCategory)
        .map(candidate => ({
          candidate,
          category: categories.find(category => category.id === candidate.categoryId),
        }))
        .filter((item): item is { candidate: CategorySuggestionResult['candidates'][number]; category: any } => Boolean(item.category));
    }
    return [];
  }, [categories, categorySuggestionsV2Ready, selectedCategory, suggestionResult.candidates]);

  const personalInsights = useMemo(() => buildPersonalInsights({
    currentMonthExpenses: linkedCurrentMonthExpenses,
    previousMonthExpenses: linkedPreviousMonthExpenses,
    historicalExpenses: linkedHistoricalExpenses,
    categories,
    budget,
    t,
    formatCurrency: formatPrivateCurrency,
    locale: currentLocale,
  }), [budget, categories, currentLocale, formatPrivateCurrency, linkedCurrentMonthExpenses, linkedHistoricalExpenses, linkedPreviousMonthExpenses, t]);

  const getInsightToneClass = (severity: string) => {
    if (severity === 'danger') return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/20 dark:text-rose-300';
    if (severity === 'warning') return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300';
    if (severity === 'positive') return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-300';
    return 'border-primary/20 bg-primary/5 text-primary';
  };

  const monthlyTotalLabel = formatPrivateCurrency(monthlyTotal);
  const monthlyLargestLabel = formatPrivateCurrency(monthlyLargest);

  return (
    <div className="w-full space-y-5 sm:space-y-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-balance text-2xl font-semibold text-[#1F1E1B] dark:text-white sm:text-3xl">{t('dashboard.overview')}</h1>
          <p className="mt-1 text-pretty text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.welcome')}</p>
        </div>
        <div className="flex items-center gap-2">
          <div role="status" aria-live="polite" className={cn(
            "flex items-center gap-2 px-2 py-2 text-xs font-medium",
            displaySyncStatus === 'error' ? "border-rose-200 text-rose-700 dark:text-rose-400" :
            displaySyncStatus === 'offline' ? "border-amber-200 text-amber-700 dark:text-amber-300" :
            displaySyncStatus === 'queued' || offlineDrafts.length > 0 ? "border-sky-200 text-sky-700 dark:text-sky-300" :
            "text-[#6F6B64] dark:text-[#B8B2A9]"
          )}>
            <span className={cn(
              "size-2 rounded-full",
              displaySyncStatus === 'saving' ? "bg-amber-500" :
              displaySyncStatus === 'error' ? "bg-rose-500" :
              displaySyncStatus === 'offline' ? "bg-amber-500" :
              displaySyncStatus === 'queued' || offlineDrafts.length > 0 ? "bg-sky-500" :
              "bg-emerald-500"
            )}></span>
            <span>{getSyncLabel()}</span>
          </div>
          <button
            type="button"
            onClick={() => dashboardDialogRef.current?.showModal()}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#E6E2DC] bg-white px-3 text-sm font-medium text-[#4F4B45] hover:bg-[#F1EFEB] dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-[#D4CEC5] dark:hover:bg-[#292723]"
          >
            {getIcon('LayoutGrid', 16)}
            {t('dashboard.customize')}
          </button>
        </div>
      </div>

      {offlineDrafts.length > 0 && (
        <div id="offline-drafts" className="rounded-3xl border border-sky-200 bg-sky-50/80 p-4 dark:border-sky-900/50 dark:bg-sky-950/20">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white text-sky-600 dark:bg-gray-950">
                {getIcon('CloudOff', 18)}
              </span>
              <div>
                <p className="text-sm font-black text-gray-900 dark:text-white">
                  {t('dashboard.offlineDraftTitle', { count: offlineDrafts.length })}
                </p>
                <p className="mt-1 text-xs font-bold text-gray-600 dark:text-gray-300">
                  {t('dashboard.offlineDraftSubtitle')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void syncNow()}
              disabled={offlineSyncing}
              className="rounded-2xl bg-primary px-5 py-3 text-xs font-black uppercase tracking-widest text-primary-foreground disabled:opacity-50"
            >
              {offlineSyncing ? t('dashboard.offlineSyncing') : t('dashboard.offlineSyncNow')}
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
            {displayedOfflineDrafts.map(draft => {
              const cat = categories.find(category => category.id === draft.categoryId);
              return (
                <div id={`offline-draft-${draft.id}`} key={draft.id} className={cn(
                  "flex items-center justify-between gap-3 rounded-2xl border border-white/80 bg-white/80 px-3 py-2 dark:border-gray-800 dark:bg-gray-950/50",
                  highlightedDraftId === draft.id && "ring-2 ring-primary"
                )}>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gray-50 dark:bg-black" style={{ color: cat?.color }}>
                      {cat ? getIcon(cat.icon, 15) : getIcon('HelpCircle', 15)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-black text-gray-900 dark:text-white">{cat?.name || t('dashboard.unknownCategory')}</p>
                      <p className="truncate text-[10px] font-bold text-gray-500 dark:text-gray-300">
                        {draft.date} · {formatPrivateCurrency(draft.amount)}
                        {draft.lastError ? ` · ${t('dashboard.offlineNeedsReview')}` : ''}
                      </p>
                      {hasOfflineDraftConflict(draft) && (
                        <p className="text-[10px] text-rose-700 dark:text-rose-300">{t('dashboard.batchSaveConflict')}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {draft.lastError && (
                      <>
                        <select
                          aria-label={t('dashboard.offlineChooseCategory')}
                          value={activeCategories.some(category => category.id === draft.categoryId) ? draft.categoryId : ''}
                          onChange={(event) => updateDraft(draft.id, { categoryId: event.target.value })}
                          className="max-w-28 rounded-lg border border-gray-200 bg-white px-2 py-1 text-[10px] font-bold text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                        >
                          <option value="">{t('dashboard.offlineChooseCategory')}</option>
                          {activeCategories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                        </select>
                        <button
                          type="button"
                          aria-label={t('dashboard.offlineRetry')}
                          onClick={() => void retryDraft(draft.id)}
                          disabled={offlineSyncing || !activeCategories.some(category => category.id === draft.categoryId)}
                          className="flex h-8 items-center justify-center rounded-xl px-2 text-[10px] font-black text-primary hover:bg-primary/10 disabled:opacity-50"
                        >
                          {t('dashboard.offlineRetry')}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label={t('common.delete')}
                      onClick={() => void handleRemoveOfflineDraft(draft)}
                      className="flex h-8 w-8 items-center justify-center rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20"
                    >
                      {getIcon('Trash2', 15)}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-5 sm:gap-6">
        <div className="contents">
          <div className="order-1 rounded-2xl border border-[#E6E2DC] bg-white p-4 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-4">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">{getIcon('Zap', 16)}</span>
                {t('dashboard.quickAdd')}
              </h2>
            </div>

            <form ref={quickEntryFormRef} onSubmit={handleSubmit} onKeyDown={quickEntryShortcutHandler} className="space-y-4">
            <div>
               <label htmlFor="quick-entry-amount" className="mb-2 block text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.amountLabel')}</label>
               <input
                 id="quick-entry-amount"
                 type="text"
                 required
                 placeholder={t('dashboard.amountPlaceholder')}
                 value={amountStr}
                 onChange={(e) => setAmountStr(e.target.value)}
                 onPaste={handleQuickEntryPaste}
                 className="block w-full rounded-xl border border-[#E6E2DC] bg-white px-4 py-3.5 text-2xl font-semibold tabular-nums text-[#1F1E1B] outline-none placeholder:text-[#6F6B64] focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-[#34312D] dark:bg-[#151412] dark:text-white dark:placeholder:text-[#B8B2A9]"
               />
               {amountStr && currentAmount > 0 && (
                 <p className="mt-2 px-1 text-xs font-medium text-primary">
                   {t('dashboard.recorded')}: {formatPrivateCurrency(currentAmount)}
                 </p>
               )}
               {unusualSpendingSuggestion && (
                 <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300">
                   <span className="mt-0.5 shrink-0">{getIcon('AlertTriangle', 16)}</span>
                   <span>
                     {t('dashboard.unusualSpendingMessage', {
                       category: unusualSpendingSuggestion.categoryName,
                       multiple: unusualSpendingSuggestion.multiplier,
                       average: formatPrivateCurrency(unusualSpendingSuggestion.baseline),
                     })}
                   </span>
                 </div>
               )}
            </div>

            <div>
               <label htmlFor="quick-entry-category" className="mb-2 block text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.categoryLabel')}</label>
               <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                 <div className="relative min-w-0 flex-1">
                   <select
                    id="quick-entry-category"
                    required
                    value={selectedCategory}
                    onChange={event => chooseCategory(event.target.value)}
                    disabled={!categoriesLoaded || !profileLoaded}
                    className="h-[50px] min-h-[50px] w-full appearance-none rounded-xl border border-[#E6E2DC] bg-white px-4 pr-12 text-base text-[#1F1E1B] outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 dark:border-[#34312D] dark:bg-[#151412] dark:text-white sm:h-auto sm:min-h-11 sm:appearance-auto sm:px-3 sm:text-sm"
                   >
                     <option value="" disabled>{t('dashboard.categoryLabel')}</option>
                     {smartSortedCategories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                   </select>
                   <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-[#6F6B64] dark:text-[#B8B2A9] sm:hidden">
                     {getIcon('ChevronDown', 18)}
                   </span>
                 </div>
                 {showQuickAdd ? (
                   <div className="flex min-w-0 flex-1 items-center gap-2">
                     <input
                       type="text"
                       autoFocus
                       data-quick-add-category="true"
                       aria-label={t('dashboard.categoryName')}
                       placeholder={t('dashboard.categoryName')}
                       disabled={addingCat}
                       className="min-h-12 min-w-0 flex-1 rounded-xl border border-primary/30 bg-white px-4 text-base outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60 dark:bg-[#151412] sm:min-h-11 sm:px-3 sm:text-sm"
                       value={newCatName}
                       onChange={event => setNewCatName(event.target.value)}
                       onKeyDown={event => {
                         if (event.key === 'Enter') {
                           event.preventDefault();
                           void handleQuickAddCategory();
                         } else if (event.key === 'Escape') {
                           closeQuickAddCategory();
                         }
                       }}
                     />
                     <button type="button" onClick={handleQuickAddCategory} aria-label={t('settings.saveCategory')} disabled={addingCat || !newCatName.trim()} className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary disabled:opacity-50">
                       {getIcon('Check', 17)}
                     </button>
                     <button type="button" onClick={closeQuickAddCategory} aria-label={t('common.cancel')} disabled={addingCat} className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-[#E6E2DC] text-[#6F6B64] disabled:opacity-50 dark:border-[#34312D] dark:text-[#B8B2A9]">
                       {getIcon('X', 17)}
                     </button>
                   </div>
                 ) : (
                   <button type="button" onClick={() => setShowQuickAdd(true)} className="inline-flex min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#E6E2DC] px-4 text-base font-medium text-[#6F6B64] hover:border-primary hover:text-primary dark:border-[#34312D] dark:text-[#B8B2A9] sm:min-h-11 sm:px-3 sm:text-sm">
                     {getIcon('Plus', 16)}
                     {t('dashboard.newCategory')}
                   </button>
                 )}
               </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
               <div>
                 <label htmlFor="quick-entry-date" className="mb-2 block text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.dateLabel')}</label>
                 <input
                   id="quick-entry-date"
                   type="date"
                   required
                   value={date}
                   onChange={(e) => setDate(e.target.value)}
                   className="block w-full max-w-full appearance-none min-w-0 px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none transition-all text-base sm:text-sm"
                 />
               </div>
               <div>
                 <label htmlFor="quick-entry-note" className="mb-2 block text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.noteLabel')}</label>
                 <textarea
                   id="quick-entry-note"
                   rows={1}
                   placeholder={t('dashboard.notePlaceholder')}
                   value={note}
                   onChange={(e) => handleNoteChange(e.target.value)}
                   onPaste={handleQuickEntryPaste}
                   className="block w-full resize-none px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none placeholder-gray-300 dark:placeholder-gray-400 transition-all text-base sm:text-sm"
                   maxLength={100}
                 />
                 {suggestionV3Status === 'initializing' && (
                   <p className="mt-2 text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.suggestionPreparing')}</p>
                 )}
                 {visibleCategorySuggestions.length > 0 && (
                   <div className="mt-2 flex flex-wrap gap-2" aria-label={t('dashboard.noteCategorySuggestion', { category: '' })}>
                     {visibleCategorySuggestions.map(({ candidate, category }) => (
                       <button
                         key={candidate?.categoryId || category.id}
                         type="button"
                         onClick={() => chooseCategory(category.id)}
                         className="inline-flex max-w-full items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-xs font-black text-primary transition-all hover:bg-primary/10"
                       >
                         <span className="shrink-0">{getIcon(category.icon, 14)}</span>
                        <span className="truncate">
                          {t('dashboard.noteCategorySuggestion', { category: category.name })}
                        </span>
                        {candidate && (
                          <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold">
                            {t(`dashboard.categorySuggestionReason.${candidate.reasonKey}`)}
                          </span>
                        )}
                      </button>
                     ))}
                   </div>
                 )}
               </div>
            </div>

            {queuedExpenses.length > 0 && (
              <fieldset disabled={batchSaving} className="min-w-0 rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-primary">
                      {t('dashboard.batchQueueTitle')} ({queuedExpenses.length})
                    </p>
                    <p className="mt-1 text-xs font-black text-gray-900 dark:text-white">
                      {t('dashboard.batchTotal')}: {formatPrivateCurrency(queuedExpenses.reduce((sum, item) => sum + item.amount, 0))}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleApplyDateToBatch}
                      className="rounded-xl border border-primary/20 bg-white/70 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-primary hover:bg-white dark:bg-gray-950/40 dark:hover:bg-gray-900"
                    >
                      {t('dashboard.applyDateToBatch')}
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyCategoryToBatch}
                      disabled={!selectedCategory}
                      className="rounded-xl border border-primary/20 bg-white/70 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-primary hover:bg-white disabled:opacity-50 dark:bg-gray-950/40 dark:hover:bg-gray-900"
                    >
                      {t('dashboard.applyCategoryToBatch')}
                    </button>
                    <button
                      type="button"
                      onClick={handleClearQueuedExpenses}
                      className="rounded-xl border border-rose-200 bg-white/70 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:bg-gray-950/40 dark:text-rose-400 dark:hover:bg-rose-950/20"
                    >
                      {t('dashboard.clearBatch')}
                    </button>
                  </div>
                </div>

                <div className="space-y-3 md:hidden">
                  {queuedExpenses.map(item => {
                    const cat = categories.find(c => c.id === item.categoryId);
                    const warnings = getQueuedExpenseWarnings(item);
                    return (
                      <div key={item.id} className="rounded-2xl border border-gray-200 bg-white/85 p-3 dark:border-gray-700 dark:bg-gray-950/60">
                        <div className="mb-3 flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-50 dark:bg-black" style={{ color: cat?.color }}>
                              {cat ? getIcon(cat.icon, 16) : getIcon('HelpCircle', 16)}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-black text-gray-900 dark:text-white">{cat?.name || t('dashboard.unknownCategory')}</p>
                              <p className="text-[10px] font-black uppercase tracking-wider text-gray-400 dark:text-gray-300">{item.date}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label={t('dashboard.deleteAction')}
                            onClick={() => handleRemoveQueuedExpense(item.id)}
                            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-rose-500 transition-all hover:bg-rose-50 dark:hover:bg-rose-950/20"
                          >
                            {getIcon('Trash2', 17)}
                          </button>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          <input
                            aria-label={t('dashboard.batchAmount')}
                            type="text"
                            inputMode="numeric"
                            value={item.amountInput ?? String(item.amount || '')}
                            onChange={(e) => handleQueuedAmountChange(item.id, e.target.value)}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 text-right font-black text-rose-700 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-rose-400"
                          />
                          <select
                            aria-label={t('dashboard.batchCategory')}
                            value={item.categoryId || ''}
                            onChange={(e) => updateQueuedExpense(item.id, { categoryId: e.target.value })}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 font-black text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                          >
                            <option value="">{t('dashboard.batchWarningCategory')}</option>
                            {activeCategories.map(category => (
                              <option key={category.id} value={category.id}>{category.name}</option>
                            ))}
                          </select>
                          {categorySuggestionsV2Ready && queuedSuggestionResults[item.id]?.note === String(item.note || '').trim() && queuedSuggestionResults[item.id]?.confidence !== 'none' && (
                            <div className="flex flex-wrap gap-1.5">
                              {queuedSuggestionResults[item.id].candidates
                                .slice(0, queuedSuggestionResults[item.id].confidence === 'high' ? 1 : 3)
                                .map((candidate) => {
                                  const suggestionCategory = categories.find((value) => value.id === candidate.categoryId);
                                  if (!suggestionCategory) return null;
                                  return (
                                    <button
                                      key={candidate.categoryId}
                                      type="button"
                                      onClick={() => updateQueuedExpense(item.id, {
                                        categoryId: candidate.categoryId,
                                        suggestionContext: {
                                          suggestedCategoryId: candidate.categoryId,
                                          confidence: queuedSuggestionResults[item.id].confidence,
                                          source: candidate.source,
                                        },
                                      })}
                                      className="rounded-lg border border-primary/20 bg-primary/5 px-2 py-1 text-[10px] font-black text-primary"
                                    >
                                      {suggestionCategory.name}
                                    </button>
                                  );
                                })}
                            </div>
                          )}
                          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
                            <input
                              aria-label={t('dashboard.batchDate')}
                              type="date"
                              value={item.date || ''}
                              onChange={(e) => updateQueuedExpense(item.id, { date: e.target.value })}
                              className="w-full max-w-full appearance-none min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-3 font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                            />
                            <input
                              aria-label={t('dashboard.batchNote')}
                              type="text"
                              value={item.note || ''}
                              onChange={(e) => updateQueuedExpense(item.id, { note: e.target.value })}
                              maxLength={100}
                              placeholder={t('dashboard.batchNote')}
                              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                            />
                          </div>
                        </div>
                        <div className="mt-3">
                          {warnings.length === 0 ? (
                            <span className="inline-flex rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400">
                              {t('dashboard.batchReady')}
                            </span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {warnings.map(warning => (
                                <span key={warning} className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-black text-amber-700 dark:bg-amber-950/20 dark:text-amber-400">{warning}</span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto rounded-2xl border border-gray-200 bg-white/80 dark:border-gray-700 dark:bg-gray-950/50 md:block">
                  <table className="w-full min-w-[860px] table-fixed border-collapse">
                    <caption className="sr-only">{t('dashboard.batchQueueTitle')}</caption>
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50/90 text-left text-[10px] font-black uppercase tracking-widest text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
                        <th className="w-[150px] px-3 py-3">{t('dashboard.batchAmount')}</th>
                        <th className="w-[190px] px-3 py-3">{t('dashboard.batchCategory')}</th>
                        <th className="w-[150px] px-3 py-3">{t('dashboard.batchDate')}</th>
                        <th className="px-3 py-3">{t('dashboard.batchNote')}</th>
                        <th className="w-[160px] px-3 py-3">{t('dashboard.batchStatus')}</th>
                        <th className="w-[58px] px-3 py-3 text-right"></th>
                      </tr>
                    </thead>
                    <tbody>
                  {queuedExpenses.map(item => {
                    const cat = categories.find(c => c.id === item.categoryId);
                    const warnings = getQueuedExpenseWarnings(item);
                    return (
                      <tr key={item.id} className="border-b border-gray-100 text-sm last:border-b-0 dark:border-gray-800">
                        <td className="px-3 py-3 align-top">
                          <input
                            aria-label={t('dashboard.batchAmount')}
                            type="text"
                            inputMode="numeric"
                            value={item.amountInput ?? String(item.amount || '')}
                            onChange={(e) => handleQueuedAmountChange(item.id, e.target.value)}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-right font-black text-rose-700 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-rose-400"
                          />
                        </td>
                        <td className="px-3 py-3 align-top">
                          <div className="flex items-center gap-2">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-50 dark:bg-black" style={{ color: cat?.color }}>
                              {cat ? getIcon(cat.icon, 16) : getIcon('HelpCircle', 16)}
                            </span>
                            <select
                              aria-label={t('dashboard.batchCategory')}
                              value={item.categoryId || ''}
                              onChange={(e) => updateQueuedExpense(item.id, { categoryId: e.target.value })}
                              className="min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2 font-black text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                            >
                              <option value="">{t('dashboard.batchWarningCategory')}</option>
                              {activeCategories.map(category => (
                                <option key={category.id} value={category.id}>{category.name}</option>
                              ))}
                            </select>
                            {categorySuggestionsV2Ready && queuedSuggestionResults[item.id]?.note === String(item.note || '').trim() && queuedSuggestionResults[item.id]?.confidence !== 'none' && (
                              <div className="flex flex-wrap gap-1.5">
                                {queuedSuggestionResults[item.id].candidates
                                  .slice(0, queuedSuggestionResults[item.id].confidence === 'high' ? 1 : 3)
                                  .map((candidate) => {
                                    const suggestionCategory = categories.find((value) => value.id === candidate.categoryId);
                                    if (!suggestionCategory) return null;
                                    return (
                                      <button
                                        key={candidate.categoryId}
                                        type="button"
                                        onClick={() => updateQueuedExpense(item.id, {
                                          categoryId: candidate.categoryId,
                                          suggestionContext: {
                                            suggestedCategoryId: candidate.categoryId,
                                            confidence: queuedSuggestionResults[item.id].confidence,
                                            source: candidate.source,
                                          },
                                        })}
                                        className="rounded-lg border border-primary/20 bg-primary/5 px-2 py-1 text-[10px] font-black text-primary"
                                      >
                                        {suggestionCategory.name}
                                      </button>
                                    );
                                  })}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <input
                            aria-label={t('dashboard.batchDate')}
                            type="date"
                            value={item.date || ''}
                            onChange={(e) => updateQueuedExpense(item.id, { date: e.target.value })}
                            className="w-full max-w-full appearance-none min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                          />
                        </td>
                        <td className="px-3 py-3 align-top">
                          <input
                            aria-label={t('dashboard.batchNote')}
                            type="text"
                            value={item.note || ''}
                            onChange={(e) => updateQueuedExpense(item.id, { note: e.target.value })}
                            maxLength={100}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                          />
                        </td>
                        <td className="px-3 py-3 align-top">
                          {warnings.length === 0 ? (
                            <span className="inline-flex rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-400">
                              {t('dashboard.batchReady')}
                            </span>
                          ) : (
                            <div className="space-y-1">
                              {warnings.map(warning => (
                                <p key={warning} className="text-[10px] font-black leading-snug text-amber-700 dark:text-amber-400">{warning}</p>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 align-top text-right">
                          <button
                            type="button"
                            aria-label={t('dashboard.deleteAction')}
                            onClick={() => handleRemoveQueuedExpense(item.id)}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-gray-400 transition-all hover:bg-rose-50 hover:text-rose-500 dark:hover:bg-rose-950/20"
                          >
                            {getIcon('Trash2', 16)}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                    </tbody>
                  </table>
                </div>

                <button
                  type="button"
                  onClick={handleSaveBatch}
                  disabled={batchSaving || hasInvalidQueuedExpense}
                  className="w-full flex justify-center py-3 px-4 rounded-2xl text-sm font-black text-primary-foreground bg-primary hover:opacity-90 disabled:opacity-50 transition-all uppercase tracking-widest"
                >
                  {batchSaving ? t('dashboard.saving') : t('dashboard.saveBatch', { count: queuedExpenses.length })}
                </button>
              </fieldset>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleAddToBatch}
                disabled={quickSavingKey !== null || currentAmount <= 0}
                className="flex w-full justify-center rounded-xl border border-primary/20 bg-primary/5 px-4 py-3.5 text-sm font-semibold text-primary hover:bg-primary/10 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
              >
                {t('dashboard.addToBatch')}
              </button>

              <button
                 type="submit"
                 disabled={quickSavingKey !== null || currentAmount <= 0}
                 className="flex w-full justify-center rounded-xl border border-transparent bg-primary px-4 py-3.5 text-sm font-semibold text-primary-foreground hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
               >
                 {t('dashboard.saveTransaction')}
               </button>
            </div>
          </form>
          </div>

          {dashboardVisibility.monthlySummary && (
          <div className="order-2 grid grid-cols-2 gap-3 rounded-2xl border border-[#E6E2DC] bg-white p-4 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:grid-cols-3 sm:p-5">
             <div className="min-w-0 border-r border-[#EEEAE5] p-3 dark:border-[#34312D] sm:p-4">
                <p className="mb-2 text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.thisMonth')}</p>
                <p className={cn("whitespace-nowrap tabular-nums font-semibold leading-none", getSingleLineCurrencyTextClass(monthlyTotalLabel))}>{monthlyTotalLabel}</p>
             </div>
             <div className="min-w-0 p-3 sm:border-r sm:border-[#EEEAE5] sm:p-4 dark:sm:border-[#34312D]">
                <p className="mb-2 text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.largest')}</p>
                <p className={cn("whitespace-nowrap tabular-nums font-semibold leading-none", getSingleLineCurrencyTextClass(monthlyLargestLabel))}>{monthlyLargestLabel}</p>
             </div>
             <div className="col-span-2 min-w-0 border-t border-[#EEEAE5] p-3 dark:border-[#34312D] sm:col-span-1 sm:border-t-0 sm:p-4">
                <p className="mb-2 text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.transactions')}</p>
                <p className="text-2xl font-semibold tabular-nums">{monthlyCount}</p>
             </div>
          </div>
          )}

          {dashboardVisibility.categoryAnalysis && (
          <details className="group order-4 rounded-2xl border border-[#E6E2DC] bg-white shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19]">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm font-semibold marker:hidden">
              <span>{t('dashboard.categoryAnalysisBlock')}</span>
              <span className="text-[#8A847B] group-open:rotate-180">{getIcon('ChevronDown', 16)}</span>
            </summary>
          <div className="grid grid-cols-1 gap-3 border-t border-[#E6E2DC] p-4 dark:border-[#34312D] sm:p-5 xl:grid-cols-2">
            <div className={cn(
              "min-w-0 rounded-xl border border-[#EEEAE5] p-4 dark:border-[#34312D]",
              monthComparisonStatus === 'up' ? "text-rose-600 dark:text-rose-400" :
              monthComparisonStatus === 'down' ? "text-emerald-700 dark:text-emerald-400" :
              "text-[#1F1E1B] dark:text-white"
            )}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="mb-2 text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.monthComparisonTitle')}</p>
                  <p className={cn(
                    "text-xl font-semibold leading-tight sm:text-2xl"
                  )}>
                    {monthComparisonStatus === 'empty' ? t('dashboard.monthComparisonNoData') :
                     monthComparisonStatus === 'new' ? t('dashboard.monthComparisonPreviousEmpty') :
                     monthComparisonStatus === 'same' ? t('dashboard.monthComparisonSame') :
                     monthComparisonStatus === 'up' ? t('dashboard.monthComparisonUp', { percent: monthDifferencePercent ?? 0 }) :
                     t('dashboard.monthComparisonDown', { percent: monthDifferencePercent ?? 0 })}
                  </p>
                  {monthComparisonStatus !== 'empty' && monthComparisonStatus !== 'same' && (
                    <p className="mt-1 text-xs font-bold text-gray-500 dark:text-gray-300">
                      {formatPrivateCurrency(Math.abs(monthDifference))}
                    </p>
                  )}
                </div>
                <span className="shrink-0 rounded-xl bg-gray-50 p-2 text-gray-600 dark:bg-gray-950 dark:text-gray-300">
                  {getIcon(monthComparisonStatus === 'up' ? 'TrendingUp' : monthComparisonStatus === 'down' ? 'TrendingDown' : 'Minus', 18)}
                </span>
              </div>
            </div>

            <div className="min-w-0 rounded-xl border border-[#EEEAE5] p-4 dark:border-[#34312D]">
              <p className="mb-3 text-xs font-medium text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.topCategoriesTitle')}</p>
              {topCategories.length === 0 ? (
                <p className="text-sm font-bold text-gray-500 dark:text-gray-300">{t('dashboard.topCategoriesEmpty')}</p>
              ) : (
                <div className="space-y-3">
                  {topCategories.map((category, index) => {
                    const share = monthlyTotal > 0 ? Math.round((category.amount / monthlyTotal) * 100) : 0;
                    const categoryAmountLabel = formatPrivateCurrency(category.amount);
                    return (
                      <div key={category.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-50 font-black dark:bg-gray-950" style={{ color: category.color }}>
                          {getIcon(category.icon, 16)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-black text-gray-400 dark:text-gray-300">#{index + 1}</span>
                            <p className="truncate text-sm font-black text-gray-900 dark:text-white">{category.name}</p>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(share, 100)}%` }} />
                          </div>
                        </div>
                        <div className="min-w-0 text-right">
                          <p className={cn("whitespace-nowrap tabular-nums font-black leading-tight text-gray-900 dark:text-white", getCompactCurrencyTextClass(categoryAmountLabel))}>{categoryAmountLabel}</p>
                          <p className="text-[10px] font-black text-gray-400 dark:text-gray-300">{share}%</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          </details>
          )}

          {dashboardVisibility.monthlySummary && budget > 0 && (
            <div className="order-2 rounded-2xl border border-[#E6E2DC] bg-white p-4 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-5">
              <div className="flex justify-between items-end mb-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-gray-400 dark:text-gray-200 mb-1">{t('dashboard.budgetTitle')}</p>
                  <p className="text-lg font-black text-gray-900 dark:text-white">
                    <span className="text-primary">{formatPrivateCurrency(monthlyTotal)}</span>
                    <span className="text-gray-300 dark:text-gray-700 mx-2">/</span>
                    <span className="text-gray-500 dark:text-gray-400">{formatPrivateCurrency(budget)}</span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-black text-primary">
                    {budgetPercent}%
                  </p>
                </div>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#EEEAE5] dark:bg-[#34312D]">
                <div
                  style={{ width: `${Math.min(budgetRatio * 100, 100)}%` }}
                  className={cn(
                    "h-full rounded-full",
                    budgetStatus === 'over' || budgetStatus === 'danger' ? "bg-rose-500" :
                    budgetStatus === 'warning' ? "bg-amber-500" :
                    "bg-primary"
                  )}
                />
              </div>
              {budgetRatio >= 0.7 && (
                <p className={cn(
                  "mt-3 text-xs font-bold flex items-center gap-1",
                  budgetStatus === 'warning' ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-400"
                )}>
                  {getIcon('AlertTriangle', 14)}
                  {budgetStatus === 'over' ? t('dashboard.budgetOver') :
                   budgetStatus === 'danger' ? t('dashboard.budgetDanger') :
                   t('dashboard.budgetWarning')}
                </p>
              )}
            </div>
          )}

          {dashboardVisibility.personalInsights && (
            <details className="group order-5 rounded-2xl border border-[#E6E2DC] bg-white shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19]">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 marker:hidden">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    {getIcon('Sparkles', 17)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{t('insights.title')} · {personalInsights.length}</p>
                    <p className="mt-0.5 text-xs font-normal text-[#6F6B64] dark:text-[#B8B2A9]">{t('insights.subtitle')}</p>
                  </div>
                </div>
                <span className="text-[#8A847B] group-open:rotate-180">{getIcon('ChevronDown', 16)}</span>
              </summary>
              <div className="grid grid-cols-1 gap-3 border-t border-[#E6E2DC] p-4 dark:border-[#34312D] sm:p-5 md:grid-cols-2">
                {personalInsights.map(insight => (
                  <div
                    key={insight.id}
                    className={cn("rounded-2xl border px-4 py-3", getInsightToneClass(insight.severity))}
                  >
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 shrink-0">{getIcon(insight.icon, 17)}</span>
                      <div className="min-w-0">
                        <p className="text-sm font-black leading-tight">{insight.title}</p>
                        <p className="mt-1 text-xs font-bold leading-relaxed opacity-90">{insight.message}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>

      {dashboardVisibility.recentTransactions && (
      <div className="order-3 flex flex-col space-y-3 rounded-2xl border border-[#E6E2DC] bg-white p-4 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{t('dashboard.recentTransactions')}</h2>
          <Link to="/reports" className="text-sm font-medium text-primary hover:underline">{t('dashboard.viewAll')}</Link>
        </div>
        <div className="flex-1 divide-y divide-[#EEEAE5] overflow-y-auto dark:divide-[#34312D]">
          {linkedRecentExpenses.length === 0 ? (
            <div className="flex flex-col items-center space-y-3 rounded-xl border border-dashed border-[#E6E2DC] p-10 text-center text-sm text-[#6F6B64] dark:border-[#34312D] dark:text-[#B8B2A9]">
              <div className="p-4 rounded-full bg-gray-50 dark:bg-gray-800">
                {getIcon('FileText')}
              </div>
              <p>{t('dashboard.noTransactions')}</p>
            </div>
          ) : (
             linkedRecentExpenses.map(expense => {
                const cat = categories.find(c => c.id === expense.categoryId);
                const expenseAmountLabel = formatPrivateCurrency(expense.amount);
                const isOfflineDraft = offlineDrafts.some(draft => draft.id === expense.id);
                return (
                  <div
                    key={expense.id}
                    className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-3"
                  >
                      <div className="row-span-2 w-10 h-10 rounded-xl flex items-center justify-center bg-gray-50 dark:bg-gray-950/50 shadow-inner shrink-0" style={{ color: cat?.color }}>
                        {cat ? getIcon(cat.icon) : getIcon('HelpCircle')}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{cat?.name || t('dashboard.unknownCategory')}</p>
                        <div className="flex items-center gap-2 overflow-hidden text-xs text-[#6F6B64] dark:text-[#B8B2A9]">
                          <span className="shrink-0">{format(parseISO(expense.date), 'dd MMM yyyy', { locale: currentLocale })}</span>
                          {expense.note && (
                            <>
                              <span className="shrink-0">•</span>
                              <span className="truncate">{expense.note}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="row-span-2 col-start-3 row-start-1 flex shrink-0 items-center gap-0.5">
                      {isOfflineDraft ? (
                        <Link
                          to={`/?draft=${encodeURIComponent(expense.id)}#offline-drafts`}
                          aria-label={t('reports.openPendingDraft')}
                          className="flex h-10 w-10 items-center justify-center rounded-xl text-sky-600 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950/30"
                        >
                          {getIcon('CloudOff', 16)}
                        </Link>
                      ) : expense.pending ? (
                        <span className="flex h-10 w-10 items-center justify-center rounded-xl text-amber-500" aria-label={t('dashboard.syncSaving')}>
                          {getIcon('LoaderCircle', 16)}
                        </span>
                      ) : (
                        <>
                          <button
                            onClick={(event) => startEditingExpense(expense, event.currentTarget)}
                            aria-label={t('common.edit')}
                            className="w-9 h-9 flex items-center justify-center text-gray-500 dark:text-gray-300 hover:text-primary p-1.5 rounded-xl hover:bg-primary/10 transition-all"
                          >
                            {getIcon('Pencil')}
                          </button>
                          <button
                            onClick={() => handleDelete(expense)}
                            aria-label={t('common.delete')}
                            className="w-9 h-9 flex items-center justify-center text-gray-500 dark:text-gray-300 hover:text-red-500 dark:hover:text-red-400 p-1.5 rounded-xl hover:bg-red-50 dark:hover:bg-red-900/30 transition-all"
                          >
                            {getIcon('Trash2')}
                          </button>
                        </>
                      )}
                      </div>
                      <span className="col-start-2 row-start-2 min-w-0 whitespace-nowrap text-sm font-semibold leading-tight tabular-nums text-rose-700 dark:text-rose-400">-{expenseAmountLabel}</span>
                  </div>
                );
             })
          )}
        </div>
      </div>
      )}
    </div>
    <dialog
      ref={dashboardDialogRef}
      aria-labelledby="dashboard-customize-title"
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-sm border-0 border-l border-[#E6E2DC] bg-white p-0 text-[#1F1E1B] shadow-xl backdrop:bg-black/30 dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-white max-sm:mt-auto max-sm:h-auto max-sm:max-h-[85dvh] max-sm:max-w-none max-sm:rounded-t-2xl max-sm:border-l-0 max-sm:border-t"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-[#E6E2DC] p-5 dark:border-[#34312D]">
          <div>
            <h2 id="dashboard-customize-title" className="text-lg font-semibold">{t('dashboard.customizeTitle')}</h2>
            <p className="mt-1 text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('dashboard.customizeDescription')}</p>
          </div>
          <button
            type="button"
            onClick={() => dashboardDialogRef.current?.close()}
            aria-label={t('common.cancel')}
            className="flex size-10 shrink-0 items-center justify-center rounded-xl hover:bg-[#F1EFEB] dark:hover:bg-[#292723]"
          >
            {getIcon('X', 18)}
          </button>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto p-5">
          {([
            ['monthlySummary', t('dashboard.monthlySummaryBlock')],
            ['recentTransactions', t('dashboard.recentTransactionsBlock')],
            ['personalInsights', t('dashboard.personalInsightsBlock')],
            ['categoryAnalysis', t('dashboard.categoryAnalysisBlock')],
          ] as Array<[DashboardBlockId, string]>).map(([blockId, label]) => (
            <label key={blockId} className="flex min-h-12 cursor-pointer items-center justify-between gap-4 rounded-xl border border-[#E6E2DC] px-4 py-3 text-sm font-medium dark:border-[#34312D]">
              <span>{label}</span>
              <input
                type="checkbox"
                checked={dashboardVisibility[blockId]}
                onChange={event => updateDashboardBlock(blockId, event.target.checked)}
                className="size-4 accent-[var(--accent-color)]"
              />
            </label>
          ))}
        </div>
        <div className="border-t border-[#E6E2DC] p-5 dark:border-[#34312D]">
          <button type="button" onClick={restoreDashboardBlocks} className="w-full rounded-xl border border-[#E6E2DC] px-4 py-3 text-sm font-medium hover:bg-[#F1EFEB] dark:border-[#34312D] dark:hover:bg-[#292723]">
            {t('dashboard.resetBlocks')}
          </button>
        </div>
      </div>
    </dialog>
    <AnimatePresence>
      {editingExpense && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.form
            ref={editDialogRef}
            onSubmit={handleUpdateExpense}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dashboard-edit-expense-title"
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-gray-900 p-5 sm:p-6 shadow-2xl border border-gray-200 dark:border-gray-700 space-y-4"
          >
            <div className="flex items-center justify-between gap-4">
              <h2 id="dashboard-edit-expense-title" className="text-xl font-black text-gray-900 dark:text-white">{t('dashboard.editTransaction')}</h2>
              <button type="button" aria-label={t('common.cancel')} onClick={cancelEditingExpense} className="w-9 h-9 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 flex items-center justify-center">
                {getIcon('X')}
              </button>
            </div>

            <div>
              <label htmlFor="dashboard-edit-amount" className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.amountLabel')}</label>
              <input
                id="dashboard-edit-amount"
                type="text"
                required
                autoFocus
                value={editAmountStr}
                onChange={(e) => handleAmountChange(e, setEditAmountStr)}
                className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-base sm:text-sm font-bold"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="dashboard-edit-date" className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.dateLabel')}</label>
                <input
                  id="dashboard-edit-date"
                  type="date"
                  required
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="block w-full max-w-full appearance-none min-w-0 px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-base sm:text-sm font-bold"
                />
              </div>
              <div>
                <label htmlFor="dashboard-edit-category" className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.categoryLabel')}</label>
                <select
                  id="dashboard-edit-category"
                  required
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-base sm:text-sm font-bold"
                >
                  {editCategoryOptions.map(cat => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="dashboard-edit-note" className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.noteLabel')}</label>
              <input
                id="dashboard-edit-note"
                type="text"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-base sm:text-sm"
                maxLength={100}
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => void handleDelete(editingExpense, true)}
                className="px-5 py-3 rounded-xl text-sm font-black text-rose-700 border border-rose-500 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/20 transition-all"
              >
                {t('dashboard.deleteAction')}
              </button>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={cancelEditingExpense} className="px-5 py-3 rounded-xl text-sm font-black text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 transition-all">
                  {t('common.cancel')}
                </button>
                <button type="submit" disabled={savingEdit || parseAmount(editAmountStr) <= 0} className="px-6 py-3 rounded-xl text-sm font-black bg-primary text-primary-foreground disabled:opacity-50 transition-all">
                  {savingEdit ? t('dashboard.saving') : t('common.save')}
                </button>
              </div>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  </div>
  );
}
