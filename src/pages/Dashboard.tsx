import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Link } from 'react-router-dom';
import {
  createCategory,
  createExpense,
  createExpenses,
  deleteExpense,
  handleSupabaseError,
  OperationType,
  restoreExpense,
  subscribeToCategories,
  subscribeToExpenses,
  subscribeToProfile,
  updateExpense,
} from '../lib/supabase';
import { parseAmount, cn, parseFlexibleDate, dateToTimestamp } from '../lib/utils';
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
  const currentMonthStart = startOfMonth(new Date()).getTime();
  const currentMonthEnd = endOfMonth(new Date()).getTime();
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
      .sort((a, b) => b.timestamp - a.timestamp)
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

    const parsedAmount = parseAmount(amountStr);
    if (parsedAmount <= 0) return null;

    const expenseDate = date;
    const expenseNote = note.trim();
    const timestamp = dateToTimestamp(expenseDate);

    return {
      id,
      userId: user.id,
      amount: parsedAmount,
      categoryId: selectedCategory,
      date: expenseDate,
      timestamp,
      note: expenseNote,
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

  const handleParseQuickInput = () => {
    const raw = quickInput.trim();
    if (!raw) return;

    const amountMatch = raw.match(/(?:^|\s)(\d[\d.,]*\s*k?)(?=\s|$)/i);
    if (!amountMatch || parseAmount(amountMatch[1]) <= 0) {
      alert(t('dashboard.quickParseError'));
      return;
    }

    const normalized = normalizeText(raw);
    const dateMatch = raw.match(/\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/);
    const relativeDate = normalized.includes('hom qua') || normalized.includes('yesterday')
      ? 'hôm qua'
      : normalized.includes('hom nay') || normalized.includes('today')
        ? 'hôm nay'
        : '';
    const parsedDate = parseFlexibleDate(dateMatch?.[0] || relativeDate) || date;

    let parsedNote = raw
      .replace(amountMatch[0], ' ')
      .replace(dateMatch?.[0] || '', ' ')
      .replace(/hôm nay|hom nay|today|hôm qua|hom qua|yesterday/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const categoryId = suggestCategoryId(parsedNote || raw);
    const category = categories.find(cat => cat.id === categoryId);
    if (category) {
      parsedNote = parsedNote.replace(new RegExp(escapeRegExp(category.name), 'i'), '').trim() || parsedNote;
    }

    setAmountStr(amountMatch[1].trim());
    setDate(parsedDate);
    setNote(parsedNote);
    if (categoryId) setSelectedCategory(categoryId);
  };

  useEffect(() => {
    if (!user) return;

    // Reset date to today on mount
    setDate(format(new Date(), 'yyyy-MM-dd'));

    const unsubCats = subscribeToCategories(user.id, (cats) => {
      setCategories(cats);
      setSelectedCategory((current) => cats.some(cat => cat.id === current) ? current : cats[0]?.id || '');
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}/categories`));

    const unsubBudget = subscribeToProfile(user.id, (profile) => {
      setBudget(profile?.monthlyBudget || 0);
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}`));

    // Monthly total listener
    const unsubMonthly = subscribeToExpenses(user.id, { startTimestamp: currentMonthStart, endTimestamp: currentMonthEnd }, (items) => {
      setCurrentMonthExpenses((current) => {
        const pendingItems = current.filter(item => item.pending && !items.some(saved => saved.id === item.id));
        return mergeMonthExpenses(items, pendingItems);
      });
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}/expenses`));

    const unsubExp = subscribeToExpenses(user.id, { limit: 10 }, (items) => {
      setExpenses((current) => {
        const pendingItems = current.filter(item => item.pending && !items.some(saved => saved.id === item.id));
        return mergeRecentExpenses(items, pendingItems);
      });
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}/expenses`));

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
       handleSupabaseError(error, OperationType.CREATE, `users/${user.id}/categories`);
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

    setQueuedExpenses((current) => [...current, draft]);
    setAmountStr('');
    setNote('');
  };

  const handleRemoveQueuedExpense = (id: string) => {
    setQueuedExpenses((current) => current.filter(item => item.id !== id));
  };

  const handleSaveBatch = async () => {
    if (!user || queuedExpenses.length === 0 || batchSaving) return;

    const itemsToSave = queuedExpenses;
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

  const startEditingExpense = (expense: any) => {
    setEditingExpense(expense);
    setEditAmountStr(String(expense.amount));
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
         handleSupabaseError(error, OperationType.DELETE, `users/${user.id}/expenses/${expense.id}`);
      }
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-8 w-full"
    >
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl font-black tracking-tight text-gray-900 dark:text-white">{t('dashboard.overview')}</h2>
          <p className="text-gray-500 dark:text-gray-300 mt-1">{t('dashboard.welcome')}</p>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-8 space-y-8">
          {/* Form nhập liệu nhanh - Đưa lên trên đầu */}
          <div className="glass-card p-6 md:p-8 rounded-3xl shadow-sm relative overflow-hidden border border-gray-200 dark:border-gray-700 bg-gradient-to-br from-white to-gray-50 dark:from-gray-900 dark:to-gray-950">
            <div className="absolute top-0 right-0 w-48 h-48 bg-primary/5 rounded-full -mr-24 -mt-24 blur-3xl"></div>
            <div className="absolute bottom-0 left-0 w-32 h-32 bg-primary/5 rounded-full -ml-16 -mb-16 blur-2xl"></div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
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
                 className="block w-full px-5 py-3.5 text-2xl font-black border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-2xl focus:ring-2 focus:ring-primary focus:border-transparent placeholder-gray-200 dark:placeholder-gray-800 transition-all outline-none"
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
               <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                  {categories.map((cat) => (
                    <motion.button
                      key={cat.id}
                      type="button"
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setSelectedCategory(cat.id)}
                      className={cn(
                        "flex items-center space-x-2 p-2.5 rounded-xl border transition-all text-xs font-bold group",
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
                        className="flex items-center space-x-1 col-span-2 sm:col-span-1"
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
                        className="flex items-center justify-center space-x-2 px-3 py-3 rounded-2xl border border-dashed border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:border-primary hover:text-primary transition-all text-sm font-semibold bg-white/20"
                      >
                        {getIcon('Plus')}
                        <span>{t('dashboard.newCategory')}</span>
                      </motion.button>
                    )}
                  </AnimatePresence>
               </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
               <div>
                 <label className="block font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest text-[9px]">{t('dashboard.dateLabel')}</label>
                 <input
                   type="date"
                   required
                   value={date}
                   onChange={(e) => setDate(e.target.value)}
                   className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none transition-all text-sm"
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
              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[10px] font-black uppercase tracking-widest text-primary">
                    {t('dashboard.batchQueueTitle')} ({queuedExpenses.length})
                  </p>
                  <p className="text-xs font-black text-gray-900 dark:text-white">
                    {t('dashboard.batchTotal')}: {formatPrivateCurrency(queuedExpenses.reduce((sum, item) => sum + item.amount, 0))}
                  </p>
                </div>

                <div className="space-y-2 max-h-48 overflow-y-auto pr-1 hide-scrollbar">
                  {queuedExpenses.map(item => {
                    const cat = categories.find(c => c.id === item.categoryId);
                    return (
                      <div key={item.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/80 dark:bg-gray-950/60 border border-gray-200 dark:border-gray-700 px-3 py-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-gray-50 dark:bg-black shrink-0" style={{ color: cat?.color }}>
                            {cat ? getIcon(cat.icon, 16) : getIcon('HelpCircle', 16)}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-black text-gray-900 dark:text-white truncate">{cat?.name || t('dashboard.unknownCategory')}</p>
                            <p className="text-[10px] font-bold text-gray-500 dark:text-gray-300 truncate">
                              {format(item.timestamp, 'dd/MM/yyyy', { locale: currentLocale })}
                              {item.note ? ` • ${item.note}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-sm font-black text-rose-500">-{formatPrivateCurrency(item.amount)}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveQueuedExpense(item.id)}
                            className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition-all"
                          >
                            {getIcon('Trash2', 16)}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleSaveBatch}
                  disabled={batchSaving}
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
             <div className="glass-card p-6 rounded-3xl border border-gray-200 dark:border-gray-700 border-l-4 border-l-primary">
                <p className="text-xs font-bold text-gray-400 dark:text-gray-200 uppercase tracking-widest mb-1">{t('dashboard.thisMonth')}</p>
                <p className="text-2xl font-black text-gray-900 dark:text-white">{formatPrivateCurrency(monthlyTotal)}</p>
             </div>
             <div className="glass-card p-6 rounded-3xl border border-gray-200 dark:border-gray-700 border-l-4 border-l-rose-500">
                <p className="text-xs font-bold text-gray-400 dark:text-gray-200 uppercase tracking-widest mb-1">{t('dashboard.largest')}</p>
                <p className="text-2xl font-black text-gray-900 dark:text-white">{formatPrivateCurrency(monthlyLargest)}</p>
             </div>
             <div className="glass-card p-6 rounded-3xl border border-gray-200 dark:border-gray-700 border-l-4 border-l-emerald-500">
                <p className="text-xs font-bold text-gray-400 dark:text-gray-200 uppercase tracking-widest mb-1">{t('dashboard.transactions')}</p>
                <p className="text-2xl font-black text-gray-900 dark:text-white">{monthlyCount}</p>
             </div>
          </div>

          {budget > 0 && (
            <div className="glass-card p-6 rounded-3xl relative overflow-hidden border border-gray-200 dark:border-gray-700">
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
          className="space-y-3 flex-1 overflow-y-auto pr-1 hide-scrollbar"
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
                return (
                  <motion.div
                    key={expense.id}
                    variants={itemVariants}
                    layout
                    className="glass-card p-4 rounded-2xl shadow-sm flex items-center justify-between group transition-all hover:scale-[1.02] hover:shadow-md border border-gray-200 dark:border-gray-700"
                  >
                    <div className="flex items-center space-x-4">
                      <div className="w-11 h-11 rounded-2xl flex items-center justify-center bg-gray-50 dark:bg-gray-950/50 shadow-inner" style={{ color: cat?.color }}>
                        {cat ? getIcon(cat.icon) : getIcon('HelpCircle')}
                      </div>
                      <div>
                        <p className="font-bold text-gray-900 dark:text-white">{cat?.name || t('dashboard.unknownCategory')}</p>
                        <div className="flex items-center text-[10px] uppercase tracking-wider font-bold text-gray-400 dark:text-gray-200 gap-2">
                          <span>{format(expense.timestamp, 'dd MMM yyyy', { locale: currentLocale })}</span>
                          {expense.note && (
                            <>
                              <span>•</span>
                              <span className="truncate max-w-[120px] font-medium lowercase italic text-gray-500">{expense.note}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center space-x-3">
                      <span className="font-bold text-rose-500 dark:text-rose-400 text-lg">-{formatPrivateCurrency(expense.amount)}</span>
                      <button
                        onClick={() => startEditingExpense(expense)}
                        className="w-9 h-9 flex items-center justify-center text-gray-500 dark:text-gray-300 hover:text-primary p-1.5 rounded-xl hover:bg-primary/10 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all focus:opacity-100"
                      >
                        {getIcon('Pencil')}
                      </button>
                      <button
                        onClick={() => handleDelete(expense)}
                        className="w-9 h-9 flex items-center justify-center text-gray-500 dark:text-gray-300 hover:text-red-500 dark:hover:text-red-400 p-1.5 rounded-xl hover:bg-red-50 dark:hover:bg-red-900/30 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all focus:opacity-100"
                      >
                        {getIcon('Trash2')}
                      </button>
                    </div>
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.form
            onSubmit={handleUpdateExpense}
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            className="w-full max-w-lg rounded-3xl bg-white dark:bg-gray-900 p-6 shadow-2xl border border-gray-200 dark:border-gray-700 space-y-4"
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
                onChange={(e) => setEditAmountStr(e.target.value)}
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
                  className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm font-bold"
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
                className="px-5 py-3 rounded-xl text-sm font-black text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition-all"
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
