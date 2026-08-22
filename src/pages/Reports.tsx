import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  deleteExpense,
  fetchExpenseReportPage,
  fetchExpenseReportSummary,
  fetchExpenseById,
  isCategorySelectable,
  logSupabaseError,
  OperationType,
  restoreExpense,
  subscribeToCategories,
  subscribeToExpenseChanges,
  updateExpense,
} from '../lib/supabase';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { cn, dateToTimestamp, parseAmount, getSingleLineCurrencyTextClass } from '../lib/utils';
import { getIcon } from '../lib/icons';
import { startOfMonth, endOfMonth, startOfYear, endOfYear, format, isValid, parseISO, subMonths } from 'date-fns';
import { vi, enUS } from 'date-fns/locale';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, AreaChart, Area, XAxis, YAxis, CartesianGrid, BarChart, Bar, ReferenceLine } from 'recharts';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowRight, ChevronDown, Calendar as CalendarIcon, TrendingUp, PieChart as PieChartIcon, BarChart3, Search, Table2, GripVertical, SlidersHorizontal, X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { usePrivacy } from '../contexts/PrivacyContext';
import { useTheme } from '../contexts/ThemeContext';
import { useUndo } from '../contexts/UndoContext';
import { useFeedback } from '../contexts/FeedbackContext';
import { isValidDateRange } from '../lib/analytics';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useOfflineSync } from '../contexts/OfflineSyncContext';
import { readTabState, writeTabState } from '../lib/tabState';

type FilterType = 'month' | 'last_month' | 'year' | 'custom';
type ChartType = 'area' | 'pie' | 'bar' | 'table';
type SortMode = 'newest' | 'oldest' | 'amount_desc' | 'amount_asc' | 'category_az' | 'note_az';

const DEFAULT_CHART_ORDER: ChartType[] = ['table', 'bar', 'pie', 'area'];
const REPORT_PAGE_SIZE = 50;

const getReportsTabState = (userId: string | undefined) => {
  const defaults = {
    startDate: format(startOfMonth(new Date()), 'yyyy-MM-dd'),
    endDate: format(endOfMonth(new Date()), 'yyyy-MM-dd'),
    activeFilter: 'month' as FilterType,
    activeChart: 'table' as ChartType,
    searchTerm: '',
    categoryFilter: 'all',
    minAmount: '',
    maxAmount: '',
    sortMode: 'newest' as SortMode,
  };
  const saved = readTabState(userId, 'reports', defaults);
  const filterTypes: FilterType[] = ['month', 'last_month', 'year', 'custom'];
  const chartTypes: ChartType[] = ['area', 'pie', 'bar', 'table'];
  const sortModes: SortMode[] = ['newest', 'oldest', 'amount_desc', 'amount_asc', 'category_az', 'note_az'];

  return {
    startDate: typeof saved.startDate === 'string' ? saved.startDate : defaults.startDate,
    endDate: typeof saved.endDate === 'string' ? saved.endDate : defaults.endDate,
    activeFilter: filterTypes.includes(saved.activeFilter as FilterType) ? saved.activeFilter : defaults.activeFilter,
    activeChart: chartTypes.includes(saved.activeChart as ChartType) ? saved.activeChart : defaults.activeChart,
    searchTerm: typeof saved.searchTerm === 'string' ? saved.searchTerm : '',
    categoryFilter: typeof saved.categoryFilter === 'string' ? saved.categoryFilter : 'all',
    minAmount: typeof saved.minAmount === 'string' ? saved.minAmount : '',
    maxAmount: typeof saved.maxAmount === 'string' ? saved.maxAmount : '',
    sortMode: sortModes.includes(saved.sortMode as SortMode) ? saved.sortMode : defaults.sortMode,
  };
};

const containerVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.16 } }
};

const itemVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.16 } }
};

const getSingleLineNameTextClass = (value: string) => {
  const length = value.trim().length;
  if (length >= 26) return 'text-sm sm:text-base';
  if (length >= 18) return 'text-base sm:text-lg';
  return 'text-lg sm:text-xl';
};

const getCompactTransactionAmountTextClass = (value: string) => {
  const length = value.replace(/\s/g, '').length;
  if (length >= 18) return 'text-[0.65rem]';
  if (length >= 14) return 'text-[0.7rem]';
  if (length >= 11) return 'text-xs';
  return 'text-sm';
};

const filterReportExpenses = (
  items: any[],
  categories: any[],
  searchTerm: string,
  categoryFilter: string,
  minAmount: string,
  maxAmount: string
) => {
  const min = parseAmount(minAmount);
  const max = parseAmount(maxAmount);
  const keyword = searchTerm.trim().toLowerCase();

  return items.filter(exp => {
    const cat = categories.find(c => c.id === exp.categoryId);
    const note = String(exp.note || '').toLowerCase();
    const categoryName = String(cat?.name || '').toLowerCase();
    const matchesKeyword = !keyword || note.includes(keyword) || categoryName.includes(keyword);
    const matchesCategory = categoryFilter === 'all' || exp.categoryId === categoryFilter;
    const matchesMin = min <= 0 || exp.amount >= min;
    const matchesMax = max <= 0 || exp.amount <= max;
    return matchesKeyword && matchesCategory && matchesMin && matchesMax;
  });
};

