import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Link } from 'react-router-dom';
import {
  createCategory,
  createExpense,
  createExpenses,
  deleteExpense,
  logSupabaseError,
  OperationType,
  restoreExpense,
  subscribeToCategories,
  subscribeToExpenses,
  subscribeToProfile,
  updateExpense,
} from '../lib/supabase';
import { parseAmount, cn, parseFlexibleDate, dateToTimestamp, getSingleLineCurrencyTextClass } from '../lib/utils';
import { getIcon, AVAILABLE_ICONS } from '../lib/icons';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import { vi, enUS } from 'date-fns/locale';
import { useLanguage } from '../contexts/LanguageContext';
import { usePrivacy } from '../contexts/PrivacyContext';
import { useUndo } from '../contexts/UndoContext';
import { motion, AnimatePresence } from 'motion/react';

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

export function Dashboard() {
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const { formatPrivateCurrency } = usePrivacy();
  const { registerUndo } = useUndo();
  const [categories, setCategories] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [currentMonthExpenses, setCurrentMonthExpenses] = useState<any[]>([]);
  const [budget, setBudget] = useState<number>(0);

  const [amountStr, setAmountStr] = useState('');
  const [quickInput, setQuickInput] = useState('');
  const [note, setNote] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [queuedExpenses, setQueuedExpenses] = useState<any[]>([]);
  const [batchSaving, setBatchSaving] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'saving' | 'error' | 'offline'>('synced');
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

  const currentLocale = language === 'vi' ? vi : enUS;
  const [monthKey, setMonthKey] = useState(() => format(new Date(), 'yyyy-MM'));
  useEffect(() => {
    const interval = window.setInterval(() => {
      const key = format(new Date(), 'yyyy-MM');
      setMonthKey(prev => prev !== key ? key : prev);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);
  const { currentMonthStart, currentMonthEnd } = useMemo(() => {
    const now = new Date();
    return {
      currentMonthStart: startOfMonth(now).getTime(),
      currentMonthEnd: endOfMonth(now).getTime(),
    };
  }, [monthKey]);
  const monthlyTotal = useMemo(
    () => currentMonthExpenses.reduce((acc: number, curr: any) => acc + curr.amount, 0),
    [currentMonthExpenses]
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

    setCurrentMonthExpenses((current) => {
      const withoutUpdated = current.filter(item => item.id !== updatedExpense.id);
      const isCurrentMonth = updatedExpense.timestamp >= currentMonthStart && updatedExpense.timestamp <= currentMonthEnd;
      return isCurrentMonth ? mergeMonthExpenses(withoutUpdated, [updatedExpense]) : withoutUpdated;
    });
  };

  const removeLocalExpenses = (ids: string[]) => {
    setExpenses((current) => current.filter(item => !ids.includes(item.id)));
    setCurrentMonthExpenses((current) => current.filter(item => !ids.includes(item.id)));
  };

  const buildDraftExpense = (id = crypto.randomUUID()) => {
    if (!user || !selectedCategory) return null;

    let finalAmount = parseAmount(amountStr);
    let finalNote = note.trim();
    let finalCategory = selectedCategory;

    if (/[a-zà-ỹ]/i.test(amountStr)) {
      const normalizedStr = amountStr.toLowerCase().replace(/\s+/g, '');
      const isJustK = /^[\d.,]+k$/.test(normalizedStr);
      if (!isJustK) {
        const parsed = parseQuickInputItems(amountStr);
        if (parsed.items.length > 0) {
          const item = parsed.items[0];
          finalAmount = item.amount;
          if (!finalNote && item.note) finalNote = item.note;
          if (item.categoryId && !note) finalCategory = item.categoryId;
        }
      }
    }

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

    const currentMonthItems = items.filter(item => item.timestamp >= currentMonthStart && item.timestamp <= currentMonthEnd);
    if (currentMonthItems.length > 0) {
      setCurrentMonthExpenses((current) => mergeMonthExpenses(current, currentMonthItems));
    }
  };

  const rollbackOptimisticExpenses = (ids: string[]) => {
    setExpenses((current) => current.filter(item => !ids.includes(item.id)));
    setCurrentMonthExpenses((current) => current.filter(item => !ids.includes(item.id)));
  };

  const getSyncLabel = () => {
    if (syncStatus === 'saving') return t('dashboard.syncSaving');
    if (syncStatus === 'error') return t('dashboard.syncError');
    if (syncStatus === 'offline') return t('dashboard.syncOffline');
    return t('dashboard.syncSynced');
  };

  const normalizeText = (value: string) => value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const suggestCategoryId = (value: string) => {
    const normalized = normalizeText(value);
    const keywordGroups = [
      { keywords: ['an', 'uong', 'cafe', 'coffee', 'banh', 'com', 'sang', 'trua', 'toi'], names: ['ăn uống', 'food'] },
      { keywords: ['xang', 'grab', 'taxi', 'xe', 'bus', 'di chuyen'], names: ['di chuyển', 'transport'] },
      { keywords: ['mua', 'shop', 'shopping', 'quan ao'], names: ['mua sắm', 'shopping'] },
      { keywords: ['dien', 'nuoc', 'hoa don', 'bill', 'internet'], names: ['hóa đơn', 'bill'] },
      { keywords: ['phim', 'game', 'giai tri'], names: ['giải trí', 'entertainment'] },
    ];

    const matchedGroup = keywordGroups.find(group => group.keywords.some(keyword => normalized.includes(keyword)));
    if (matchedGroup) {
      const matchedCategory = categories.find(cat => {
        const name = normalizeText(cat.name);
        return matchedGroup.names.some(groupName => name.includes(normalizeText(groupName)));
      });
      if (matchedCategory) return matchedCategory.id;
    }

    const categoryByName = categories.find(cat => normalized.includes(normalizeText(cat.name)));
    return categoryByName?.id || selectedCategory || categories[0]?.id || '';
  };

  const suggestCategory = (value: string) => {
    const normalized = normalizeText(value);
    const keywordGroups = [
      { keywords: ['an', 'uong', 'cafe', 'coffee', 'banh', 'com', 'sang', 'trua', 'toi'], names: ['ăn uống', 'food'] },
      { keywords: ['xang', 'grab', 'taxi', 'xe', 'bus', 'di chuyen', 'gui xe', 'gửi xe'], names: ['di chuyển', 'transport'] },
      { keywords: ['mua', 'shop', 'shopping', 'quan ao'], names: ['mua sắm', 'shopping'] },
      { keywords: ['dien', 'nuoc', 'hoa don', 'bill', 'internet'], names: ['hóa đơn', 'bill'] },
      { keywords: ['phim', 'game', 'giai tri'], names: ['giải trí', 'entertainment'] },
    ];

    const matchedGroup = keywordGroups.find(group => group.keywords.some(keyword => normalized.includes(normalizeText(keyword))));
    if (matchedGroup) {
      const matchedCategory = categories.find(cat => {
        const name = normalizeText(cat.name);
        return matchedGroup.names.some(groupName => name.includes(normalizeText(groupName)));
      });
      if (matchedCategory) return { id: matchedCategory.id, confident: true };
    }

    const categoryByName = categories.find(cat => normalized.includes(normalizeText(cat.name)));
    if (categoryByName) return { id: categoryByName.id, confident: true };

    return { id: selectedCategory || categories[0]?.id || '', confident: false };
  };

  const getQueuedExpenseWarnings = (item: any) => {
    const warnings: string[] = [];
    if (!item.categoryId || !categories.some(cat => cat.id === item.categoryId)) warnings.push(t('dashboard.batchWarningCategory'));
    if (!item.date || Number.isNaN(dateToTimestamp(item.date))) warnings.push(t('dashboard.batchWarningDate'));
    if (!item.amount || item.amount <= 0) warnings.push(t('dashboard.batchWarningAmount'));
    if (!String(item.note || '').trim()) warnings.push(t('dashboard.batchWarningNote'));
    if (item.needsReview) warnings.push(t('dashboard.batchWarningReview'));
    return warnings;
  };

  const hasInvalidQueuedExpense = queuedExpenses.some(item => {
    const warnings = getQueuedExpenseWarnings(item);
    return warnings.some(warning => warning !== t('dashboard.batchWarningNote') && warning !== t('dashboard.batchWarningReview'));
  });

  const cleanQuickNote = (value: string) => value
    .replace(/hôm nay|hom nay|today|hôm qua|hom qua|yesterday/gi, ' ')
    .replace(/[,:;|+/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const parseSmartAmountText = (value: string) => {
    const normalized = value
      .toLowerCase()
      .replace(/đ|vnd/g, '')
      .replace(/nghìn|ngan/g, 'k')
      .replace(/\s+/g, '');
    return parseAmount(normalized);
  };

  const parseQuickInputItems = (raw: string) => {
    const normalized = normalizeText(raw);
    const dateMatch = raw.match(/\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/);
    const relativeDate = normalized.includes('hom qua') || normalized.includes('yesterday')
      ? 'hôm qua'
      : normalized.includes('hom nay') || normalized.includes('today')
        ? 'hôm nay'
        : '';
    const parsedDate = parseFlexibleDate(dateMatch?.[0] || relativeDate) || date;
    const content = raw
      .replace(dateMatch?.[0] || '', ' ')
      .replace(/hôm nay|hom nay|today|hôm qua|hom qua|yesterday/gi, ' ');
    const amountRegex = /\d[\d.,]*(?:\s*(?:k|nghìn|ngan|đ|vnd))?/gi;
    const matches = Array.from(content.matchAll(amountRegex))
      .map(match => ({
        text: match[0],
        index: match.index ?? 0,
        end: (match.index ?? 0) + match[0].length,
        amount: parseSmartAmountText(match[0]),
      }))
      .filter(match => match.amount > 0);

    const items = matches.map((match, index) => {
      const previousEnd = index > 0 ? matches[index - 1].end : 0;
      const nextStart = index < matches.length - 1 ? matches[index + 1].index : content.length;
      const before = cleanQuickNote(content.slice(previousEnd, match.index));
      const after = cleanQuickNote(content.slice(match.end, nextStart));
      const noteText = before || after || raw;
      const categorySuggestion = suggestCategory(noteText);
      const category = categories.find(cat => cat.id === categorySuggestion.id);
      const noteWithoutCategory = category
        ? cleanQuickNote(noteText.replace(new RegExp(escapeRegExp(category.name), 'i'), '')) || noteText
        : noteText;

      return {
        amount: match.amount,
        amountText: match.text.trim(),
        categoryId: categorySuggestion.id,
        date: parsedDate,
        note: noteWithoutCategory,
        needsReview: !categorySuggestion.confident || !noteWithoutCategory.trim(),
      };
    }).filter(item => item.categoryId);

    return { date: parsedDate, items };
  };

  const handleParseQuickInput = () => {
    const raw = quickInput.trim();
    if (!raw) return;

    const parsed = parseQuickInputItems(raw);
    if (parsed.items.length === 0) {
      alert(t('dashboard.quickParseError'));
      return;
    }

    if (parsed.items.length > 1 && user) {
      const now = new Date().toISOString();
      const drafts = parsed.items.map(item => ({
        id: crypto.randomUUID(),
        userId: user.id,
        amount: item.amount,
        categoryId: item.categoryId,
        date: item.date,
        timestamp: dateToTimestamp(item.date),
        note: item.note,
        createdAt: now,
        updatedAt: now,
        pending: true,
        needsReview: item.needsReview,
      }));
      setQueuedExpenses((current) => [...current, ...drafts]);
      setAmountStr('');
      setNote('');
      setDate(parsed.date);
      setQuickInput('');
      setSelectedCategory(drafts[0]?.categoryId || selectedCategory);
      return;
    }

    const item = parsed.items[0];
    setAmountStr(item.amountText);
    setDate(item.date);
    setNote(item.note);
    if (item.categoryId) setSelectedCategory(item.categoryId);
  };

  useEffect(() => {
    if (!user) return;

    // Reset date to today on mount
    setDate(format(new Date(), 'yyyy-MM-dd'));

    const unsubCats = subscribeToCategories(user.id, (cats) => {
      setCategories(cats);
      setSelectedCategory((current) => cats.some(cat => cat.id === current) ? current : cats[0]?.id || '');
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}/categories`));

    const unsubBudget = subscribeToProfile(user.id, (profile) => {
      setBudget(profile?.monthlyBudget || 0);
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}`));

    // Monthly total listener
    const unsubMonthly = subscribeToExpenses(user.id, { startTimestamp: currentMonthStart, endTimestamp: currentMonthEnd }, (items) => {
      setCurrentMonthExpenses((current) => {
        const pendingItems = current.filter(item => item.pending && !items.some(saved => saved.id === item.id));
        return mergeMonthExpenses(items, pendingItems);
      });
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}/expenses`));

    const unsubExp = subscribeToExpenses(user.id, { limit: 10 }, (items) => {
      setExpenses((current) => {
        const pendingItems = current.filter(item => item.pending && !items.some(saved => saved.id === item.id));
        return mergeRecentExpenses(items, pendingItems);
      });
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}/expenses`));

    return () => {
      unsubCats();
      unsubBudget();
      unsubMonthly();
      unsubExp();
    };
  }, [user, currentMonthStart, currentMonthEnd]);

  useEffect(() => {
    const updateOnlineState = () => setSyncStatus(navigator.onLine ? 'synced' : 'offline');
    updateOnlineState();
    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);
    return () => {
      window.removeEventListener('online', updateOnlineState);
      window.removeEventListener('offline', updateOnlineState);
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
    setSyncStatus('saving');
    applyOptimisticExpenses([optimisticExpense]);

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
      setSyncStatus('synced');
    } catch (error) {
      rollbackOptimisticExpenses([optimisticExpense.id]);
      setAmountStr((current) => current || previousAmountStr);
      setNote((current) => current || previousNote);
      setSyncStatus('error');
      console.error('Failed to save expense:', error);
      alert(t('common.error'));
    }
  };

  const handleAddToBatch = () => {
    const draft = buildDraftExpense();
    if (!draft) return;

    setQueuedExpenses((current) => [...current, { ...draft, needsReview: !draft.note.trim() }]);
    setAmountStr('');
    setNote('');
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
      alert(t('dashboard.batchFixRequired'));
      return;
    }

    const itemsToSave = queuedExpenses.map(item => ({
      ...item,
      note: String(item.note || '').trim(),
      timestamp: dateToTimestamp(item.date),
    }));
    setBatchSaving(true);
    setQueuedExpenses([]);
    setSyncStatus('saving');
    applyOptimisticExpenses(itemsToSave);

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
      setSyncStatus('synced');
    } catch (error) {
      rollbackOptimisticExpenses(itemsToSave.map(item => item.id));
      setQueuedExpenses((current) => [...itemsToSave, ...current]);
      setSyncStatus('error');
      console.error('Failed to save batch expenses:', error);
      alert(t('common.error'));
    } finally {
      setBatchSaving(false);
    }
  };

  const handleAmountChange = (e: React.ChangeEvent<HTMLInputElement>, setter: (v: string) => void) => {
    const val = e.target.value;
    const rawValue = val.replace(/\./g, '');
    if (/^\d*$/.test(rawValue)) {
      setter(rawValue ? new Intl.NumberFormat('vi-VN').format(Number(rawValue)) : '');
    } else {
      setter(val);
    }
  };

  const startEditingExpense = (expense: any) => {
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
    setSyncStatus('saving');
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
      setSyncStatus('synced');
      cancelEditingExpense();
    } catch (error) {
      updateLocalExpense(previousExpense);
      setSyncStatus('error');
      console.error('Failed to update expense:', error);
      alert(t('common.error'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (expense: any) => {
    if (!user) return;
    if (confirm(t('dashboard.deleteConfirm'))) {
      try {
         setSyncStatus('saving');
         removeLocalExpenses([expense.id]);
         await deleteExpense(user.id, expense.id);
         registerUndo({
           label: t('undo.deletedExpense'),
           undo: async () => {
             await restoreExpense(user.id, expense.id);
           },
         });
         setSyncStatus('synced');
      } catch (error) {
         updateLocalExpense(expense);
         setSyncStatus('error');
         logSupabaseError(error, OperationType.DELETE, `users/${user.id}/expenses/${expense.id}`);
      }
    }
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
          <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-gray-900 dark:text-white">{t('dashboard.overview')}</h2>
          <p className="text-sm sm:text-base text-gray-500 dark:text-gray-300 mt-1">{t('dashboard.welcome')}</p>
        </div>
        <div className="flex items-center space-x-3">
          <div className={cn(
            "glass-card px-4 py-2 rounded-2xl flex items-center space-x-2 border",
            syncStatus === 'error' ? "border-rose-200 text-rose-600" :
            syncStatus === 'offline' ? "border-amber-200 text-amber-600" :
            "border-primary/10 text-gray-700 dark:text-gray-300"
          )}>
            <span className={cn(
              "w-2 h-2 rounded-full",
              syncStatus === 'saving' ? "bg-amber-500 animate-pulse" :
              syncStatus === 'error' ? "bg-rose-500" :
              syncStatus === 'offline' ? "bg-amber-500" :
              "bg-primary animate-pulse"
            )}></span>
            <span className="text-sm font-bold">{getSyncLabel()}</span>
          </div>
        </div>
      </div>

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

            <form onSubmit={handleSubmit} className="space-y-4 relative z-10">
            <div>
               <label className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.smartInputLabel')}</label>
               <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
                 <input
                   type="text"
                   placeholder={t('dashboard.smartInputPlaceholder')}
                   value={quickInput}
                   onChange={(e) => setQuickInput(e.target.value)}
                   onKeyDown={(e) => {
                     if (e.key === 'Enter') {
                       e.preventDefault();
                       handleParseQuickInput();
                     }
                   }}
                   className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-primary/5 dark:bg-primary/10 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none placeholder-gray-400 dark:placeholder-gray-600 transition-all text-sm font-bold"
                 />
                 <button
                   type="button"
                   onClick={handleParseQuickInput}
                   disabled={!quickInput.trim()}
                   className="px-5 py-3 rounded-xl bg-primary text-primary-foreground text-sm font-black disabled:opacity-50 transition-all"
                 >
                   {t('dashboard.smartInputApply')}
                 </button>
               </div>
            </div>

            <div>
               <label className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.amountLabel')}</label>
               <input
                 type="text"
                 required
                 placeholder={t('dashboard.amountPlaceholder')}
                 value={amountStr}
                 onChange={(e) => setAmountStr(e.target.value)}
                 className="block w-full px-5 py-3.5 text-2xl font-black border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-2xl focus:ring-2 focus:ring-primary focus:border-transparent placeholder-gray-300 dark:placeholder-gray-800 transition-all outline-none"
               />
               {amountStr && parseAmount(amountStr) > 0 && (
                 <motion.p
                   initial={{ opacity: 0, x: -5 }} animate={{ opacity: 1, x: 0 }}
                   className="mt-2 text-[10px] text-primary font-black uppercase tracking-widest px-1"
                 >
                   {t('dashboard.recorded')}: {formatPrivateCurrency(parseAmount(amountStr))}
                 </motion.p>
               )}
            </div>

            <div>
               <label className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-3 uppercase tracking-widest">{t('dashboard.categoryLabel')}</label>
               <div className="flex w-full gap-2 overflow-x-auto pb-1 hide-scrollbar sm:grid sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 sm:overflow-visible sm:pb-0">
                  {categories.map((cat) => (
                    <motion.button
                      key={cat.id}
                      type="button"
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setSelectedCategory(cat.id)}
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
                          placeholder={t('dashboard.categoryName')}
                          className="w-full text-sm px-3 py-3 rounded-2xl border border-primary/30 dark:border-primary/50 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-primary outline-none transition-all"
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
                 <label className="block font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest text-[9px]">{t('dashboard.dateLabel')}</label>
                 <input
                   type="date"
                   required
                   value={date}
                   onChange={(e) => setDate(e.target.value)}
                   className="block w-full max-w-full appearance-none min-w-0 px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none transition-all text-sm"
                 />
               </div>
               <div>
                 <label className="block font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest text-[9px]">{t('dashboard.noteLabel')}</label>
                 <input
                   type="text"
                   placeholder={t('dashboard.notePlaceholder')}
                   value={note}
                   onChange={(e) => setNote(e.target.value)}
                   className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none placeholder-gray-300 dark:placeholder-gray-700 transition-all text-sm"
                   maxLength={100}
                 />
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
                            onClick={() => handleRemoveQueuedExpense(item.id)}
                            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-rose-500 transition-all hover:bg-rose-50 dark:hover:bg-rose-950/20"
                          >
                            {getIcon('Trash2', 17)}
                          </button>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={String(item.amount || '')}
                            onChange={(e) => updateQueuedExpense(item.id, { amount: parseAmount(e.target.value) })}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 text-right font-black text-rose-500 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900"
                          />
                          <select
                            value={item.categoryId || ''}
                            onChange={(e) => updateQueuedExpense(item.id, { categoryId: e.target.value })}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-3 font-black text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                          >
                            {categories.map(category => (
                              <option key={category.id} value={category.id}>{category.name}</option>
                            ))}
                          </select>
                          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
                            <input
                              type="date"
                              value={item.date || ''}
                              onChange={(e) => updateQueuedExpense(item.id, { date: e.target.value })}
                              className="w-full max-w-full appearance-none min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-3 font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                            />
                            <input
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
                            type="text"
                            inputMode="numeric"
                            value={String(item.amount || '')}
                            onChange={(e) => updateQueuedExpense(item.id, { amount: parseAmount(e.target.value) })}
                            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-right font-black text-rose-500 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900"
                          />
                        </td>
                        <td className="px-3 py-3 align-top">
                          <div className="flex items-center gap-2">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-50 dark:bg-black" style={{ color: cat?.color }}>
                              {cat ? getIcon(cat.icon, 16) : getIcon('HelpCircle', 16)}
                            </span>
                            <select
                              value={item.categoryId || ''}
                              onChange={(e) => updateQueuedExpense(item.id, { categoryId: e.target.value })}
                              className="min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2 font-black text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                            >
                              {categories.map(category => (
                                <option key={category.id} value={category.id}>{category.name}</option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top">
                          <input
                            type="date"
                            value={item.date || ''}
                            onChange={(e) => updateQueuedExpense(item.id, { date: e.target.value })}
                            className="w-full max-w-full appearance-none min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                          />
                        </td>
                        <td className="px-3 py-3 align-top">
                          <input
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
                disabled={parseAmount(amountStr) <= 0}
                className="w-full flex justify-center py-4 px-4 border border-primary/20 rounded-2xl text-base font-black text-primary bg-primary/5 hover:bg-primary/10 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 transition-all uppercase tracking-widest"
              >
                {t('dashboard.addToBatch')}
              </button>

              <motion.button
                 type="submit"
                 whileHover={{ scale: 1.01 }}
                 whileTap={{ scale: 0.99 }}
                 disabled={parseAmount(amountStr) <= 0}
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
                          <span className="shrink-0">{format(expense.timestamp, 'dd MMM yyyy', { locale: currentLocale })}</span>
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
                        onClick={() => startEditingExpense(expense)}
                        className="w-9 h-9 flex items-center justify-center text-gray-500 dark:text-gray-300 hover:text-primary p-1.5 rounded-xl hover:bg-primary/10 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-all focus:opacity-100"
                      >
                        {getIcon('Pencil')}
                      </button>
                      <button
                        onClick={() => handleDelete(expense)}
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
            onSubmit={handleUpdateExpense}
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-gray-900 p-5 sm:p-6 shadow-2xl border border-gray-200 dark:border-gray-700 space-y-4"
          >
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-xl font-black text-gray-900 dark:text-white">{t('dashboard.editTransaction')}</h3>
              <button type="button" onClick={cancelEditingExpense} className="w-9 h-9 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 flex items-center justify-center">
                {getIcon('X')}
              </button>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.amountLabel')}</label>
              <input
                type="text"
                required
                value={editAmountStr}
                onChange={(e) => handleAmountChange(e, setEditAmountStr)}
                className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm font-bold"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.dateLabel')}</label>
                <input
                  type="date"
                  required
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="block w-full max-w-full appearance-none min-w-0 px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.categoryLabel')}</label>
                <select
                  required
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm font-bold"
                >
                  {categories.map(cat => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.noteLabel')}</label>
              <input
                type="text"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm"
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
