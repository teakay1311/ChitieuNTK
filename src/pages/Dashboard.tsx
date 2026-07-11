import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Link } from 'react-router-dom';
import {
  createCategory,
  createExpense,
  createExpenses,
  deleteExpense,
  isCategorySelectable,
  logSupabaseError,
  OperationType,
  restoreExpense,
  subscribeToCategories,
  subscribeToExpenses,
  subscribeToProfile,
  updateExpense,
} from '../lib/supabase';
import { parseAmount, cn, dateToTimestamp, getSingleLineCurrencyTextClass } from '../lib/utils';
import { getIcon, AVAILABLE_ICONS } from '../lib/icons';
import { format, parseISO, startOfMonth, endOfMonth, subMonths } from 'date-fns';
import { vi, enUS } from 'date-fns/locale';
import { useLanguage } from '../contexts/LanguageContext';
import { usePrivacy } from '../contexts/PrivacyContext';
import { useUndo } from '../contexts/UndoContext';
import { useOfflineSync } from '../contexts/OfflineSyncContext';
import { useFeedback } from '../contexts/FeedbackContext';
import { motion, AnimatePresence } from 'motion/react';
import { isNetworkLikeError } from '../lib/offlineQueue';
import { areInsightsEnabled, buildPersonalInsights, INSIGHTS_PREFERENCE_EVENT } from '../lib/insights';
import { parseSmartAmount } from '../lib/amountParser';
import { parseQueuedExpenseAmount, resolveQueuedExpenseCategoryId } from '../lib/batchQueue';
import { CATEGORY_MEMORY_EVENT, recordCategoryMemory } from '../lib/categoryMemory';
import { getBestCategoryScore, scoreCategories } from '../lib/categoryScoring';
import { looksLikeMultilineQuickEntry, parseQuickEntryLines } from '../lib/quickEntryParser';
import { useQuickEntryShortcuts } from '../hooks/useQuickEntryShortcuts';
import { useDialogFocus } from '../hooks/useDialogFocus';

const COLORS = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e',
  '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1',
  '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e'
];

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.05 }
  }
};

const itemVariants = {
  hidden: { opacity: 0, y: 10 },
  visible: { opacity: 1, y: 0 }
};

const NOTE_STOP_WORDS = new Set([
  'hom', 'nay', 'qua', 'today', 'yesterday', 'cho', 'cua', 'voi', 'the',
  'and', 'for', 'from', 'this', 'that', 'mua', 'tien', 'phi', 'lan',
]);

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