export function Reports() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const { privacyMode, formatPrivateCurrency } = usePrivacy();
  const { actualTheme } = useTheme();
  const { registerUndo } = useUndo();
  const { notify } = useFeedback();
  const { drafts } = useOfflineSync();
  const restoredTabState = useMemo(() => getReportsTabState(user?.id), [user?.id]);
  const tickColor = actualTheme === 'dark' ? '#e5e7eb' : '#111827';
  const chartTooltipStyle = actualTheme === 'dark'
    ? { borderRadius: '12px', border: '1px solid #34312D', backgroundColor: '#1C1B19', boxShadow: '0 1px 3px rgb(0 0 0 / 0.2)', color: '#f9fafb' }
    : { borderRadius: '12px', border: '1px solid #E6E2DC', backgroundColor: '#FFFFFF', boxShadow: '0 1px 3px rgb(0 0 0 / 0.08)', color: '#1F1E1B' };
  const [categories, setCategories] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [reportSummary, setReportSummary] = useState<Awaited<ReturnType<typeof fetchExpenseReportSummary>> | null>(null);
  const [reportPageTotalCount, setReportPageTotalCount] = useState(0);
  const [reportRefreshVersion, setReportRefreshVersion] = useState(0);

  const [startDate, setStartDate] = useState(restoredTabState.startDate);
  const [endDate, setEndDate] = useState(restoredTabState.endDate);
  const [activeFilter, setActiveFilter] = useState<FilterType>(restoredTabState.activeFilter);
  const [showFilterDropdown, setShowFilterDropdown] = useState(false);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const [activeChart, setActiveChart] = useState<ChartType>(restoredTabState.activeChart);
  const [chartOrder, setChartOrder] = useState<ChartType[]>(() => {
    const saved = localStorage.getItem('reports-chart-order');
    if (!saved) return DEFAULT_CHART_ORDER;
    try {
      const parsed = JSON.parse(saved) as ChartType[];
      return DEFAULT_CHART_ORDER.every(id => parsed.includes(id)) ? parsed.filter(id => DEFAULT_CHART_ORDER.includes(id)) : DEFAULT_CHART_ORDER;
    } catch {
      return DEFAULT_CHART_ORDER;
    }
  });
  const [searchTerm, setSearchTerm] = useState(restoredTabState.searchTerm);
  const [categoryFilter, setCategoryFilter] = useState(restoredTabState.categoryFilter);
  const [minAmount, setMinAmount] = useState(restoredTabState.minAmount);
  const [maxAmount, setMaxAmount] = useState(restoredTabState.maxAmount);
  const [sortMode, setSortMode] = useState<SortMode>(restoredTabState.sortMode);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [draggingChart, setDraggingChart] = useState<ChartType | null>(null);
  const [editingExpense, setEditingExpense] = useState<any | null>(null);
  const [editAmountStr, setEditAmountStr] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingExpenseId, setDeletingExpenseId] = useState<string | null>(null);
  const [loadedExpenseQueryKey, setLoadedExpenseQueryKey] = useState('');
  const [expenseLoadErrorKey, setExpenseLoadErrorKey] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [isDesktop, setIsDesktop] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 768px)').matches);
  const longPressTimerRef = useRef<number | null>(null);
  const deepLinkRequestRef = useRef<string | null>(null);
  const dateRangeIsValid = useMemo(() => isValidDateRange({ startDate, endDate }), [endDate, startDate]);
  const expenseQueryKey = `${user?.id || 'signed-out'}:${startDate}:${endDate}:${searchTerm}:${categoryFilter}:${minAmount}:${maxAmount}:${sortMode}:${currentPage}:${reportRefreshVersion}`;
  const expensesLoading = Boolean(user) && dateRangeIsValid && loadedExpenseQueryKey !== expenseQueryKey;
  const expenseLoadError = expenseLoadErrorKey === expenseQueryKey;

  const currentLocale = language === 'vi' ? vi : enUS;
  useEffect(() => {
    writeTabState(user?.id, 'reports', {
      startDate,
      endDate,
      activeFilter,
      activeChart,
      searchTerm,
      categoryFilter,
      minAmount,
      maxAmount,
      sortMode,
    });
  }, [activeChart, activeFilter, categoryFilter, endDate, maxAmount, minAmount, searchTerm, sortMode, startDate, user?.id]);
  const activeCategories = useMemo(() => categories.filter(isCategorySelectable), [categories]);
  useEffect(() => {
    if (categoryFilter !== 'all' && categories.length > 0 && !activeCategories.some(category => category.id === categoryFilter)) {
      setCategoryFilter('all');
    }
  }, [activeCategories, categories.length, categoryFilter]);
  const editCategoryOptions = useMemo(() => {
    if (!editCategory || activeCategories.some(category => category.id === editCategory)) return activeCategories;
    const currentCategory = categories.find(category => category.id === editCategory);
    return currentCategory ? [currentCategory, ...activeCategories] : activeCategories;
  }, [activeCategories, categories, editCategory]);

  const chartTabs = useMemo(() => ({
    area: { id: 'area' as ChartType, label: t('reports.trend'), icon: TrendingUp },
    pie: { id: 'pie' as ChartType, label: t('reports.distribution'), icon: PieChartIcon },
    bar: { id: 'bar' as ChartType, label: t('reports.barChart'), icon: BarChart3 },
    table: { id: 'table' as ChartType, label: t('reports.table'), icon: Table2 },
  }), [t]);

  const sortOptions = [
    { id: 'newest', label: t('reports.sortNewest') },
    { id: 'oldest', label: t('reports.sortOldest') },
    { id: 'amount_desc', label: t('reports.sortAmountDesc') },
    { id: 'amount_asc', label: t('reports.sortAmountAsc') },
    { id: 'category_az', label: t('reports.sortCategoryAZ') },
    { id: 'note_az', label: t('reports.sortNoteAZ') },
  ] satisfies Array<{ id: SortMode; label: string }>;

  useEffect(() => {
    localStorage.setItem('reports-chart-order', JSON.stringify(chartOrder));
  }, [chartOrder]);

  useEffect(() => {
    if (!user) return;
    const unsubCats = subscribeToCategories(user.id, (items) => {
      setCategories(items);
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}/categories`));
    return () => unsubCats();
  }, [user]);

  const reportFilter = useMemo(() => ({
    startDate,
    endDate,
    search: searchTerm,
    categoryId: categoryFilter === 'all' ? undefined : categoryFilter,
    minAmount: parseAmount(minAmount) || undefined,
    maxAmount: parseAmount(maxAmount) || undefined,
  }), [categoryFilter, endDate, maxAmount, minAmount, searchTerm, startDate]);

  useEffect(() => {
    if (!user || !dateRangeIsValid) {
      setExpenses([]);
      setReportSummary(null);
      setReportPageTotalCount(0);
      setLoadedExpenseQueryKey(expenseQueryKey);
      setExpenseLoadErrorKey(null);
      return;
    }
    let active = true;
    setExpenseLoadErrorKey(null);
    const bucket = activeFilter === 'year' ? 'month' : 'day';
    void Promise.all([
      fetchExpenseReportSummary(reportFilter, bucket),
      fetchExpenseReportPage(reportFilter, sortMode, currentPage, REPORT_PAGE_SIZE),
    ]).then(([summary, page]) => {
      if (!active) return;
      setReportSummary(summary);
      setExpenses(page.rows);
      setReportPageTotalCount(page.totalCount);
      setLoadedExpenseQueryKey(expenseQueryKey);
      setExpenseLoadErrorKey(null);
    }).catch((error) => {
      if (!active) return;
      setExpenses([]);
      setReportSummary(null);
      setReportPageTotalCount(0);
      setLoadedExpenseQueryKey(expenseQueryKey);
      setExpenseLoadErrorKey(expenseQueryKey);
      logSupabaseError(error, OperationType.GET, `users/${user.id}/expense-report`);
    });
    return () => { active = false; };
  }, [activeFilter, currentPage, dateRangeIsValid, expenseQueryKey, reportFilter, sortMode, user]);

  useEffect(() => {
    if (!user) return;
    let timer: number | undefined;
    const unsubscribe = subscribeToExpenseChanges(user.id, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setReportRefreshVersion(version => version + 1), 250);
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [user]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(mediaQuery.matches);
    update();
    mediaQuery.addEventListener('change', update);
    return () => mediaQuery.removeEventListener('change', update);
  }, []);

  const pendingDrafts = useMemo(() => drafts.filter(draft => draft.date >= startDate && draft.date <= endDate).map(draft => ({ ...draft, pending: true })), [drafts, endDate, startDate]);
  const reportExpenses = dateRangeIsValid && !expensesLoading ? [...expenses, ...pendingDrafts] : [];
  const pendingExpenseCount = pendingDrafts.length;
  const filteredExpenses = useMemo(() => filterReportExpenses(reportExpenses, categories, searchTerm, categoryFilter, minAmount, maxAmount), [categories, categoryFilter, maxAmount, minAmount, reportExpenses, searchTerm]);
  const sortedExpenses = filteredExpenses;
  const pageCount = Math.max(1, Math.ceil((reportPageTotalCount + pendingExpenseCount) / REPORT_PAGE_SIZE));
  const activePage = Math.min(currentPage, pageCount);
  const pageExpenses = sortedExpenses;

  useEffect(() => {
    setCurrentPage(1);
  }, [categoryFilter, endDate, maxAmount, minAmount, searchTerm, sortMode, startDate]);

  useEffect(() => {
    setCurrentPage(page => Math.min(page, pageCount));
  }, [pageCount]);

  const categoryTotals = useMemo(() => {
    const amounts = new Map<string, number>((reportSummary?.categoryTotals || []).filter((entry) => entry.categoryId).map((entry) => [entry.categoryId!, entry.amount]));
    pendingDrafts.forEach((draft) => amounts.set(draft.categoryId, (amounts.get(draft.categoryId) || 0) + Number(draft.amount || 0)));
    return [...amounts.entries()]
      .map(([categoryId, amount]) => {
        const cat = categories.find(c => c.id === categoryId);
        return {
          id: categoryId,
          name: cat?.name || t('dashboard.unknownCategory'),
          color: cat?.color || '#cbd5e1',
          icon: cat?.icon || 'HelpCircle',
          amount
        };
      })
      .sort((a, b) => b.amount - a.amount);
  }, [categories, pendingDrafts, reportSummary?.categoryTotals, t]);

  const timeData = useMemo(() => {
    return (reportSummary?.timeTotals || [])
      .map(({ bucket: dateKey, amount }) => {
        let label = dateKey;
        if (activeFilter === 'year') {
           label = format(parseISO(`${dateKey}-01`), 'MM/yyyy', { locale: currentLocale });
        } else {
           label = format(parseISO(dateKey), 'dd/MM', { locale: currentLocale });
        }
        return {
          label,
          amount
        };
      });
  }, [activeFilter, currentLocale, reportSummary?.timeTotals]);

  const pendingTotal = pendingDrafts.reduce((sum, draft) => sum + Number(draft.amount || 0), 0);
  const totalExpense = (reportSummary?.totalAmount || 0) + pendingTotal;
  const largestTransactionAmount = Math.max(reportSummary?.largestAmount || 0, ...pendingDrafts.map(draft => Number(draft.amount || 0)));
  const averageExpense = reportSummary && reportSummary.populatedBucketCount > 0 ? totalExpense / reportSummary.populatedBucketCount : 0;
  const trendData = useMemo(() => {
    if (timeData.length !== 1) return timeData;
    return [{ label: t('reports.startPoint'), amount: 0 }, ...timeData];
  }, [timeData, t]);
  const centerTotalSize = totalExpense >= 100000000 ? 'text-xl sm:text-2xl' : totalExpense >= 10000000 ? 'text-2xl sm:text-3xl' : 'text-3xl';
  const totalExpenseLabel = formatPrivateCurrency(totalExpense);
  const largestTransactionLabel = formatPrivateCurrency(largestTransactionAmount);
  const mostExpensiveCategory = categoryTotals[0];

  const formatReportNumber = (value: number) => {
    if (privacyMode) return '•••';
    if (value >= 1000) {
      return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(value / 1000)}k`;
    }
    return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(value);
  };

  const getCategoryForExpense = (expense: any) => categories.find(cat => cat.id === expense.categoryId);

  const isExpenseInReportRange = (expense: any) => {
    const rangeStart = dateToTimestamp(startDate);
    const rangeEnd = dateToTimestamp(endDate, '23:59:59.999');
    return Number.isFinite(rangeStart)
      && Number.isFinite(rangeEnd)
      && expense.timestamp >= rangeStart
      && expense.timestamp <= rangeEnd;
  };

  const upsertLocalExpense = (expense: any) => {
    setExpenses((current) => {
      const withoutExpense = current.filter(item => item.id !== expense.id);
      return isExpenseInReportRange(expense) ? [expense, ...withoutExpense] : withoutExpense;
    });
  };

  const startEditingExpense = (expense: any, trigger?: HTMLElement | null) => {
    captureEditTrigger(trigger);
    setEditingExpense(expense);
    setEditAmountStr(new Intl.NumberFormat('vi-VN').format(expense.amount));
    setEditDate(expense.date);
    setEditCategory(categories.some(category => category.id === expense.categoryId) ? expense.categoryId : activeCategories[0]?.id || '');
    setEditNote(expense.note || '');
  };

  const cancelEditingExpense = () => {
    if (savingEdit || deletingExpenseId) return;
    setEditingExpense(null);
    setEditAmountStr('');
    setEditDate('');
    setEditCategory('');
    setEditNote('');
  };
  const { dialogRef: editDialogRef, captureTrigger: captureEditTrigger } = useDialogFocus<HTMLFormElement>(Boolean(editingExpense), cancelEditingExpense);
  const closePeriodFilter = () => setShowFilterDropdown(false);
  const { dialogRef: periodDialogRef, captureTrigger: capturePeriodTrigger } = useDialogFocus<HTMLDivElement>(showFilterDropdown, closePeriodFilter);
  const closeMobileFilters = () => setShowMobileFilters(false);
  const { dialogRef: mobileFiltersDialogRef, captureTrigger: captureMobileFiltersTrigger } = useDialogFocus<HTMLDivElement>(showMobileFilters, closeMobileFilters);

  useEffect(() => {
    const expenseId = searchParams.get('expense');
    if (!expenseId) {
      deepLinkRequestRef.current = null;
      return;
    }
    if (!user || categories.length === 0 || deepLinkRequestRef.current === expenseId) return;
    deepLinkRequestRef.current = expenseId;
    let active = true;
    void fetchExpenseById(user.id, expenseId).then(expense => {
      if (!active) return;
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('expense');
      setSearchParams(nextParams, { replace: true });
      if (!expense) {
        notify(t('globalTools.expenseNotFound'), 'error');
        return;
      }
      const expenseDate = parseISO(expense.date);
      setStartDate(format(startOfMonth(expenseDate), 'yyyy-MM-dd'));
      setEndDate(format(endOfMonth(expenseDate), 'yyyy-MM-dd'));
      setActiveFilter('custom');
      setActiveChart('table');
      startEditingExpense(expense);
    }).catch(error => {
      if (!active) return;
      logSupabaseError(error, OperationType.GET, `users/${user.id}/expenses/${expenseId}`);
      notify(t('globalTools.expenseNotFound'), 'error');
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('expense');
      setSearchParams(nextParams, { replace: true });
    });
    return () => { active = false; };
  }, [categories.length, notify, searchParams, setSearchParams, t, user]);

  const handleEditAmountChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setEditAmountStr(event.target.value);
  };

  const handleUpdateExpense = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !editingExpense || !editCategory || !editDate) return;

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
    upsertLocalExpense(optimisticExpense);

    try {
      const updated = await updateExpense(user.id, editingExpense.id, {
        amount: optimisticExpense.amount,
        categoryId: optimisticExpense.categoryId,
        date: optimisticExpense.date,
        timestamp: optimisticExpense.timestamp,
        note: optimisticExpense.note,
      });
      upsertLocalExpense(updated);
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
      setEditingExpense(null);
      setEditAmountStr('');
      setEditDate('');
      setEditCategory('');
      setEditNote('');
    } catch (error) {
      upsertLocalExpense(previousExpense);
      logSupabaseError(error, OperationType.UPDATE, `users/${user.id}/expenses/${editingExpense.id}`);
      notify(t('common.error'), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteExpense = async (expense: any) => {
    if (!user || deletingExpenseId || !confirm(t('dashboard.deleteConfirm'))) return false;

    setDeletingExpenseId(expense.id);
    setExpenses((current) => current.filter(item => item.id !== expense.id));

    try {
      await deleteExpense(user.id, expense.id);
      registerUndo({
        label: t('undo.deletedExpense'),
        undo: async () => {
          await restoreExpense(user.id, expense.id);
        },
      });
      return true;
    } catch (error) {
      upsertLocalExpense(expense);
      logSupabaseError(error, OperationType.DELETE, `users/${user.id}/expenses/${expense.id}`);
      notify(t('common.error'), 'error');
      return false;
    } finally {
      setDeletingExpenseId(null);
    }
  };

  const reorderChart = (from: ChartType, to: ChartType) => {
    if (from === to) return;
    setChartOrder((current) => {
      const next = [...current];
      const fromIndex = next.indexOf(from);
      const toIndex = next.indexOf(to);
      if (fromIndex < 0 || toIndex < 0) return current;
      next.splice(fromIndex, 1);
      next.splice(toIndex, 0, from);
      return next;
    });
  };

  const handleChartKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, chartId: ChartType) => {
    if (!event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    const fromIndex = chartOrder.indexOf(chartId);
    const toIndex = fromIndex + (event.key === 'ArrowLeft' ? -1 : 1);
    if (fromIndex < 0 || toIndex < 0 || toIndex >= chartOrder.length) return;
    event.preventDefault();
    reorderChart(chartId, chartOrder[toIndex]);
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleChartPointerDown = (event: React.PointerEvent<HTMLButtonElement>, chartId: ChartType) => {
    if (event.pointerType !== 'touch') return;
    clearLongPressTimer();
    const target = event.currentTarget;
    const pointerId = event.pointerId;
    longPressTimerRef.current = window.setTimeout(() => {
      setDraggingChart(chartId);
      if (target.isConnected) {
        target.setPointerCapture(pointerId);
      }
    }, 250);
  };

  const handleChartPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingChart) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-chart-id]');
    const targetId = target?.getAttribute('data-chart-id') as ChartType | null;
    if (targetId && DEFAULT_CHART_ORDER.includes(targetId)) {
      reorderChart(draggingChart, targetId);
    }
  };

  const handleChartPointerEnd = () => {
    clearLongPressTimer();
    setDraggingChart(null);
  };

  const handleFilterChange = (filter: FilterType) => {
    setActiveFilter(filter);
    const now = new Date();
    if (filter === 'month') {
      setStartDate(format(startOfMonth(now), 'yyyy-MM-dd'));
      setEndDate(format(endOfMonth(now), 'yyyy-MM-dd'));
    } else if (filter === 'last_month') {
      const lastMonth = subMonths(now, 1);
      setStartDate(format(startOfMonth(lastMonth), 'yyyy-MM-dd'));
      setEndDate(format(endOfMonth(lastMonth), 'yyyy-MM-dd'));
    } else if (filter === 'year') {
      setStartDate(format(startOfYear(now), 'yyyy-MM-dd'));
      setEndDate(format(endOfYear(now), 'yyyy-MM-dd'));
    }
  };

  const getFilterLabel = () => {
    if (activeFilter === 'month') return t('reports.thisMonth');
    if (activeFilter === 'last_month') return t('reports.lastMonth');
    if (activeFilter === 'year') return t('reports.thisYear');
    return t('reports.customRange');
  };

  const formatCustomDateLabel = (value: string) => {
    const parsed = parseISO(value);
    return isValid(parsed) ? format(parsed, 'dd/MM', { locale: currentLocale }) : '--/--';
  };

  const renderFilterControls = () => (
    <>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          aria-label={t('common.search')}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder={t('reports.searchPlaceholder')}
          className="w-full pl-10 pr-3 py-3 rounded-2xl bg-white dark:bg-gray-900 border border-gray-100 dark:border-white/5 text-base sm:text-sm font-bold text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-primary"
        />
      </div>
      <select
        aria-label={t('reports.allCategories')}
        value={categoryFilter}
        onChange={(e) => setCategoryFilter(e.target.value)}
        className="w-full px-3 py-3 rounded-2xl bg-white dark:bg-gray-900 border border-gray-100 dark:border-white/5 text-base sm:text-sm font-bold text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-primary"
      >
        <option value="all">{t('reports.allCategories')}</option>
        {categories.map(cat => (
          <option key={cat.id} value={cat.id}>{cat.name}</option>
        ))}
      </select>
      <input
        aria-label={t('reports.minAmount')}
        value={minAmount}
        onChange={(e) => setMinAmount(e.target.value)}
        inputMode="numeric"
        placeholder={t('reports.minAmount')}
        className="w-full px-3 py-3 rounded-2xl bg-white dark:bg-gray-900 border border-gray-100 dark:border-white/5 text-base sm:text-sm font-bold text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-primary"
      />
      <input
        aria-label={t('reports.maxAmount')}
        value={maxAmount}
        onChange={(e) => setMaxAmount(e.target.value)}
        inputMode="numeric"
        placeholder={t('reports.maxAmount')}
        className="w-full px-3 py-3 rounded-2xl bg-white dark:bg-gray-900 border border-gray-100 dark:border-white/5 text-base sm:text-sm font-bold text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-primary"
      />
      <select
        aria-label={t('reports.sortNewest')}
        value={sortMode}
        onChange={(e) => setSortMode(e.target.value as SortMode)}
        className="w-full px-3 py-3 rounded-2xl bg-white dark:bg-gray-900 border border-gray-100 dark:border-white/5 text-base sm:text-sm font-bold text-gray-900 dark:text-gray-100 outline-none focus:ring-2 focus:ring-primary"
      >
        {sortOptions.map(option => (
          <option key={option.id} value={option.id}>{option.label}</option>
        ))}
      </select>
    </>
  );

  return (
    <div className="w-full space-y-6">
      <div className="relative flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-balance text-2xl font-semibold sm:text-3xl">{t('reports.title')}</h1>
          <p className="mt-1 text-pretty text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('reports.subtitle')}</p>
        </div>

        {/* Smart Date Filter */}
        <div className="relative">
          <button
            ref={filterTriggerRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={showFilterDropdown}
            aria-controls="reports-period-menu"
            onClick={(event) => {
              if (!showFilterDropdown) capturePeriodTrigger(event.currentTarget);
              setShowFilterDropdown(!showFilterDropdown);
            }}
            className="flex min-h-10 items-center space-x-2 rounded-xl border border-[#E6E2DC] bg-white px-4 py-2.5 text-sm font-medium text-[#4F4B45] hover:bg-[#F1EFEB] focus:outline-none focus:ring-2 focus:ring-primary dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-[#D4CEC5] dark:hover:bg-[#292723]"
          >
            <CalendarIcon className="w-4 h-4 text-gray-500 dark:text-gray-400" />
            <span>{getFilterLabel()}</span>
            {activeFilter === 'custom' && (
              <span className="text-xs text-gray-500 dark:text-gray-400 ml-1">
                ({formatCustomDateLabel(startDate)} - {formatCustomDateLabel(endDate)})
              </span>
            )}
            <ChevronDown className={cn("w-4 h-4 text-gray-500 transition-transform duration-200", showFilterDropdown && "rotate-180")} />
          </button>

          <AnimatePresence>
            {showFilterDropdown && (
              <>
                 <button
                   type="button"
                   tabIndex={-1}
                   aria-label={t('common.cancel')}
                   className="fixed inset-0 z-40 bg-black/5 md:bg-transparent"
                   onClick={closePeriodFilter}
                 />
                 <motion.div
                   ref={periodDialogRef}
                   id="reports-period-menu"
                   role="dialog"
                   aria-modal="true"
                   aria-label={t('reports.customRangeTitle')}
                   tabIndex={-1}
                   initial={{ opacity: 0, y: 10, scale: 0.95 }}
                   animate={{ opacity: 1, y: 0, scale: 1 }}
                   exit={{ opacity: 0, y: 10, scale: 0.95 }}
                   transition={{ duration: 0.2 }}
                   className="absolute right-0 mt-2 z-50 w-[calc(100vw-2rem)] max-w-[20rem] sm:max-w-sm sm:w-72 origin-top-right bg-white dark:bg-gray-800 rounded-2xl shadow-xl border border-gray-100 dark:border-gray-700 overflow-hidden"
                 >
                    <div className="p-2 space-y-1">
                      {['month', 'last_month', 'year'].map((filter) => (
                        <button
                          key={filter}
                          onClick={() => {
                            handleFilterChange(filter as FilterType);
                            setShowFilterDropdown(false);
                            filterTriggerRef.current?.focus();
                          }}
                          className={cn(
                            "w-full text-left px-4 py-2.5 rounded-xl text-sm transition-colors",
                            activeFilter === filter
                              ? "bg-primary/10 text-primary font-medium"
                              : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                          )}
                        >
                          {filter === 'month' ? t('reports.thisMonth') : filter === 'last_month' ? t('reports.lastMonth') : t('reports.thisYear')}
                        </button>
                      ))}

                      <div className="border-t border-gray-100 dark:border-gray-700 my-1 pt-1">
                        <button
                          onClick={() => setActiveFilter('custom')}
                          className={cn(
                            "w-full text-left px-4 py-2.5 rounded-xl text-sm transition-colors mb-2",
                            activeFilter === 'custom'
                              ? "bg-primary/10 text-primary font-medium"
                              : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                          )}
                        >
                          {t('reports.customRangeTitle')}
                        </button>

                        {activeFilter === 'custom' && (
                          <div className="px-3 pb-3 space-y-3">
                            <div>
                               <label htmlFor="reports-date-from" className="block text-xs text-gray-500 dark:text-gray-400 mb-1">{t('reports.fromDate')}</label>
                               <input
                                 id="reports-date-from"
                                 type="date"
                                 value={startDate}
                                 onChange={(e) => setStartDate(e.target.value)}
                                 aria-invalid={!dateRangeIsValid}
                                 aria-describedby={!dateRangeIsValid ? 'reports-date-range-error' : undefined}
                                 className="block w-full max-w-full appearance-none min-w-0 px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-lg text-base sm:text-sm focus:ring-blue-500 focus:border-blue-500"
                               />
                            </div>
                            <div>
                               <label htmlFor="reports-date-to" className="block text-xs text-gray-500 dark:text-gray-400 mb-1">{t('reports.toDate')}</label>
                               <input
                                 id="reports-date-to"
                                 type="date"
                                 value={endDate}
                                 onChange={(e) => setEndDate(e.target.value)}
                                 aria-invalid={!dateRangeIsValid}
                                 aria-describedby={!dateRangeIsValid ? 'reports-date-range-error' : undefined}
                                 className="block w-full max-w-full appearance-none min-w-0 px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-lg text-base sm:text-sm focus:ring-blue-500 focus:border-blue-500"
                               />
                            </div>
                            {!dateRangeIsValid && <p id="reports-date-range-error" role="alert" className="text-xs font-bold text-rose-700 dark:text-rose-400">{t('reports.invalidDateRange')}</p>}
                          </div>
                        )}
                      </div>
                    </div>
                 </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="md:hidden">
        <button
          type="button"
          onClick={(event) => {
            captureMobileFiltersTrigger(event.currentTarget);
            setShowMobileFilters(true);
          }}
          className="flex w-full items-center justify-between rounded-2xl border border-gray-200 bg-white/90 px-4 py-3 text-sm font-black text-gray-900 shadow-sm dark:border-gray-700 dark:bg-gray-900/80 dark:text-white"
        >
          <span className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-primary" />
            {t('reports.filters')}
          </span>
          <span className="text-[10px] font-black uppercase tracking-wider text-gray-500 dark:text-gray-300">
            {reportPageTotalCount + pendingExpenseCount}
          </span>
        </button>
      </div>

      <div className="hidden rounded-2xl border border-[#E6E2DC] bg-white p-4 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] md:grid md:grid-cols-5 md:gap-3">
        {renderFilterControls()}
      </div>

      <AnimatePresence>
        {showMobileFilters && (
          <motion.div
            className="fixed inset-0 z-[60] flex items-end bg-black/40 p-0 md:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <button
              type="button"
              aria-label={t('common.cancel')}
              className="absolute inset-0"
              onClick={closeMobileFilters}
            />
            <motion.div
              ref={mobileFiltersDialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="reports-mobile-filters-title"
              tabIndex={-1}
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              className="relative max-h-full w-full overflow-y-auto rounded-t-3xl border border-gray-200 bg-gray-50 p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl dark:border-gray-700 dark:bg-gray-950"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 id="reports-mobile-filters-title" className="text-lg font-black text-gray-900 dark:text-white">{t('reports.filters')}</h2>
                <button
                  type="button"
                  aria-label={t('common.cancel')}
                  onClick={closeMobileFilters}
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-gray-500 dark:bg-gray-900 dark:text-gray-300"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3">
                {renderFilterControls()}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {!dateRangeIsValid ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/20 dark:text-rose-300">
          {t('reports.invalidDateRange')}
        </div>
      ) : expensesLoading ? (
        <div role="status" className="rounded-2xl border border-[#E6E2DC] bg-white px-4 py-8 text-center text-sm font-bold text-[#6F6B64] dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-[#B8B2A9]">
          {t('common.loading')}
        </div>
      ) : (
        <>
      {expenseLoadError && (
        <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300">
          {t('common.loadError')}
        </div>
      )}
      {pendingExpenseCount > 0 && (
        <p role="status" className="text-sm font-bold text-amber-700 dark:text-amber-300">
          {t('reports.pendingIncluded', { count: pendingExpenseCount })}
        </p>
      )}

      {/* Summary Cards */}
      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-2 gap-0 rounded-2xl border border-[#E6E2DC] bg-white p-2 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:grid-cols-3"
      >
         <motion.div variants={itemVariants} className="group relative flex min-w-0 flex-col justify-center overflow-hidden border-r border-[#EEEAE5] p-4 dark:border-[#34312D] sm:p-5">
           <div className="absolute top-0 right-0 p-3 opacity-5 group-hover:scale-110 transition-transform">
             {getIcon('TrendingUp', 48)}
           </div>
           <h2 className="text-[11px] font-bold text-gray-500 dark:text-gray-200 mb-2 uppercase tracking-normal leading-tight">{t('reports.totalExpense')}</h2>
           <div className={cn("whitespace-nowrap tabular-nums font-black leading-none text-gray-900 dark:text-white", getSingleLineCurrencyTextClass(totalExpenseLabel))}>{totalExpenseLabel}</div>
         </motion.div>

         <motion.div variants={itemVariants} className="group relative flex min-w-0 flex-col justify-center overflow-hidden p-4 sm:border-r sm:border-[#EEEAE5] sm:p-5 dark:sm:border-[#34312D]">
           <div className="absolute top-0 right-0 p-3 opacity-5 group-hover:scale-110 transition-transform">
             {getIcon('CreditCard', 48)}
           </div>
           <h2 className="text-[11px] font-bold text-gray-500 dark:text-gray-200 mb-2 uppercase tracking-normal leading-tight">{t('reports.largestTransaction')}</h2>
           {reportPageTotalCount + pendingExpenseCount > 0 ? (
             <div className={cn("whitespace-nowrap tabular-nums font-black leading-none text-gray-900 dark:text-white", getSingleLineCurrencyTextClass(largestTransactionLabel))}>
               {largestTransactionLabel}
             </div>
           ) : (
             <div className="text-gray-400 dark:text-gray-300 italic text-xs">{t('reports.noData')}</div>
           )}
         </motion.div>

         <motion.div variants={itemVariants} className="group relative col-span-2 flex min-w-0 flex-col justify-center overflow-hidden border-t border-[#EEEAE5] p-4 dark:border-[#34312D] sm:col-span-1 sm:border-t-0 sm:p-5">
           <div className="absolute top-0 right-0 p-3 opacity-5 group-hover:scale-110 transition-transform">
             {getIcon('LayoutGrid', 48)}
           </div>
           <h2 className="text-[11px] font-bold text-gray-500 dark:text-gray-200 mb-2 uppercase tracking-normal leading-tight">{t('reports.mostExpensive')}</h2>
           {mostExpensiveCategory ? (
             <div className="flex min-w-0 items-center gap-2.5">
               <div className="w-8 h-8 rounded-xl flex shrink-0 items-center justify-center bg-white dark:bg-gray-900 shadow-sm" style={{ color: mostExpensiveCategory.color }}>
                 {getIcon(mostExpensiveCategory.icon, 17)}
               </div>
               <div className={cn("min-w-0 whitespace-nowrap font-black leading-none text-gray-900 dark:text-white", getSingleLineNameTextClass(mostExpensiveCategory.name))}>
                 {mostExpensiveCategory.name}
               </div>
             </div>
           ) : (
             <div className="text-gray-400 dark:text-gray-300 italic text-xs">{t('reports.noData')}</div>
           )}
         </motion.div>
      </motion.div>

      {/* Chart Section */}
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        className="overflow-hidden rounded-2xl border border-[#E6E2DC] bg-white shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19]"
      >
        <div
          onPointerMove={handleChartPointerMove}
          onPointerUp={handleChartPointerEnd}
          onPointerCancel={handleChartPointerEnd}
          className="border-b border-gray-200 dark:border-gray-700 px-4 py-3 flex space-x-2 overflow-x-auto hide-scrollbar bg-white/30 dark:bg-black/10 touch-pan-x"
        >
          <p id="reports-chart-reorder-instructions" className="sr-only">{t('reports.chartReorderHint')}</p>
          {chartOrder.map((chartId) => {
            const tab = chartTabs[chartId];
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                data-chart-id={tab.id}
                draggable
                aria-pressed={activeChart === tab.id}
                aria-describedby="reports-chart-reorder-instructions"
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                title={t('reports.chartReorderHint')}
                onDragStart={(event) => {
                  event.dataTransfer.setData('text/plain', tab.id);
                  setDraggingChart(tab.id);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (draggingChart) reorderChart(draggingChart, tab.id);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const source = event.dataTransfer.getData('text/plain') as ChartType;
                  if (source) reorderChart(source, tab.id);
                  setDraggingChart(null);
                }}
                onDragEnd={() => setDraggingChart(null)}
                onPointerDown={(event) => handleChartPointerDown(event, tab.id)}
                onPointerLeave={clearLongPressTimer}
                onKeyDown={(event) => handleChartKeyDown(event, tab.id)}
                onClick={() => setActiveChart(tab.id as ChartType)}
                className={cn(
                  "flex items-center space-x-2 px-4 py-2.5 rounded-2xl text-sm font-bold transition-all whitespace-nowrap select-none",
                  activeChart === tab.id
                    ? "bg-primary text-primary-foreground"
                    : "text-gray-600 dark:text-gray-400 hover:bg-white dark:hover:bg-gray-800",
                  draggingChart === tab.id && "opacity-60 ring-2 ring-primary/30"
                )}
              >
                <GripVertical className="hidden w-3.5 h-3.5 opacity-60 sm:block" />
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-5 sm:p-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeChart}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.16 }}
              className="w-full flex-col flex min-h-[320px] sm:min-h-[400px]"
            >
              {privacyMode && activeChart !== 'table' && (
                <div className="flex min-h-[280px] w-full items-center justify-center rounded-3xl border-2 border-dashed border-gray-200 p-8 text-center text-sm font-bold text-gray-500 dark:border-gray-700 dark:text-gray-300">
                  {t('privacy.chartsHidden')}
                </div>
              )}

              {!privacyMode && activeChart === 'area' && (
                 <>
                   <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-6">
                     <h2 className="text-lg font-bold text-gray-900 dark:text-white">{t('reports.trendTitle')}</h2>
                     <div className="flex items-center flex-wrap gap-4 text-xs font-semibold text-gray-500 dark:text-gray-300">
                        <div className="flex items-center space-x-2">
                           <div className="w-3 h-3 rounded-full bg-blue-500"></div>
                           <span>{t('reports.expense')}</span>
                        </div>
                        <div className="flex items-center space-x-2">
                           <div className="w-5 h-0.5 bg-amber-500"></div>
                           <span>{t('reports.average')}</span>
                        </div>
                     </div>
                   </div>
                   {timeData.length > 0 ? (
                     <div className="w-full h-[290px] sm:h-[350px]">
                       <ResponsiveContainer width="100%" height="100%">
                         <AreaChart data={trendData} margin={{ top: 16, right: 12, left: 0, bottom: 8 }}>
                           <defs>
                             <linearGradient id="colorAmount" x1="0" y1="0" x2="0" y2="1">
                               <stop offset="5%" stopColor="var(--accent-color)" stopOpacity={0.5}/>
                               <stop offset="95%" stopColor="var(--accent-color)" stopOpacity={0}/>
                             </linearGradient>
                           </defs>
                           <CartesianGrid strokeDasharray="4 4" vertical={false} stroke="#94A3B8" opacity={0.45} />
                           <XAxis
                             dataKey="label"
                             axisLine={{ stroke: '#CBD5E1' }}
                             tickLine={false}
                             tick={{ fontSize: 12, fill: tickColor, fontWeight: 800 }}
                             dy={10}
                           />
                           <YAxis
                             axisLine={{ stroke: '#CBD5E1' }}
                             tickLine={false}
                             tick={{ fontSize: 12, fill: tickColor, fontWeight: 800 }}
                             tickFormatter={(value) => formatReportNumber(Number(value))}
                           />
                           <ReferenceLine
                             y={averageExpense}
                             stroke="#f59e0b"
                             strokeDasharray="6 4"
                             strokeWidth={2}
                             ifOverflow="extendDomain"
                           />
                           <Tooltip
                             cursor={{ stroke: '#64748b', strokeWidth: 1.5, strokeDasharray: '4 4' }}
                             contentStyle={chartTooltipStyle}
                             formatter={(value: number) => [formatPrivateCurrency(value), t('reports.expense')]}
                             labelStyle={{ fontWeight: 800, marginBottom: '6px', color: tickColor }}
                           />
                           <Area
                             type="monotone"
                             dataKey="amount"
                             stroke="var(--accent-color)"
                             strokeWidth={5}
                             dot={{ fill: 'var(--accent-color)', strokeWidth: 3, stroke: '#ffffff', r: 6 }}
                             activeDot={{ r: 9, strokeWidth: 2, stroke: '#ffffff' }}
                             fillOpacity={1}
                             fill="url(#colorAmount)"
                           />
                         </AreaChart>
                       </ResponsiveContainer>
                     </div>
                   ) : (
                     <div className="flex-1 w-full flex items-center justify-center pb-8 border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl mt-4">
                       <p className="text-gray-400 dark:text-gray-400 font-medium italic">{t('reports.noReports')}</p>
                     </div>
                   )}
                 </>
              )}

              {!privacyMode && activeChart === 'pie' && (
                 <>
                   <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-8 w-full text-left">{t('reports.distributionTitle')}</h2>
                   {categoryTotals.length > 0 ? (
                     <div className="w-full min-h-[360px] sm:h-[370px] mt-2 flex flex-col sm:block relative">
                       <div className="w-full h-[280px] sm:h-full">
                       <ResponsiveContainer width="100%" height="100%">
                         <PieChart>
                           <Pie
                             data={categoryTotals}
                             cx="50%"
                             cy="50%"
                             innerRadius="60%"
                             outerRadius="82%"
                             paddingAngle={8}
                             dataKey="amount"
                             stroke="none"
                           >
                             {categoryTotals.map((entry, index) => (
                               <Cell key={`cell-${index}`} fill={entry.color} />
                             ))}
                           </Pie>
                           <Tooltip
                             formatter={(value: number) => formatPrivateCurrency(value)}
                             contentStyle={chartTooltipStyle}
                           />
                         </PieChart>
                       </ResponsiveContainer>
                       </div>
                       <div className="hidden sm:flex absolute inset-0 flex-col items-center justify-center pointer-events-none px-12 text-center">
                         <span className="text-xs text-gray-400 dark:text-gray-300 font-bold uppercase tracking-wider">{t('reports.total')}</span>
                         <span className={cn("font-black text-gray-900 dark:text-white leading-tight break-words max-w-[14rem]", centerTotalSize)}>{formatPrivateCurrency(totalExpense)}</span>
                       </div>
                       <div className="sm:hidden mt-4 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white/70 dark:bg-gray-900/60 px-4 py-4 text-center">
                         <span className="block text-xs text-gray-500 dark:text-gray-300 font-black uppercase tracking-wider">{t('reports.total')}</span>
                         <span className="block text-3xl font-black text-gray-900 dark:text-white leading-tight break-words">{formatPrivateCurrency(totalExpense)}</span>
                       </div>
                     </div>
                   ) : (
                     <div className="flex-1 w-full flex items-center justify-center pb-8 border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl mt-4">
                       <p className="text-gray-400 dark:text-gray-400 font-medium italic">{t('reports.noReports')}</p>
                     </div>
                   )}
                 </>
              )}

              {!privacyMode && activeChart === 'bar' && (
                 <>
                   <div className="mb-8">
                     <h2 className="text-lg font-bold text-gray-900 dark:text-white">{t('reports.barChartTitle')}</h2>
                   </div>
                   {timeData.length > 0 ? (
                     <div className="w-full h-[290px] sm:h-[350px]">
                       <ResponsiveContainer width="100%" height="100%">
                         <BarChart data={timeData} margin={{ top: 20, right: 24, left: 0, bottom: 20 }}>
                           <CartesianGrid strokeDasharray="4 4" vertical={false} stroke="#94A3B8" opacity={0.45} />
                           <XAxis
                             dataKey="label"
                             axisLine={{ stroke: '#CBD5E1' }}
                             tickLine={false}
                             tick={{ fontSize: 12, fill: tickColor, fontWeight: 800 }}
                             dy={10}
                           />
                           <YAxis
                             axisLine={{ stroke: '#CBD5E1' }}
                             tickLine={false}
                             tick={{ fontSize: 12, fill: tickColor, fontWeight: 800 }}
                             tickFormatter={(value) => formatReportNumber(Number(value))}
                           />
                           <ReferenceLine
                             y={averageExpense}
                             stroke="#f59e0b"
                             strokeDasharray="6 4"
                             strokeWidth={2}
                             ifOverflow="extendDomain"
                           />
                           <Tooltip
                             cursor={{ stroke: '#64748b', strokeWidth: 1.5, strokeDasharray: '4 4' }}
                             contentStyle={chartTooltipStyle}
                             formatter={(value: number) => [formatPrivateCurrency(value), t('reports.expense')]}
                           />
                           <Bar
                             dataKey="amount"
                             fill="var(--accent-color)"
                             radius={[10, 10, 4, 4]}
                             maxBarSize={72}
                           />
                         </BarChart>
                       </ResponsiveContainer>
                     </div>
                   ) : (
                     <div className="flex-1 w-full flex items-center justify-center pb-8 border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl mt-4">
                       <p className="text-gray-400 dark:text-gray-400 font-medium italic">{t('reports.noReports')}</p>
                     </div>
                   )}
                 </>
              )}

              {activeChart === 'table' && (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-6">
                    <div>
                      <h2 className="text-lg font-bold text-gray-900 dark:text-white">{t('reports.tableTitle')}</h2>
                      <p className="text-xs font-bold text-gray-500 dark:text-gray-300 mt-1">
                        {t('reports.tableSummary', { count: reportPageTotalCount + pendingExpenseCount, total: privacyMode ? '••••••' : formatPrivateCurrency(totalExpense) })}
                      </p>
                    </div>
                    <div className="text-xs font-black uppercase tracking-widest text-gray-500 dark:text-gray-300">
                      {sortOptions.find(option => option.id === sortMode)?.label}
                    </div>
                  </div>

                  {reportPageTotalCount + pendingExpenseCount > 0 ? (
                    <>
                    {!isDesktop ? (
                    <div className="space-y-2">
                      {pageExpenses.map(expense => {
                        const category = getCategoryForExpense(expense);
                        const percent = totalExpense > 0 ? (expense.amount / totalExpense) * 100 : 0;
                        const amountLabel = formatPrivateCurrency(expense.amount);
                        const noteLabel = expense.note || t('reports.noNote');
                        return (
                          <div
                            key={expense.id}
                            className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1 rounded-xl border border-gray-200 bg-white/80 p-3 dark:border-gray-700 dark:bg-gray-950/50"
                          >
                            <span
                              className="row-span-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gray-50 dark:bg-gray-900"
                              style={{ color: category?.color }}
                            >
                              {category ? getIcon(category.icon, 16) : getIcon('HelpCircle', 16)}
                            </span>

                            <div className="min-w-0 self-center">
                              <p
                                className="truncate text-sm font-black leading-tight text-gray-900 dark:text-white"
                                title={category?.name || t('dashboard.unknownCategory')}
                              >
                                {category?.name || t('dashboard.unknownCategory')}
                              </p>
                              {expense.pending && <span className="mt-1 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-700 dark:bg-amber-950/30 dark:text-amber-300">{t('globalTools.pending')}</span>}
                              <p className="mt-0.5 text-[11px] font-bold leading-tight text-gray-500 dark:text-gray-300">
                                {format(parseISO(expense.date), 'dd/MM/yyyy', { locale: currentLocale })}
                              </p>
                            </div>

                            <div className="min-w-0 self-center text-right">
                              <p className={cn(
                                "whitespace-nowrap tabular-nums font-black leading-tight text-rose-700 dark:text-rose-400",
                                getCompactTransactionAmountTextClass(amountLabel)
                              )}>
                                -{amountLabel}
                              </p>
                              <p className="mt-0.5 text-[10px] font-black leading-tight text-gray-500 dark:text-gray-300">
                                {privacyMode ? '•••' : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(percent)}%`}
                              </p>
                            </div>

                            <p
                              className="col-start-2 row-start-2 min-w-0 self-center truncate text-xs font-bold leading-tight text-gray-600 dark:text-gray-300"
                              title={noteLabel}
                            >
                              {noteLabel}
                            </p>

                            <div className="col-start-3 row-start-2 flex shrink-0 items-center justify-end gap-0.5">
                              {expense.pending ? (
                                <button type="button" onClick={() => navigate(`/?draft=${encodeURIComponent(expense.id)}#offline-drafts`)} aria-label={t('reports.openPendingDraft')} title={t('reports.openPendingDraft')} className="flex h-10 w-10 items-center justify-center rounded-lg text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/30">
                                  <ArrowRight className="h-4 w-4" />
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={(event) => startEditingExpense(expense, event.currentTarget)}
                                    disabled={Boolean(deletingExpenseId)}
                                    aria-label={t('common.edit')}
                                    title={t('common.edit')}
                                    className="flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-primary/10 hover:text-primary disabled:opacity-40 dark:text-gray-300"
                                  >
                                    {getIcon('Pencil', 16)}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteExpense(expense)}
                                    disabled={Boolean(deletingExpenseId)}
                                    aria-label={t('common.delete')}
                                    title={t('common.delete')}
                                    className="flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-rose-950/30 dark:hover:text-rose-400"
                                  >
                                    {getIcon('Trash2', 16)}
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    ) : (
                    <div className="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
                      <table className="w-full min-w-[860px] table-fixed border-collapse bg-white/70 dark:bg-gray-950/40">
                        <caption className="sr-only">{t('reports.tableTitle')}</caption>
                        <thead>
                          <tr className="border-b border-gray-200 bg-gray-50/90 text-left text-[10px] font-black uppercase tracking-widest text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
                            <th className="w-[120px] px-4 py-3">{t('reports.tableDate')}</th>
                            <th className="w-[190px] px-4 py-3">{t('reports.tableCategory')}</th>
                            <th className="px-4 py-3">{t('reports.tableNote')}</th>
                            <th className="w-[160px] px-4 py-3 text-right">{t('reports.tableAmount')}</th>
                            <th className="w-[110px] px-4 py-3 text-right">{t('reports.tableShare')}</th>
                            <th className="w-[96px] px-3 py-3"><span className="sr-only">{t('common.edit')}</span></th>
                          </tr>
                        </thead>
                        <tbody>
                          {pageExpenses.map(expense => {
                            const category = getCategoryForExpense(expense);
                            const percent = totalExpense > 0 ? (expense.amount / totalExpense) * 100 : 0;
                            return (
                              <tr key={expense.id} className="group border-b border-gray-100 text-sm last:border-b-0 dark:border-gray-800">
                                <td className="px-4 py-3 align-middle font-black text-gray-900 dark:text-white">
                                  {format(parseISO(expense.date), 'dd/MM/yyyy', { locale: currentLocale })}
                                </td>
                                <td className="px-4 py-3 align-middle">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-50 dark:bg-gray-900" style={{ color: category?.color }}>
                                      {category ? getIcon(category.icon, 17) : getIcon('HelpCircle', 17)}
                                    </span>
                                    <span className="min-w-0">
                                      <span className="block truncate font-black text-gray-900 dark:text-white">{category?.name || t('dashboard.unknownCategory')}</span>
                                      {expense.pending && <span className="mt-1 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-700 dark:bg-amber-950/30 dark:text-amber-300">{t('globalTools.pending')}</span>}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-4 py-3 align-middle">
                                  <p className="line-clamp-2 break-words font-bold text-gray-600 dark:text-gray-300">
                                    {expense.note || t('reports.noNote')}
                                  </p>
                                </td>
                                <td className="px-4 py-3 align-middle text-right font-black text-rose-700 dark:text-rose-400">
                                  -{formatPrivateCurrency(expense.amount)}
                                </td>
                                <td className="px-4 py-3 align-middle text-right font-black text-gray-700 dark:text-gray-200">
                                  {privacyMode ? '•••' : `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(percent)}%`}
                                </td>
                                <td className="px-3 py-3 align-middle">
                                  <div className="flex items-center justify-end gap-1">
                                    {expense.pending ? (
                                      <button type="button" onClick={() => navigate(`/?draft=${encodeURIComponent(expense.id)}#offline-drafts`)} aria-label={t('reports.openPendingDraft')} title={t('reports.openPendingDraft')} className="flex h-9 w-9 items-center justify-center rounded-xl text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/30">
                                        <ArrowRight className="h-4 w-4" />
                                      </button>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={(event) => startEditingExpense(expense, event.currentTarget)}
                                          disabled={Boolean(deletingExpenseId)}
                                          aria-label={t('common.edit')}
                                          title={t('common.edit')}
                                          className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 transition-all hover:bg-primary/10 hover:text-primary disabled:opacity-40 dark:text-gray-300"
                                        >
                                          {getIcon('Pencil', 16)}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteExpense(expense)}
                                          disabled={Boolean(deletingExpenseId)}
                                          aria-label={t('common.delete')}
                                          title={t('common.delete')}
                                          className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 transition-all hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-rose-950/30 dark:hover:text-rose-400"
                                        >
                                          {getIcon('Trash2', 16)}
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-gray-200 bg-gray-50/90 text-sm font-black text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-white">
                            <td className="px-4 py-3" colSpan={3}>{t('reports.total')}</td>
                            <td className="px-4 py-3 text-right text-rose-700 dark:text-rose-400">-{formatPrivateCurrency(totalExpense)}</td>
                            <td className="px-4 py-3 text-right">{privacyMode ? '•••' : '100%'}</td>
                            <td className="px-3 py-3"></td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    )}
                    {pageCount > 1 && (
                      <nav aria-label={t('reports.paginationLabel')} className="mt-4 flex items-center justify-between gap-3">
                        <button type="button" disabled={activePage === 1} onClick={() => setCurrentPage(page => Math.max(1, page - 1))} className="min-h-10 rounded-xl border border-gray-200 px-3 text-sm font-bold disabled:opacity-40 dark:border-gray-700">
                          {t('reports.previousPage')}
                        </button>
                        <span className="text-sm font-bold text-gray-500 dark:text-gray-300">{t('reports.pageStatus', { current: activePage, total: pageCount })}</span>
                        <button type="button" disabled={activePage === pageCount} onClick={() => setCurrentPage(page => Math.min(pageCount, page + 1))} className="min-h-10 rounded-xl border border-gray-200 px-3 text-sm font-bold disabled:opacity-40 dark:border-gray-700">
                          {t('reports.nextPage')}
                        </button>
                      </nav>
                    )}
                    </>
                  ) : (
                    <div className="flex-1 w-full flex items-center justify-center pb-8 border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl mt-4">
                      <p className="text-gray-400 dark:text-gray-400 font-medium italic">{t('reports.noReports')}</p>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>

      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        className="glass-card p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-700"
      >
         <h2 className="text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-6 uppercase tracking-widest">{t('reports.detailedAnalysis')}</h2>
         <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {categoryTotals.map(cat => (
              <motion.div
                key={cat.id}
                variants={itemVariants}
                whileHover={{ x: 2 }}
                className="flex items-center justify-between p-3.5 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/50 hover:bg-white dark:hover:bg-gray-800/80 transition-all cursor-default"
              >
                <div className="flex items-center space-x-3.5">
                   <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white dark:bg-gray-950 shadow-sm" style={{ color: cat.color }}>
                      {getIcon(cat.icon, 18)}
                   </div>
                   <div>
                     <p className="font-bold text-gray-900 dark:text-white text-sm leading-tight">{cat.name}</p>
                     <div className="flex items-center mt-1.5">
                        <div className="w-16 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden mr-2">
                           <motion.div
                             initial={{ scaleX: 0 }}
                             animate={{ scaleX: 1 }}
                             transition={{ duration: 0.16 }}
                             className="h-full rounded-full"
                             style={{ backgroundColor: cat.color, transformOrigin: 'left', width: `${(cat.amount / totalExpense) * 100}%` }}
                           />
                        </div>
                        <p className="text-[9px] text-gray-400 dark:text-gray-300 font-bold uppercase">{privacyMode ? '•••' : `${((cat.amount / totalExpense) * 100).toFixed(1)}%`}</p>
                     </div>
                   </div>
                </div>
                <div className="font-black text-gray-900 dark:text-white text-sm">
                  {formatPrivateCurrency(cat.amount)}
                </div>
              </motion.div>
            ))}
           {categoryTotals.length === 0 && (
              <motion.div variants={itemVariants} className="text-gray-400 dark:text-gray-400 italic text-sm col-span-1 lg:col-span-2 py-12 text-center border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl">
                {t('reports.noReports')}
              </motion.div>
           )}
         </div>
      </motion.div>

        </>
      )}

      <AnimatePresence>
        {editingExpense && (
          <motion.div
            className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-edit-expense-title"
          >
            <button
              type="button"
              aria-label={t('common.cancel')}
              className="absolute inset-0"
              onClick={cancelEditingExpense}
            />
            <motion.form
              ref={editDialogRef}
              onSubmit={handleUpdateExpense}
              initial={{ opacity: 0, y: 20, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 20, scale: 0.98 }}
              className="relative w-full max-w-lg max-h-[92vh] space-y-4 overflow-y-auto rounded-t-3xl border border-gray-200 bg-white p-5 shadow-2xl dark:border-gray-700 dark:bg-gray-900 sm:rounded-3xl sm:p-6"
            >
              <div className="flex items-center justify-between gap-4">
                <h2 id="report-edit-expense-title" className="text-xl font-black text-gray-900 dark:text-white">
                  {t('dashboard.editTransaction')}
                </h2>
                <button
                  type="button"
                  onClick={cancelEditingExpense}
                  disabled={savingEdit || Boolean(deletingExpenseId)}
                  aria-label={t('common.cancel')}
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-500 transition-colors hover:bg-gray-100 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-800"
                >
                  {getIcon('X', 18)}
                </button>
              </div>

              <div>
                <label htmlFor="report-edit-amount" className="mb-2 block text-[10px] font-bold uppercase tracking-widest text-gray-500 dark:text-gray-300">
                  {t('dashboard.amountLabel')}
                </label>
                <input
                  id="report-edit-amount"
                  type="text"
                  inputMode="numeric"
                  required
                  autoFocus
                  value={editAmountStr}
                  onChange={handleEditAmountChange}
                  className="block w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-base sm:text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="report-edit-date" className="mb-2 block text-[10px] font-bold uppercase tracking-widest text-gray-500 dark:text-gray-300">
                    {t('dashboard.dateLabel')}
                  </label>
                  <input
                    id="report-edit-date"
                    type="date"
                    required
                    value={editDate}
                    onChange={(event) => setEditDate(event.target.value)}
                    className="block w-full min-w-0 max-w-full appearance-none rounded-xl border border-gray-200 bg-white px-4 py-3 text-base sm:text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
                  />
                </div>
                <div>
                  <label htmlFor="report-edit-category" className="mb-2 block text-[10px] font-bold uppercase tracking-widest text-gray-500 dark:text-gray-300">
                    {t('dashboard.categoryLabel')}
                  </label>
                  <select
                    id="report-edit-category"
                    required
                    value={editCategory}
                    onChange={(event) => setEditCategory(event.target.value)}
                    className="block w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-base sm:text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
                  >
                    {editCategoryOptions.map(category => (
                      <option key={category.id} value={category.id}>{category.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="report-edit-note" className="mb-2 block text-[10px] font-bold uppercase tracking-widest text-gray-500 dark:text-gray-300">
                  {t('dashboard.noteLabel')}
                </label>
                <input
                  id="report-edit-note"
                  type="text"
                  value={editNote}
                  onChange={(event) => setEditNote(event.target.value)}
                  maxLength={100}
                  className="block w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-base sm:text-sm text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
                />
              </div>

              <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  disabled={savingEdit || Boolean(deletingExpenseId)}
                  onClick={() => {
                    void handleDeleteExpense(editingExpense).then((deleted) => {
                      if (!deleted) return;
                      setEditingExpense(null);
                      setEditAmountStr('');
                      setEditDate('');
                      setEditCategory('');
                      setEditNote('');
                    });
                  }}
                  className="rounded-xl border border-rose-500 px-5 py-3 text-sm font-black text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-40 dark:text-rose-400 dark:hover:bg-rose-950/20"
                >
                  {t('dashboard.deleteAction')}
                </button>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={cancelEditingExpense}
                    disabled={savingEdit || Boolean(deletingExpenseId)}
                    className="rounded-xl px-5 py-3 text-sm font-black text-gray-500 transition-colors hover:bg-gray-100 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-800"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit || Boolean(deletingExpenseId) || parseAmount(editAmountStr) <= 0 || !editDate || !editCategory}
                    className="rounded-xl bg-primary px-6 py-3 text-sm font-black text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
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