export function Dashboard() {
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const { formatPrivateCurrency } = usePrivacy();
  const { registerUndo } = useUndo();
  const { notify } = useFeedback();
  const {
    status: syncStatus,
    drafts: offlineDrafts,
    isSyncing: offlineSyncing,
    queueDrafts,
    syncNow,
    retryDraft,
    discardDraft,
    updateDraft,
  } = useOfflineSync();
  const [categories, setCategories] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [currentMonthExpenses, setCurrentMonthExpenses] = useState<any[]>([]);
  const [previousMonthExpenses, setPreviousMonthExpenses] = useState<any[]>([]);
  const [historicalExpenses, setHistoricalExpenses] = useState<any[]>([]);
  const [budget, setBudget] = useState<number>(0);

  const [amountStr, setAmountStr] = useState('');
  const [note, setNote] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [queuedExpenses, setQueuedExpenses] = useState<any[]>([]);
  const [batchSaving, setBatchSaving] = useState(false);
  const [mutationStatus, setMutationStatus] = useState<'idle' | 'saving' | 'error'>('idle');
  const [insightsEnabled, setInsightsEnabled] = useState(() => areInsightsEnabled());
  const [categoryMemoryVersion, setCategoryMemoryVersion] = useState(0);
  const [editingExpense, setEditingExpense] = useState<any | null>(null);
  const [editAmountStr, setEditAmountStr] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Quick Add Category State
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  const quickEntryFormRef = useRef<HTMLFormElement>(null);

  const currentLocale = language === 'vi' ? vi : enUS;
  const activeCategories = useMemo(() => categories.filter(isCategorySelectable), [categories]);
  const smartCategoryScores = useMemo(() => scoreCategories({
    userId: user?.id,
    categories: activeCategories,
    note,
    selectedCategory,
    recentExpenses: expenses,
    currentMonthExpenses,
    historicalExpenses,
  }), [activeCategories, categoryMemoryVersion, currentMonthExpenses, expenses, historicalExpenses, note, selectedCategory, user?.id]);
  const smartSortedCategories = useMemo(
    () => smartCategoryScores.map(item => item.category),
    [smartCategoryScores]
  );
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
  const monthlyTotal = useMemo(
    () => currentMonthExpenses.reduce((acc: number, curr: any) => acc + curr.amount, 0),
    [currentMonthExpenses]
  );
  const previousMonthTotal = useMemo(
    () => previousMonthExpenses.reduce((acc: number, curr: any) => acc + curr.amount, 0),
    [previousMonthExpenses]
  );
  const monthlyCount = currentMonthExpenses.length;
  const monthlyLargest = useMemo(
    () => Math.max(...currentMonthExpenses.map(expense => expense.amount), 0),
    [currentMonthExpenses]
  );
  const budgetRatio = budget > 0 ? monthlyTotal / budget : 0;
  const budgetPercent = Math.round(budgetRatio * 100);
  const budgetStatus =
    budgetRatio >= 1 ? 'over' :
    budgetRatio >= 0.9 ? 'danger' :
    budgetRatio >= 0.7 ? 'warning' :
    'normal';
  const displaySyncStatus = mutationStatus === 'saving' ? 'saving' : mutationStatus === 'error' ? 'error' : syncStatus;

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

  const buildDraftExpense = (id = crypto.randomUUID()) => {
    if (!user || !selectedCategory) return null;

    const finalAmount = parseSmartAmount(amountStr);
    const finalNote = note.trim();
    const finalCategory = selectedCategory;

    if (finalAmount <= 0) return null;

    const expenseDate = date;
    const timestamp = dateToTimestamp(expenseDate);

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

  const rollbackOptimisticExpenses = (ids: string[]) => {
    setExpenses((current) => current.filter(item => !ids.includes(item.id)));
    setCurrentMonthExpenses((current) => current.filter(item => !ids.includes(item.id)));
    setPreviousMonthExpenses((current) => current.filter(item => !ids.includes(item.id)));
    setHistoricalExpenses((current) => current.filter(item => !ids.includes(item.id)));
  };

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
    if (!user) return;
    items.forEach(item => {
      if (item.note && item.categoryId) {
        recordCategoryMemory(user.id, item.note, item.categoryId);
      }
    });
    setCategoryMemoryVersion(version => version + 1);
  }, [user]);

  const queueOfflineExpenses = useCallback((items: any[], label: string) => {
    if (!user) return;
    queueDrafts(items.map(item => ({
      id: item.id,
      amount: item.amount,
      categoryId: item.categoryId,
      date: item.date,
      timestamp: item.timestamp,
      note: item.note || '',
    })));
    recordMemoryForExpenses(items);
    setMutationStatus('idle');
    registerUndo({
      label,
      undo: async () => {
        const itemIds = items.map(item => item.id);
        rollbackOptimisticExpenses(itemIds);
        await Promise.all(itemIds.map(id => discardDraft(id)));
      },
    });
  }, [discardDraft, queueDrafts, recordMemoryForExpenses, registerUndo, user]);

  const handleRemoveOfflineDraft = async (id: string) => {
    if (!user) return;
    if (!confirm(t('dashboard.offlineDiscardConfirm'))) return;
    rollbackOptimisticExpenses([id]);
    await discardDraft(id);
  };

  useEffect(() => {
    if (!user) return;

    // Reset date to today on mount
    setDate(format(new Date(), 'yyyy-MM-dd'));

    const unsubCats = subscribeToCategories(user.id, (cats) => {
      setCategories(cats);
      const selectable = cats.filter(isCategorySelectable);
      setSelectedCategory((current) => selectable.some(cat => cat.id === current) ? current : selectable[0]?.id || '');
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}/categories`));

    const unsubBudget = subscribeToProfile(user.id, (profile) => {
      setBudget(profile?.monthlyBudget || 0);
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}`));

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
      setPreviousMonthExpenses(items.filter(item => item.date >= previousMonthStartDate && item.date <= previousMonthEndDate));
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}/expenses (history)`));

    const unsubExp = subscribeToExpenses(user.id, { limit: 10 }, (items) => {
      setExpenses((current) => {
        const pendingItems = current.filter(item => item.pending && !items.some(saved => saved.id === item.id));
        return mergeRecentExpenses(items, pendingItems);
      });
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}/expenses`));

    return () => {
      unsubCats();
      unsubBudget();
      unsubHistorical();
      unsubExp();
    };
  }, [user, currentMonthEndDate, currentMonthStartDate, historyStartDate, previousMonthEndDate, previousMonthStartDate]);

  useEffect(() => {
    const updatePreference = () => setInsightsEnabled(areInsightsEnabled());
    window.addEventListener(INSIGHTS_PREFERENCE_EVENT, updatePreference);
    window.addEventListener('storage', updatePreference);
    return () => {
      window.removeEventListener(INSIGHTS_PREFERENCE_EVENT, updatePreference);
      window.removeEventListener('storage', updatePreference);
    };
  }, []);

  useEffect(() => {
    const refreshCategoryMemory = () => setCategoryMemoryVersion(version => version + 1);
    window.addEventListener(CATEGORY_MEMORY_EVENT, refreshCategoryMemory);
    window.addEventListener('storage', refreshCategoryMemory);
    return () => {
      window.removeEventListener(CATEGORY_MEMORY_EVENT, refreshCategoryMemory);
      window.removeEventListener('storage', refreshCategoryMemory);
    };
  }, []);

  const handleQuickAddCategory = async () => {
    if (!user || !newCatName.trim()) return;
    setAddingCat(true);
    try {
      const randomColor = COLORS[Math.floor(Math.random() * COLORS.length)];
      const category = await createCategory(user.id, {
        name: newCatName.trim(),
        icon: AVAILABLE_ICONS[Math.floor(Math.random() * 5)], // Pick a random simple icon
        color: randomColor,
      });
      setSelectedCategory(category.id);
      setNewCatName('');
      setShowQuickAdd(false);
    } catch (error) {
       logSupabaseError(error, OperationType.CREATE, `users/${user.id}/categories`);
    } finally {
      setAddingCat(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const optimisticExpense = buildDraftExpense();
    if (!optimisticExpense) return;

    const previousAmountStr = amountStr;
    const previousNote = note;

    setAmountStr('');
    setNote('');
    setMutationStatus('saving');
    applyOptimisticExpenses([optimisticExpense]);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueOfflineExpenses([optimisticExpense], t('undo.addedExpense'));
      return;
    }

    try {
      await createExpense(user.id, {
        amount: optimisticExpense.amount,
        categoryId: optimisticExpense.categoryId,
        date: optimisticExpense.date,
        timestamp: optimisticExpense.timestamp,
        note: optimisticExpense.note,
      }, optimisticExpense.id);
      registerUndo({
        label: t('undo.addedExpense'),
        undo: async () => {
          await deleteExpense(user.id, optimisticExpense.id);
        },
      });
      recordMemoryForExpenses([optimisticExpense]);
      setMutationStatus('idle');
    } catch (error) {
      if (isNetworkLikeError(error)) {
        queueOfflineExpenses([optimisticExpense], t('undo.addedExpense'));
        return;
      }
      rollbackOptimisticExpenses([optimisticExpense.id]);
      setAmountStr((current) => current || previousAmountStr);
      setNote((current) => current || previousNote);
      setMutationStatus('error');
      console.error('Failed to save expense:', error);
      notify(t('common.error'), 'error');
    }
  };

  const handleAddToBatch = () => {
    const draft = buildDraftExpense();
    if (!draft) return;

    setQueuedExpenses((current) => [...current, { ...draft, needsReview: !draft.note.trim() }]);
    setAmountStr('');
    setNote('');
  };

  const resolveQuickEntryCategoryId = useCallback((entryNote: string) => {
    const scored = scoreCategories({
      userId: user?.id,
      categories: activeCategories,
      note: entryNote,
      selectedCategory,
      recentExpenses: expenses,
      currentMonthExpenses,
      historicalExpenses,
    });
    const best = getBestCategoryScore(scored, 30);
    return best?.category.id || selectedCategory || activeCategories[0]?.id || '';
  }, [activeCategories, currentMonthExpenses, expenses, historicalExpenses, selectedCategory, user?.id]);

  const appendQuickEntryLinesToBatch = useCallback((text: string) => {
    if (!user || !looksLikeMultilineQuickEntry(text)) return false;
    const parsed = parseQuickEntryLines(text, {
      userId: user.id,
      defaultDate: date,
      defaultCategoryId: selectedCategory || activeCategories[0]?.id || '',
      resolveCategoryId: resolveQuickEntryCategoryId,
    });
    if (parsed.length === 0) return false;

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
    return true;
  }, [activeCategories, date, resolveQuickEntryCategoryId, selectedCategory, user]);

  const handleQuickEntryPaste = (event: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const text = event.clipboardData.getData('text');
    if (appendQuickEntryLinesToBatch(text)) {
      event.preventDefault();
    }
  };

  const handleNoteChange = (value: string) => {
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

    const itemsToSave = queuedExpenses.map(item => ({
      ...item,
      amount: parseQueuedExpenseAmount(item.amount, item.amountInput),
      categoryId: resolveQueuedExpenseCategoryId(categories, item.categoryId) as string,
      note: String(item.note || '').trim(),
      timestamp: dateToTimestamp(item.date),
    }));
    setBatchSaving(true);
    setQueuedExpenses([]);
    setMutationStatus('saving');
    applyOptimisticExpenses(itemsToSave);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueOfflineExpenses(itemsToSave, t('undo.addedBatch', { count: itemsToSave.length }));
      setBatchSaving(false);
      return;
    }

    try {
      await createExpenses(user.id, itemsToSave.map(item => ({
        id: item.id,
        amount: item.amount,
        categoryId: item.categoryId,
        date: item.date,
        timestamp: item.timestamp,
        note: item.note,
      })));
      registerUndo({
        label: t('undo.addedBatch', { count: itemsToSave.length }),
        undo: async () => {
          await Promise.all(itemsToSave.map(item => deleteExpense(user.id, item.id)));
        },
      });
      recordMemoryForExpenses(itemsToSave);
      setMutationStatus('idle');
    } catch (error) {
      if (isNetworkLikeError(error)) {
        queueOfflineExpenses(itemsToSave, t('undo.addedBatch', { count: itemsToSave.length }));
        return;
      }
      rollbackOptimisticExpenses(itemsToSave.map(item => item.id));
      setQueuedExpenses((current) => [...itemsToSave, ...current]);
      setMutationStatus('error');
      console.error('Failed to save batch expenses:', error);
      notify(t('common.error'), 'error');
    } finally {
      setBatchSaving(false);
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

  const handleDelete = async (expense: any) => {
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
         setMutationStatus('idle');
      } catch (error) {
         updateLocalExpense(expense);
         setMutationStatus('error');
         logSupabaseError(error, OperationType.DELETE, `users/${user.id}/expenses/${expense.id}`);
      }
    }
  };

  const currentAmount = useMemo(() => parseSmartAmount(amountStr), [amountStr]);
  const clearQuickEntryDraft = useCallback(() => {
    setAmountStr('');
    setNote('');
  }, []);
  const quickEntryShortcutHandler = useQuickEntryShortcuts({
    canSave: currentAmount > 0,
    canAddToBatch: currentAmount > 0,
    showQuickAdd,
    onSave: () => quickEntryFormRef.current?.requestSubmit(),
    onAddToBatch: handleAddToBatch,
    onClearDraft: clearQuickEntryDraft,
    onCloseQuickAdd: () => setShowQuickAdd(false),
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

    currentMonthExpenses.forEach(expense => {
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
  }, [currentMonthExpenses, categories, t]);

  const categoryAverages = useMemo(() => {
    const stats = new Map<string, { total: number; count: number }>();
    historicalExpenses.forEach(expense => {
      if (!expense.categoryId || expense.amount <= 0) return;
      const current = stats.get(expense.categoryId) || { total: 0, count: 0 };
      current.total += expense.amount;
      current.count += 1;
      stats.set(expense.categoryId, current);
    });
    return stats;
  }, [historicalExpenses]);

  const unusualSpendingSuggestion = useMemo(() => {
    if (!selectedCategory || currentAmount <= 0) return null;
    const stats = categoryAverages.get(selectedCategory);
    if (!stats || stats.count < 5) return null;
    const average = stats.total / stats.count;
    if (average <= 0 || currentAmount < average * 2) return null;
    const category = categories.find(cat => cat.id === selectedCategory);
    return {
      average,
      categoryName: category?.name || t('dashboard.unknownCategory'),
      multiplier: (currentAmount / average).toFixed(1),
    };
  }, [categoryAverages, categories, currentAmount, selectedCategory, t]);

  const noteCategorySuggestion = useMemo(() => {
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
    if (tokens.length === 0 || historicalExpenses.length === 0) return null;

    const tokenSet = new Set(tokens);
    const scores = new Map<string, { score: number; count: number; matches: Set<string> }>();

    historicalExpenses.forEach(expense => {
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
  }, [categories, historicalExpenses, note, selectedCategory, smartCategoryScores]);

  const personalInsights = useMemo(() => buildPersonalInsights({
    currentMonthExpenses,
    previousMonthExpenses,
    historicalExpenses,
    categories,
    budget,
    t,
    formatCurrency: formatPrivateCurrency,
    locale: currentLocale,
  }), [budget, categories, currentLocale, currentMonthExpenses, formatPrivateCurrency, historicalExpenses, previousMonthExpenses, t]);

  const getInsightToneClass = (severity: string) => {
    if (severity === 'danger') return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/20 dark:text-rose-300';
    if (severity === 'warning') return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300';
    if (severity === 'positive') return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-300';
    return 'border-primary/20 bg-primary/5 text-primary';
  };

  const monthlyTotalLabel = formatPrivateCurrency(monthlyTotal);
  const monthlyLargestLabel = formatPrivateCurrency(monthlyLargest);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-5 sm:space-y-8 w-full"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-gray-900 dark:text-white">{t('dashboard.overview')}</h1>
          <p className="text-sm sm:text-base text-gray-500 dark:text-gray-300 mt-1">{t('dashboard.welcome')}</p>
        </div>
        <div className="flex items-center space-x-3">
          <div className={cn(
            "glass-card px-4 py-2 rounded-2xl flex items-center space-x-2 border",
            displaySyncStatus === 'error' ? "border-rose-200 text-rose-600" :
            displaySyncStatus === 'offline' ? "border-amber-200 text-amber-600" :
            displaySyncStatus === 'queued' || offlineDrafts.length > 0 ? "border-sky-200 text-sky-600" :
            "border-primary/10 text-gray-700 dark:text-gray-300"
          )}>
            <span className={cn(
              "w-2 h-2 rounded-full",
              displaySyncStatus === 'saving' ? "bg-amber-500 animate-pulse" :
              displaySyncStatus === 'error' ? "bg-rose-500" :
              displaySyncStatus === 'offline' ? "bg-amber-500" :
              displaySyncStatus === 'queued' || offlineDrafts.length > 0 ? "bg-sky-500 animate-pulse" :
              "bg-primary animate-pulse"
            )}></span>
            <span className="text-sm font-bold">{getSyncLabel()}</span>
          </div>
        </div>
      </div>

      {offlineDrafts.length > 0 && (
        <div className="rounded-3xl border border-sky-200 bg-sky-50/80 p-4 dark:border-sky-900/50 dark:bg-sky-950/20">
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
              disabled={offlineSyncing || (typeof navigator !== 'undefined' && !navigator.onLine)}
              className="rounded-2xl bg-primary px-5 py-3 text-xs font-black uppercase tracking-widest text-primary-foreground disabled:opacity-50"
            >
              {offlineSyncing ? t('dashboard.offlineSyncing') : t('dashboard.offlineSyncNow')}
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
            {offlineDrafts.slice(0, 4).map(draft => {
              const cat = categories.find(category => category.id === draft.categoryId);
              return (
                <div key={draft.id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/80 bg-white/80 px-3 py-2 dark:border-gray-800 dark:bg-gray-950/50">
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
                      onClick={() => void handleRemoveOfflineDraft(draft.id)}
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8">
        <div className="lg:col-span-8 space-y-5 sm:space-y-8">
          {/* Form nhập liệu nhanh - Đưa lên trên đầu */}
          <div className="glass-card p-4 sm:p-6 lg:p-8 rounded-2xl sm:rounded-3xl shadow-sm relative overflow-hidden border border-gray-200 dark:border-gray-700 bg-gradient-to-br from-white to-gray-50 dark:from-gray-900 dark:to-gray-950">
            <div className="absolute top-0 right-0 hidden w-48 h-48 bg-primary/5 rounded-full -mr-24 -mt-24 blur-3xl sm:block"></div>
            <div className="absolute bottom-0 left-0 hidden w-32 h-32 bg-primary/5 rounded-full -ml-16 -mb-16 blur-2xl sm:block"></div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5 sm:mb-8">
              <h3 className="text-xl font-bold flex items-center gap-2">
                <span className="p-2 rounded-xl bg-primary/10 text-primary">{getIcon('Zap', 18)}</span>
                {t('dashboard.quickAdd')}
              </h3>
            </div>

            <form ref={quickEntryFormRef} onSubmit={handleSubmit} onKeyDown={quickEntryShortcutHandler} className="space-y-4 relative z-10">
            <div>
               <label htmlFor="quick-entry-amount" className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.amountLabel')}</label>
               <input
                 id="quick-entry-amount"
                 type="text"
                 required
                 placeholder={t('dashboard.amountPlaceholder')}
                 value={amountStr}
                 onChange={(e) => setAmountStr(e.target.value)}
                 onPaste={handleQuickEntryPaste}
                 className="block w-full px-5 py-3.5 text-2xl font-black border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-2xl focus:ring-2 focus:ring-primary focus:border-transparent placeholder-gray-300 dark:placeholder-gray-800 transition-all outline-none"
               />
               {amountStr && currentAmount > 0 && (
                 <motion.p
                   initial={{ opacity: 0, x: -5 }} animate={{ opacity: 1, x: 0 }}
                   className="mt-2 text-[10px] text-primary font-black uppercase tracking-widest px-1"
                 >
                   {t('dashboard.recorded')}: {formatPrivateCurrency(currentAmount)}
                 </motion.p>
               )}
               {unusualSpendingSuggestion && (
                 <motion.div
                   initial={{ opacity: 0, y: -4 }}
                   animate={{ opacity: 1, y: 0 }}
                   className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300"
                 >
                   <span className="mt-0.5 shrink-0">{getIcon('AlertTriangle', 16)}</span>
                   <span>
                     {t('dashboard.unusualSpendingMessage', {
                       category: unusualSpendingSuggestion.categoryName,
                       multiple: unusualSpendingSuggestion.multiplier,
                       average: formatPrivateCurrency(unusualSpendingSuggestion.average),
                     })}
                   </span>
                 </motion.div>
               )}
            </div>

            <div>
               <span id="quick-entry-category-label" className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-3 uppercase tracking-widest">{t('dashboard.categoryLabel')}</span>
               <div role="group" aria-labelledby="quick-entry-category-label" className="flex w-full gap-2 overflow-x-auto pb-1 hide-scrollbar sm:grid sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 sm:overflow-visible sm:pb-0">
                  {smartSortedCategories.map((cat) => (
                    <motion.button
                      key={cat.id}
                      type="button"
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setSelectedCategory(cat.id)}
                      aria-pressed={selectedCategory === cat.id}
                      className={cn(
                        "flex min-w-[8.5rem] shrink-0 items-center space-x-2 p-2.5 rounded-xl border transition-all text-xs font-bold group sm:min-w-0",
                        selectedCategory === cat.id
                          ? "border-primary bg-primary/10 text-primary shadow-sm"
                          : "border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/40 text-gray-500 dark:text-gray-400 hover:bg-white dark:hover:bg-gray-800/80"
                      )}
                    >
                      <div className="p-1.5 rounded-lg bg-gray-50 dark:bg-black shadow-inner group-hover:scale-110 transition-transform shrink-0" style={{ color: cat.color }}>{getIcon(cat.icon, 16)}</div>
                      <span className="truncate">{cat.name}</span>
                    </motion.button>
                  ))}

                  <AnimatePresence mode="wait">
                    {showQuickAdd ? (
                      <motion.div
                        key="quick-add-input"
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        className="flex min-w-[14rem] shrink-0 items-center space-x-1 sm:col-span-1 sm:min-w-0"
                      >
                        <input
                          type="text"
                          autoFocus
                          data-quick-add-category="true"
                          aria-label={t('dashboard.categoryName')}
                          placeholder={t('dashboard.categoryName')}
                          className="w-full text-base sm:text-sm px-3 py-3 rounded-2xl border border-primary/30 dark:border-primary/50 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-primary outline-none transition-all"
                          value={newCatName}
                          onChange={e => setNewCatName(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleQuickAddCategory();
                            } else if (e.key === 'Escape') {
                               setShowQuickAdd(false);
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={handleQuickAddCategory}
                          aria-label={t('settings.saveCategory')}
                          disabled={addingCat || !newCatName.trim()}
                          className="p-3 text-primary border border-primary/20 rounded-2xl bg-primary/10 hover:bg-primary/20 disabled:opacity-50 flex-shrink-0 transition-all"
                        >
                          {getIcon('Check')}
                        </button>
                      </motion.div>
                    ) : (
                      <motion.button
                        key="quick-add-trigger"
                        type="button"
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setShowQuickAdd(true)}
                        className="flex min-w-[8.5rem] shrink-0 items-center justify-center space-x-2 px-3 py-3 rounded-2xl border border-dashed border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:border-primary hover:text-primary transition-all text-sm font-semibold bg-white/20 sm:min-w-0"
                      >
                        {getIcon('Plus')}
                        <span>{t('dashboard.newCategory')}</span>
                      </motion.button>
                    )}
                  </AnimatePresence>
               </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
               <div>
                 <label htmlFor="quick-entry-date" className="block font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest text-[9px]">{t('dashboard.dateLabel')}</label>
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
                 <label htmlFor="quick-entry-note" className="block font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest text-[9px]">{t('dashboard.noteLabel')}</label>
                 <textarea
                   id="quick-entry-note"
                   rows={1}
                   placeholder={t('dashboard.notePlaceholder')}
                   value={note}
                   onChange={(e) => handleNoteChange(e.target.value)}
                   onPaste={handleQuickEntryPaste}
                   className="block w-full resize-none px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none placeholder-gray-300 dark:placeholder-gray-700 transition-all text-base sm:text-sm"
                   maxLength={100}
                 />
                 {noteCategorySuggestion && (
                   <button
                     type="button"
                     onClick={() => setSelectedCategory(noteCategorySuggestion.category.id)}
                     className="mt-2 inline-flex max-w-full items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-xs font-black text-primary transition-all hover:bg-primary/10"
                   >
                     <span className="shrink-0">{getIcon(noteCategorySuggestion.category.icon, 14)}</span>
                     <span className="truncate">
                       {t('dashboard.noteCategorySuggestion', { category: noteCategorySuggestion.category.name })}
                     </span>
                   </button>
                 )}
               </div>
            </div>

            {queuedExpenses.length > 0 && (
              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-4">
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
                      className="rounded-xl border border-rose-200 bg-white/70 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-rose-500 hover:bg-rose-50 dark:border-rose-900/60 dark:bg-gray-950/40 dark:hover:bg-rose-950/20"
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
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 text-right font-black text-rose-500 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900"
                          />
                          <select
                            aria-label={t('dashboard.batchCategory')}
                            value={item.categoryId || ''}
                            onChange={(e) => updateQueuedExpense(item.id, { categoryId: e.target.value })}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 font-black text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                          >
                            {activeCategories.map(category => (
                              <option key={category.id} value={category.id}>{category.name}</option>
                            ))}
                          </select>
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
                            <span className="inline-flex rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:bg-emerald-950/20 dark:text-emerald-400">
                              {t('dashboard.batchReady')}
                            </span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {warnings.map(warning => (
                                <span key={warning} className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-black text-amber-600 dark:bg-amber-950/20 dark:text-amber-400">{warning}</span>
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
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-right font-black text-rose-500 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900"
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
                              {activeCategories.map(category => (
                                <option key={category.id} value={category.id}>{category.name}</option>
                              ))}
                            </select>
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
                            <span className="inline-flex rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:bg-emerald-950/20 dark:text-emerald-400">
                              {t('dashboard.batchReady')}
                            </span>
                          ) : (
                            <div className="space-y-1">
                              {warnings.map(warning => (
                                <p key={warning} className="text-[10px] font-black leading-snug text-amber-600 dark:text-amber-400">{warning}</p>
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
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleAddToBatch}
                disabled={currentAmount <= 0}
                className="w-full flex justify-center py-4 px-4 border border-primary/20 rounded-2xl text-base font-black text-primary bg-primary/5 hover:bg-primary/10 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 transition-all uppercase tracking-widest"
              >
                {t('dashboard.addToBatch')}
              </button>

              <motion.button
                 type="submit"
                 whileHover={{ scale: 1.01 }}
                 whileTap={{ scale: 0.99 }}
                 disabled={currentAmount <= 0}
                 className="w-full flex justify-center py-4 px-4 border border-transparent rounded-2xl shadow-xl shadow-primary/20 text-base font-black text-primary-foreground bg-primary hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 transition-all uppercase tracking-widest"
               >
                 {t('dashboard.saveTransaction')}
               </motion.button>
            </div>
          </form>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
             <div className="glass-card min-w-0 p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-gray-200 dark:border-gray-700 border-l-4 border-l-primary">
                <p className="text-[11px] font-bold text-gray-500 dark:text-gray-200 uppercase tracking-normal leading-tight mb-2">{t('dashboard.thisMonth')}</p>
                <p className={cn("whitespace-nowrap tabular-nums font-black leading-none text-gray-900 dark:text-white", getSingleLineCurrencyTextClass(monthlyTotalLabel))}>{monthlyTotalLabel}</p>
             </div>
             <div className="glass-card min-w-0 p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-gray-200 dark:border-gray-700 border-l-4 border-l-rose-500">
                <p className="text-[11px] font-bold text-gray-500 dark:text-gray-200 uppercase tracking-normal leading-tight mb-2">{t('dashboard.largest')}</p>
                <p className={cn("whitespace-nowrap tabular-nums font-black leading-none text-gray-900 dark:text-white", getSingleLineCurrencyTextClass(monthlyLargestLabel))}>{monthlyLargestLabel}</p>
             </div>
             <div className="glass-card min-w-0 col-span-2 sm:col-span-1 p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-gray-200 dark:border-gray-700 border-l-4 border-l-emerald-500">
                <p className="text-[11px] font-bold text-gray-500 dark:text-gray-200 uppercase tracking-normal leading-tight mb-2">{t('dashboard.transactions')}</p>
                <p className="text-2xl font-black text-gray-900 dark:text-white">{monthlyCount}</p>
             </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 sm:gap-4">
            <div className={cn(
              "glass-card min-w-0 p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-gray-200 dark:border-gray-700 border-l-4",
              monthComparisonStatus === 'up' ? "border-l-rose-500" :
              monthComparisonStatus === 'down' ? "border-l-primary" :
              "border-l-gray-300 dark:border-l-gray-600"
            )}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-gray-500 dark:text-gray-200 uppercase tracking-normal leading-tight mb-2">{t('dashboard.monthComparisonTitle')}</p>
                  <p className={cn(
                    "text-xl sm:text-2xl font-black leading-tight",
                    monthComparisonStatus === 'up' ? "text-rose-500" :
                    monthComparisonStatus === 'down' ? "text-primary" :
                    "text-gray-900 dark:text-white"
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

            <div className="glass-card min-w-0 p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-gray-200 dark:border-gray-700">
              <p className="text-[11px] font-bold text-gray-500 dark:text-gray-200 uppercase tracking-normal leading-tight mb-3">{t('dashboard.topCategoriesTitle')}</p>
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

          {budget > 0 && (
            <div className="glass-card p-4 sm:p-6 rounded-2xl sm:rounded-3xl relative overflow-hidden border border-gray-200 dark:border-gray-700">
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
              <div className="w-full h-4 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden flex">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min(budgetRatio * 100, 100)}%` }}
                  className={cn(
                    "h-full rounded-full transition-all duration-1000",
                    budgetStatus === 'over' || budgetStatus === 'danger' ? "bg-rose-500" :
                    budgetStatus === 'warning' ? "bg-amber-500" :
                    "bg-primary"
                  )}
                />
              </div>
              {budgetRatio >= 0.7 && (
                <p className={cn(
                  "mt-3 text-xs font-bold flex items-center gap-1",
                  budgetStatus === 'warning' ? "text-amber-600" : "text-rose-500"
                )}>
                  {getIcon('AlertTriangle', 14)}
                  {budgetStatus === 'over' ? t('dashboard.budgetOver') :
                   budgetStatus === 'danger' ? t('dashboard.budgetDanger') :
                   t('dashboard.budgetWarning')}
                </p>
              )}
            </div>
          )}

          {insightsEnabled && (
            <div className="glass-card p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-gray-200 dark:border-gray-700">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    {getIcon('Sparkles', 17)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-black uppercase tracking-widest text-gray-500 dark:text-gray-300">{t('insights.title')}</p>
                    <p className="mt-1 text-xs font-bold text-gray-500 dark:text-gray-300">{t('insights.subtitle')}</p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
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
            </div>
          )}
        </div>

      <div className="lg:col-span-4 flex flex-col space-y-4">
        <div className="flex items-center justify-between lg:mt-2">
          <h3 className="text-xl font-bold text-gray-900 dark:text-white uppercase tracking-tight">{t('dashboard.recentTransactions')}</h3>
          <Link to="/reports" className="text-xs font-bold text-primary hover:underline">{t('dashboard.viewAll')}</Link>
        </div>
        <motion.div
          variants={containerVariants}
          initial="hidden"
          animate="visible"
          className="space-y-2 flex-1 overflow-y-auto pr-1 hide-scrollbar"
        >
          {expenses.length === 0 ? (
            <motion.div variants={itemVariants} className="text-gray-500 dark:text-gray-400 text-sm italic border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-3xl p-10 text-center flex flex-col items-center space-y-3">
              <div className="p-4 rounded-full bg-gray-50 dark:bg-gray-800">
                {getIcon('FileText')}
              </div>
              <p>{t('dashboard.noTransactions')}</p>
            </motion.div>
          ) : (
             expenses.map(expense => {
                const cat = categories.find(c => c.id === expense.categoryId);
                const expenseAmountLabel = formatPrivateCurrency(expense.amount);
                return (
                  <motion.div
                    key={expense.id}
                    variants={itemVariants}
                    layout
                    className="glass-card grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3.5 py-3 rounded-2xl shadow-sm group transition-all hover:shadow-md border border-gray-200 dark:border-gray-700"
                  >
                      <div className="row-span-2 w-10 h-10 rounded-xl flex items-center justify-center bg-gray-50 dark:bg-gray-950/50 shadow-inner shrink-0" style={{ color: cat?.color }}>
                        {cat ? getIcon(cat.icon) : getIcon('HelpCircle')}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-gray-900 dark:text-white truncate">{cat?.name || t('dashboard.unknownCategory')}</p>
                        <div className="flex items-center text-[10px] uppercase tracking-wider font-bold text-gray-400 dark:text-gray-200 gap-2 overflow-hidden">
                          <span className="shrink-0">{format(parseISO(expense.date), 'dd MMM yyyy', { locale: currentLocale })}</span>
                          {expense.note && (
                            <>
                              <span className="shrink-0">•</span>
                              <span className="truncate font-medium lowercase italic text-gray-500">{expense.note}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="row-span-2 col-start-3 row-start-1 flex shrink-0 items-center gap-0.5">
                      <button
                        onClick={(event) => startEditingExpense(expense, event.currentTarget)}
                        aria-label={t('common.edit')}
                        className="w-9 h-9 flex items-center justify-center text-gray-500 dark:text-gray-300 hover:text-primary p-1.5 rounded-xl hover:bg-primary/10 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-all focus:opacity-100"
                      >
                        {getIcon('Pencil')}
                      </button>
                      <button
                        onClick={() => handleDelete(expense)}
                        aria-label={t('common.delete')}
                        className="w-9 h-9 flex items-center justify-center text-gray-500 dark:text-gray-300 hover:text-red-500 dark:hover:text-red-400 p-1.5 rounded-xl hover:bg-red-50 dark:hover:bg-red-900/30 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-all focus:opacity-100"
                      >
                        {getIcon('Trash2')}
                      </button>
                      </div>
                      <span className="col-start-2 row-start-2 min-w-0 whitespace-nowrap tabular-nums font-bold text-rose-500 dark:text-rose-400 text-base sm:text-lg leading-tight">-{expenseAmountLabel}</span>
                  </motion.div>
                );
             })
          )}
        </motion.div>
      </div>
    </div>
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
              <h3 id="dashboard-edit-expense-title" className="text-xl font-black text-gray-900 dark:text-white">{t('dashboard.editTransaction')}</h3>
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
                onClick={() => {
                  const target = editingExpense;
                  cancelEditingExpense();
                  void handleDelete(target);
                }}
                className="px-5 py-3 rounded-xl text-sm font-black text-rose-500 border border-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition-all"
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
  </motion.div>
  );
}
