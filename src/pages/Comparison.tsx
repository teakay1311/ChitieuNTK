import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { fetchExpenseComparisonSummary, isCategorySelectable, logSupabaseError, OperationType, subscribeToCategories, subscribeToExpenseChanges } from '../lib/supabase';
import { cn, getSingleLineCurrencyTextClass, parseAmount } from '../lib/utils';
import { getIcon } from '../lib/icons';
import { endOfMonth, endOfYear, format, isValid, parseISO, startOfMonth, startOfYear, subMonths } from 'date-fns';
import { enUS, vi } from 'date-fns/locale';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AnimatePresence, motion } from 'motion/react';
import { Calendar as CalendarIcon, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { usePrivacy } from '../contexts/PrivacyContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  getComparisonRange,
  isValidDateRange,
  type ComparisonMode,
} from '../lib/analytics';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useOfflineSync } from '../contexts/OfflineSyncContext';
import { readTabState, writeTabState } from '../lib/tabState';

type FilterType = 'month' | 'last_month' | 'year' | 'custom';

const getComparisonTabState = (userId: string | undefined) => {
  const defaults = {
    startDate: format(startOfMonth(new Date()), 'yyyy-MM-dd'),
    endDate: format(endOfMonth(new Date()), 'yyyy-MM-dd'),
    activeFilter: 'month' as FilterType,
    comparisonMode: 'previous_period' as ComparisonMode,
    searchTerm: '',
    categoryFilter: 'all',
    minAmount: '',
    maxAmount: '',
  };
  const saved = readTabState(userId, 'comparison', defaults);
  const filterTypes: FilterType[] = ['month', 'last_month', 'year', 'custom'];
  const comparisonModes: ComparisonMode[] = ['previous_period', 'previous_month', 'previous_year'];

  return {
    startDate: typeof saved.startDate === 'string' ? saved.startDate : defaults.startDate,
    endDate: typeof saved.endDate === 'string' ? saved.endDate : defaults.endDate,
    activeFilter: filterTypes.includes(saved.activeFilter as FilterType) ? saved.activeFilter : defaults.activeFilter,
    comparisonMode: comparisonModes.includes(saved.comparisonMode as ComparisonMode) ? saved.comparisonMode : defaults.comparisonMode,
    searchTerm: typeof saved.searchTerm === 'string' ? saved.searchTerm : '',
    categoryFilter: typeof saved.categoryFilter === 'string' ? saved.categoryFilter : 'all',
    minAmount: typeof saved.minAmount === 'string' ? saved.minAmount : '',
    maxAmount: typeof saved.maxAmount === 'string' ? saved.maxAmount : '',
  };
};

const filterExpenses = (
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

  return items.filter(expense => {
    const category = categories.find(item => item.id === expense.categoryId);
    const note = String(expense.note || '').toLowerCase();
    const categoryName = String(category?.name || '').toLowerCase();
    const matchesKeyword = !keyword || note.includes(keyword) || categoryName.includes(keyword);
    const matchesCategory = categoryFilter === 'all' || expense.categoryId === categoryFilter;
    const matchesMin = min <= 0 || expense.amount >= min;
    const matchesMax = max <= 0 || expense.amount <= max;
    return matchesKeyword && matchesCategory && matchesMin && matchesMax;
  });
};

export function Comparison() {
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const { privacyMode, formatPrivateCurrency } = usePrivacy();
  const { actualTheme } = useTheme();
  const { drafts } = useOfflineSync();
  const restoredTabState = useMemo(() => getComparisonTabState(user?.id), [user?.id]);
  const tickColor = actualTheme === 'dark' ? '#e5e7eb' : '#111827';
  const chartTooltipStyle = actualTheme === 'dark'
    ? { borderRadius: '12px', border: '1px solid #34312D', backgroundColor: '#1C1B19', boxShadow: '0 1px 3px rgb(0 0 0 / 0.2)', color: '#f9fafb' }
    : { borderRadius: '12px', border: '1px solid #E6E2DC', backgroundColor: '#FFFFFF', boxShadow: '0 1px 3px rgb(0 0 0 / 0.08)', color: '#1F1E1B' };
  const currentLocale = language === 'vi' ? vi : enUS;

  const [categories, setCategories] = useState<any[]>([]);
  const [currentSummary, setCurrentSummary] = useState<Awaited<ReturnType<typeof fetchExpenseComparisonSummary>>['current'] | null>(null);
  const [comparisonSummary, setComparisonSummary] = useState<Awaited<ReturnType<typeof fetchExpenseComparisonSummary>>['comparison'] | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [startDate, setStartDate] = useState(restoredTabState.startDate);
  const [endDate, setEndDate] = useState(restoredTabState.endDate);
  const [activeFilter, setActiveFilter] = useState<FilterType>(restoredTabState.activeFilter);
  const [comparisonMode, setComparisonMode] = useState<ComparisonMode>(restoredTabState.comparisonMode);
  const [showFilterDropdown, setShowFilterDropdown] = useState(false);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [searchTerm, setSearchTerm] = useState(restoredTabState.searchTerm);
  const [categoryFilter, setCategoryFilter] = useState(restoredTabState.categoryFilter);
  const [minAmount, setMinAmount] = useState(restoredTabState.minAmount);
  const [maxAmount, setMaxAmount] = useState(restoredTabState.maxAmount);
  const [loadedCurrentQueryKey, setLoadedCurrentQueryKey] = useState('');
  const [loadedComparisonQueryKey, setLoadedComparisonQueryKey] = useState('');
  const [currentLoadErrorKey, setCurrentLoadErrorKey] = useState<string | null>(null);
  const [comparisonLoadErrorKey, setComparisonLoadErrorKey] = useState<string | null>(null);
  const dateRangeIsValid = useMemo(() => isValidDateRange({ startDate, endDate }), [endDate, startDate]);
  const currentRange = useMemo(() => ({ startDate, endDate }), [startDate, endDate]);
  const comparisonRange = useMemo(
    () => getComparisonRange(currentRange, comparisonMode),
    [comparisonMode, currentRange]
  );
  const currentQueryKey = `${user?.id || 'signed-out'}:${startDate}:${endDate}:${searchTerm}:${categoryFilter}:${minAmount}:${maxAmount}:${refreshVersion}`;
  const comparisonQueryKey = comparisonRange
    ? `${user?.id || 'signed-out'}:${comparisonRange.startDate}:${comparisonRange.endDate}`
    : `${user?.id || 'signed-out'}:none`;
  const currentExpensesLoading = Boolean(user) && dateRangeIsValid && loadedCurrentQueryKey !== currentQueryKey;
  const comparisonExpensesLoading = Boolean(user) && dateRangeIsValid && Boolean(comparisonRange) && loadedComparisonQueryKey !== comparisonQueryKey;
  const expensesLoading = currentExpensesLoading || comparisonExpensesLoading;
  const expensesLoadError = currentLoadErrorKey === currentQueryKey || comparisonLoadErrorKey === comparisonQueryKey;
  const closePeriodFilter = () => setShowFilterDropdown(false);
  const { dialogRef: periodDialogRef, captureTrigger: capturePeriodTrigger } = useDialogFocus<HTMLDivElement>(showFilterDropdown, closePeriodFilter);
  const closeMobileFilters = () => setShowMobileFilters(false);
  const { dialogRef: mobileFiltersDialogRef, captureTrigger: captureMobileFiltersTrigger } = useDialogFocus<HTMLDivElement>(showMobileFilters, closeMobileFilters);

  useEffect(() => {
    writeTabState(user?.id, 'comparison', {
      startDate,
      endDate,
      activeFilter,
      comparisonMode,
      searchTerm,
      categoryFilter,
      minAmount,
      maxAmount,
    });
  }, [activeFilter, categoryFilter, comparisonMode, endDate, maxAmount, minAmount, searchTerm, startDate, user?.id]);

  useEffect(() => {
    if (categoryFilter !== 'all' && categories.length > 0 && !categories.some(category => isCategorySelectable(category) && category.id === categoryFilter)) {
      setCategoryFilter('all');
    }
  }, [categories, categoryFilter]);

  useEffect(() => {
    if (!user) return;
    const unsubscribe = subscribeToCategories(user.id, (items) => {
      setCategories(items);
    }, (error) => logSupabaseError(error, OperationType.GET, `users/${user.id}/categories`));
    return () => unsubscribe();
  }, [user]);

  const comparisonFilter = useMemo(() => ({
    startDate: comparisonRange?.startDate || startDate,
    endDate: comparisonRange?.endDate || endDate,
    search: searchTerm,
    categoryId: categoryFilter === 'all' ? undefined : categoryFilter,
    minAmount: parseAmount(minAmount) || undefined,
    maxAmount: parseAmount(maxAmount) || undefined,
  }), [categoryFilter, comparisonRange?.endDate, comparisonRange?.startDate, endDate, maxAmount, minAmount, searchTerm, startDate]);
  const currentFilter = useMemo(() => ({ ...comparisonFilter, startDate, endDate }), [comparisonFilter, endDate, startDate]);

  useEffect(() => {
    if (!user || !dateRangeIsValid || !comparisonRange) {
      setCurrentSummary(null);
      setComparisonSummary(null);
      setLoadedCurrentQueryKey(currentQueryKey);
      setLoadedComparisonQueryKey(comparisonQueryKey);
      setCurrentLoadErrorKey(null);
      setComparisonLoadErrorKey(null);
      return;
    }
    let active = true;
    setCurrentLoadErrorKey(null);
    setComparisonLoadErrorKey(null);
    void fetchExpenseComparisonSummary(currentFilter, comparisonFilter).then((result) => {
      if (!active) return;
      setCurrentSummary(result.current);
      setComparisonSummary(result.comparison);
      setLoadedCurrentQueryKey(currentQueryKey);
      setLoadedComparisonQueryKey(comparisonQueryKey);
    }).catch((error) => {
      if (!active) return;
      setCurrentSummary(null);
      setComparisonSummary(null);
      setLoadedCurrentQueryKey(currentQueryKey);
      setLoadedComparisonQueryKey(comparisonQueryKey);
      setCurrentLoadErrorKey(currentQueryKey);
      setComparisonLoadErrorKey(comparisonQueryKey);
      logSupabaseError(error, OperationType.GET, `users/${user.id}/expense-comparison`);
    });
    return () => { active = false; };
  }, [comparisonFilter, comparisonQueryKey, comparisonRange, currentFilter, currentQueryKey, dateRangeIsValid, user]);

  useEffect(() => {
    if (!user) return;
    let timer: number | undefined;
    const unsubscribe = subscribeToExpenseChanges(user.id, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setRefreshVersion(version => version + 1), 250);
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [user]);

  const draftMatchesFilter = (draft: any) => {
    const amount = Number(draft.amount || 0);
    const category = categories.find(item => item.id === draft.categoryId);
    const keyword = searchTerm.trim().toLocaleLowerCase();
    return (!keyword || String(draft.note || '').toLocaleLowerCase().includes(keyword) || String(category?.name || '').toLocaleLowerCase().includes(keyword))
      && (categoryFilter === 'all' || draft.categoryId === categoryFilter)
      && (!parseAmount(minAmount) || amount >= parseAmount(minAmount))
      && (!parseAmount(maxAmount) || amount <= parseAmount(maxAmount));
  };
  const currentDrafts = drafts.filter(draft => draft.date >= startDate && draft.date <= endDate && draftMatchesFilter(draft));
  const comparisonDrafts = comparisonRange ? drafts.filter(draft => draft.date >= comparisonRange.startDate && draft.date <= comparisonRange.endDate && draftMatchesFilter(draft)) : [];
  const pendingExpenseCount = currentDrafts.length + comparisonDrafts.length;
  const withPendingDrafts = (summary: typeof currentSummary, pending: any[]) => {
    if (!summary || pending.length === 0) return summary;
    const categoryAmounts = new Map<string | null, number>(summary.categoryTotals.map(item => [item.categoryId, item.amount]));
    pending.forEach((draft) => categoryAmounts.set(draft.categoryId, (categoryAmounts.get(draft.categoryId) || 0) + Number(draft.amount || 0)));
    const pendingTotal = pending.reduce((sum, draft) => sum + Number(draft.amount || 0), 0);
    return { ...summary, totalAmount: summary.totalAmount + pendingTotal, largestAmount: Math.max(summary.largestAmount, ...pending.map(draft => Number(draft.amount || 0))), transactionCount: summary.transactionCount + pending.length, categoryTotals: [...categoryAmounts.entries()].map(([categoryId, amount]) => ({ categoryId, amount })) };
  };
  const currentSummaryWithDrafts = withPendingDrafts(currentSummary, currentDrafts);
  const comparisonSummaryWithDrafts = withPendingDrafts(comparisonSummary, comparisonDrafts);
  type ComparisonCategoryTotal = { id: string; name: string; color: string; icon: string; amount: number };
  const mapCategoryTotals = (summary: typeof currentSummary): ComparisonCategoryTotal[] => (summary?.categoryTotals || []).map(({ categoryId, amount }): ComparisonCategoryTotal => {
    const category = categories.find(item => item.id === categoryId);
    return { id: categoryId || 'uncategorized', name: category?.name || t('dashboard.unknownCategory'), color: category?.color || '#cbd5e1', icon: category?.icon || 'HelpCircle', amount };
  });
  const categoryTotals = useMemo(() => mapCategoryTotals(currentSummaryWithDrafts), [categories, currentSummaryWithDrafts, t]);
  const comparisonCategoryTotals = useMemo(() => mapCategoryTotals(comparisonSummaryWithDrafts), [categories, comparisonSummaryWithDrafts, t]);
  const categoryComparisonRows = useMemo(() => {
    const prior = new Map<string, ComparisonCategoryTotal>(comparisonCategoryTotals.map(item => [item.id, item]));
    const current = new Map<string, ComparisonCategoryTotal>(categoryTotals.map(item => [item.id, item]));
    return [...new Set([...current.keys(), ...prior.keys()])].map((id) => {
      const item = current.get(id) || prior.get(id)!;
      return { ...item, amount: current.get(id)?.amount || 0, previousAmount: prior.get(id)?.amount || 0 };
    }).sort((a, b) => b.amount - a.amount);
  }, [categoryTotals, comparisonCategoryTotals]);
  const totalExpense = currentSummaryWithDrafts?.totalAmount || 0;
  const comparisonTotalExpense = comparisonSummaryWithDrafts?.totalAmount || 0;
  const largestTransactionAmount = currentSummaryWithDrafts?.largestAmount || 0;
  const comparisonLargestTransactionAmount = comparisonSummaryWithDrafts?.largestAmount || 0;
  const currentDailyAverage = currentSummaryWithDrafts && currentSummaryWithDrafts.inclusivePeriodDays > 0 ? totalExpense / currentSummaryWithDrafts.inclusivePeriodDays : 0;
  const comparisonDailyAverage = comparisonSummaryWithDrafts && comparisonSummaryWithDrafts.inclusivePeriodDays > 0 ? comparisonTotalExpense / comparisonSummaryWithDrafts.inclusivePeriodDays : 0;
  const comparisonDelta = totalExpense - comparisonTotalExpense;
  const comparisonDeltaPercent = comparisonTotalExpense > 0 ? (comparisonDelta / comparisonTotalExpense) * 100 : null;
  const comparisonChartData = useMemo(
    () => categoryComparisonRows.slice(0, 8).map(row => ({
      name: row.name,
      current: row.amount,
      previous: row.previousAmount,
      color: row.color,
    })),
    [categoryComparisonRows]
  );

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

  const comparisonModeOptions = [
    { id: 'previous_period' as ComparisonMode, label: t('reports.comparePreviousPeriod') },
    { id: 'previous_month' as ComparisonMode, label: t('reports.comparePreviousMonth') },
    { id: 'previous_year' as ComparisonMode, label: t('reports.comparePreviousYear') },
  ];

  const comparisonRangeLabel = comparisonRange
    ? `${formatCustomDateLabel(comparisonRange.startDate)} - ${formatCustomDateLabel(comparisonRange.endDate)}`
    : '--/--';

  const formatComparisonPercent = (value: number | null) => {
    if (privacyMode) return '•••';
    if (value === null) return t('reports.noData');
    const prefix = value > 0 ? '+' : '';
    return `${prefix}${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(value)}%`;
  };

  const formatReportNumber = (value: number) => {
    if (privacyMode) return '•••';
    if (value >= 1000) {
      return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(value / 1000)}k`;
    }
    return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(value);
  };

  const renderFilterControls = () => (
    <>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <input
          aria-label={t('common.search')}
          value={searchTerm}
          onChange={(event) => setSearchTerm(event.target.value)}
          placeholder={t('reports.searchPlaceholder')}
          className="w-full rounded-2xl border border-gray-100 bg-white py-3 pl-10 pr-3 text-base sm:text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-white/5 dark:bg-gray-900 dark:text-gray-100"
        />
      </div>
      <select
        aria-label={t('reports.allCategories')}
        value={categoryFilter}
        onChange={(event) => setCategoryFilter(event.target.value)}
        className="w-full rounded-2xl border border-gray-100 bg-white px-3 py-3 text-base sm:text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-white/5 dark:bg-gray-900 dark:text-gray-100"
      >
        <option value="all">{t('reports.allCategories')}</option>
        {categories.map(category => (
          <option key={category.id} value={category.id}>{category.name}</option>
        ))}
      </select>
      <input
        aria-label={t('reports.minAmount')}
        value={minAmount}
        onChange={(event) => setMinAmount(event.target.value)}
        inputMode="numeric"
        placeholder={t('reports.minAmount')}
        className="w-full rounded-2xl border border-gray-100 bg-white px-3 py-3 text-base sm:text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-white/5 dark:bg-gray-900 dark:text-gray-100"
      />
      <input
        aria-label={t('reports.maxAmount')}
        value={maxAmount}
        onChange={(event) => setMaxAmount(event.target.value)}
        inputMode="numeric"
        placeholder={t('reports.maxAmount')}
        className="w-full rounded-2xl border border-gray-100 bg-white px-3 py-3 text-base sm:text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-white/5 dark:bg-gray-900 dark:text-gray-100"
      />
    </>
  );

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-balance text-2xl font-semibold sm:text-3xl">{t('comparison.title')}</h1>
          <p className="mt-1 text-pretty text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('comparison.subtitle')}</p>
        </div>

        <div className="relative">
          <button
            ref={filterTriggerRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={showFilterDropdown}
            aria-controls="comparison-period-menu"
            onClick={(event) => {
              if (!showFilterDropdown) capturePeriodTrigger(event.currentTarget);
              setShowFilterDropdown(!showFilterDropdown);
            }}
            className="flex min-h-10 items-center space-x-2 rounded-xl border border-[#E6E2DC] bg-white px-4 py-2.5 text-sm font-medium text-[#4F4B45] hover:bg-[#F1EFEB] focus:outline-none focus:ring-2 focus:ring-primary dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-[#D4CEC5] dark:hover:bg-[#292723]"
          >
            <CalendarIcon className="h-4 w-4 text-gray-500 dark:text-gray-400" />
            <span>{getFilterLabel()}</span>
            {activeFilter === 'custom' && (
              <span className="ml-1 text-xs text-gray-500 dark:text-gray-400">
                ({formatCustomDateLabel(startDate)} - {formatCustomDateLabel(endDate)})
              </span>
            )}
            <ChevronDown className={cn("h-4 w-4 text-gray-500 transition-transform duration-200", showFilterDropdown && "rotate-180")} />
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
                  id="comparison-period-menu"
                  role="dialog"
                  aria-modal="true"
                  aria-label={t('reports.customRangeTitle')}
                  tabIndex={-1}
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  transition={{ duration: 0.2 }}
                  className="absolute right-0 z-50 mt-2 w-[calc(100vw-2rem)] max-w-[20rem] origin-top-right overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-800 sm:w-72 sm:max-w-sm"
                >
                  <div className="space-y-1 p-2">
                    {(['month', 'last_month', 'year'] as FilterType[]).map(filter => (
                      <button
                        key={filter}
                        type="button"
                        onClick={() => {
                          handleFilterChange(filter);
                          setShowFilterDropdown(false);
                          filterTriggerRef.current?.focus();
                        }}
                        className={cn(
                          "w-full rounded-xl px-4 py-2.5 text-left text-sm transition-colors",
                          activeFilter === filter
                            ? "bg-primary/10 font-medium text-primary"
                            : "text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
                        )}
                      >
                        {filter === 'month' ? t('reports.thisMonth') : filter === 'last_month' ? t('reports.lastMonth') : t('reports.thisYear')}
                      </button>
                    ))}

                    <div className="my-1 border-t border-gray-100 pt-1 dark:border-gray-700">
                      <button
                        type="button"
                        onClick={() => setActiveFilter('custom')}
                        className={cn(
                          "mb-2 w-full rounded-xl px-4 py-2.5 text-left text-sm transition-colors",
                          activeFilter === 'custom'
                            ? "bg-primary/10 font-medium text-primary"
                            : "text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
                        )}
                      >
                        {t('reports.customRangeTitle')}
                      </button>

                      {activeFilter === 'custom' && (
                        <div className="space-y-3 px-3 pb-3">
                          <div>
                            <label htmlFor="comparison-date-from" className="mb-1 block text-xs text-gray-500 dark:text-gray-400">{t('reports.fromDate')}</label>
                            <input
                              id="comparison-date-from"
                              type="date"
                              value={startDate}
                              onChange={(event) => setStartDate(event.target.value)}
                              aria-invalid={!dateRangeIsValid}
                              aria-describedby={!dateRangeIsValid ? 'comparison-date-range-error' : undefined}
                              className="block w-full max-w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-base sm:text-sm text-gray-900 focus:border-blue-500 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
                            />
                          </div>
                          <div>
                            <label htmlFor="comparison-date-to" className="mb-1 block text-xs text-gray-500 dark:text-gray-400">{t('reports.toDate')}</label>
                            <input
                              id="comparison-date-to"
                              type="date"
                              value={endDate}
                              onChange={(event) => setEndDate(event.target.value)}
                              aria-invalid={!dateRangeIsValid}
                              aria-describedby={!dateRangeIsValid ? 'comparison-date-range-error' : undefined}
                              className="block w-full max-w-full appearance-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-base sm:text-sm text-gray-900 focus:border-blue-500 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
                            />
                          </div>
                          {!dateRangeIsValid && <p id="comparison-date-range-error" role="alert" className="text-xs font-bold text-rose-700 dark:text-rose-400">{t('reports.invalidDateRange')}</p>}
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
            {currentSummaryWithDrafts?.transactionCount || 0}
          </span>
        </button>
      </div>

      <div className="hidden rounded-2xl border border-[#E6E2DC] bg-white p-4 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] md:grid md:grid-cols-4 md:gap-3">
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
              aria-labelledby="comparison-mobile-filters-title"
              tabIndex={-1}
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              className="relative max-h-full w-full overflow-y-auto rounded-t-3xl border border-gray-200 bg-gray-50 p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl dark:border-gray-700 dark:bg-gray-950"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 id="comparison-mobile-filters-title" className="text-lg font-black text-gray-900 dark:text-white">{t('reports.filters')}</h2>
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
      {expensesLoadError && (
        <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300">
          {t('common.loadError')}
        </div>
      )}
      {pendingExpenseCount > 0 && (
        <p role="status" className="text-sm font-bold text-amber-700 dark:text-amber-300">
          {t('reports.pendingIncluded', { count: pendingExpenseCount })}
        </p>
      )}

      <div className="rounded-2xl border border-[#E6E2DC] bg-white p-5 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-6">
        <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="text-lg font-black text-gray-900 dark:text-white">{t('reports.advancedComparison')}</h2>
            <p className="mt-1 text-sm font-bold text-gray-500 dark:text-gray-300">
              {t('reports.comparingWith', { range: comparisonRangeLabel })}
            </p>
          </div>
          <select
            aria-label={t('reports.advancedComparison')}
            value={comparisonMode}
            onChange={(event) => setComparisonMode(event.target.value as ComparisonMode)}
            className="w-full rounded-2xl border border-gray-200 bg-white px-4 py-3 text-base sm:text-sm font-black text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white lg:w-64"
          >
            {comparisonModeOptions.map(option => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-gray-200 bg-white/70 p-4 dark:border-gray-700 dark:bg-gray-950/40">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 dark:text-gray-300">{t('reports.currentPeriod')}</p>
            <p className={cn("mt-2 whitespace-nowrap font-black text-gray-900 dark:text-white", getSingleLineCurrencyTextClass(formatPrivateCurrency(totalExpense)))}>
              {formatPrivateCurrency(totalExpense)}
            </p>
          </div>
          <div className="rounded-2xl border border-gray-200 bg-white/70 p-4 dark:border-gray-700 dark:bg-gray-950/40">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 dark:text-gray-300">{t('reports.comparisonPeriod')}</p>
            <p className={cn("mt-2 whitespace-nowrap font-black text-gray-900 dark:text-white", getSingleLineCurrencyTextClass(formatPrivateCurrency(comparisonTotalExpense)))}>
              {formatPrivateCurrency(comparisonTotalExpense)}
            </p>
          </div>
          <div className="rounded-2xl border border-gray-200 bg-white/70 p-4 dark:border-gray-700 dark:bg-gray-950/40">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 dark:text-gray-300">{t('reports.delta')}</p>
            <p className={cn(
              "mt-2 whitespace-nowrap font-black",
              comparisonDelta > 0 ? "text-rose-700 dark:text-rose-400" : comparisonDelta < 0 ? "text-primary" : "text-gray-900 dark:text-white"
            )}>
              {privacyMode ? '••••••' : `${comparisonDelta > 0 ? '+' : comparisonDelta < 0 ? '-' : ''}${formatPrivateCurrency(Math.abs(comparisonDelta))}`}
            </p>
            <p className="mt-1 text-xs font-black text-gray-500 dark:text-gray-300">{formatComparisonPercent(comparisonDeltaPercent)}</p>
          </div>
          <div className="rounded-2xl border border-gray-200 bg-white/70 p-4 dark:border-gray-700 dark:bg-gray-950/40">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 dark:text-gray-300">{t('reports.dailyAverage')}</p>
            <p className={cn("mt-2 whitespace-nowrap font-black text-gray-900 dark:text-white", getSingleLineCurrencyTextClass(formatPrivateCurrency(currentDailyAverage)))}>
              {formatPrivateCurrency(currentDailyAverage)}
            </p>
            <p className="mt-1 text-xs font-black text-gray-500 dark:text-gray-300">
              {t('reports.previous')}: {formatPrivateCurrency(comparisonDailyAverage)}
            </p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)]">
          <div className="min-h-[280px] rounded-2xl border border-gray-200 bg-white/60 p-4 dark:border-gray-700 dark:bg-gray-950/30">
            <div className="mb-4 flex items-center justify-between gap-3">
              <p className="text-sm font-black text-gray-900 dark:text-white">{t('reports.categoryComparison')}</p>
              <p className="text-[10px] font-black uppercase tracking-widest text-gray-500 dark:text-gray-300">
                {t('reports.largestTransaction')}: {formatPrivateCurrency(Math.max(largestTransactionAmount, comparisonLargestTransactionAmount))}
              </p>
            </div>
            {privacyMode ? (
              <div className="flex h-[240px] items-center justify-center rounded-2xl border-2 border-dashed border-gray-100 px-6 text-center text-sm font-bold text-gray-500 dark:border-gray-800 dark:text-gray-300">
                {t('privacy.chartsHidden')}
              </div>
            ) : comparisonChartData.length > 0 ? (
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={comparisonChartData} margin={{ top: 10, right: 12, left: 0, bottom: 10 }}>
                    <CartesianGrid strokeDasharray="4 4" vertical={false} stroke="#94A3B8" opacity={0.35} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 11, fill: tickColor, fontWeight: 800 }}
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                      tickFormatter={(value) => String(value).length > 10 ? `${String(value).slice(0, 9)}…` : String(value)}
                    />
                    <YAxis tick={{ fontSize: 11, fill: tickColor, fontWeight: 800 }} tickLine={false} axisLine={false} tickFormatter={(value) => formatReportNumber(Number(value))} />
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                      contentStyle={chartTooltipStyle}
                      formatter={(value: number, name: string) => [
                        formatPrivateCurrency(value),
                        name === 'current' ? t('reports.currentPeriod') : t('reports.comparisonPeriod')
                      ]}
                    />
                    <Bar dataKey="previous" fill="#94a3b8" radius={[8, 8, 2, 2]} maxBarSize={42} />
                    <Bar dataKey="current" fill="var(--accent-color)" radius={[8, 8, 2, 2]} maxBarSize={42} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex h-[240px] items-center justify-center rounded-2xl border-2 border-dashed border-gray-100 text-sm font-bold italic text-gray-500 dark:border-gray-800 dark:text-gray-400">
                {t('reports.noReports')}
              </div>
            )}
          </div>

          <div className="space-y-2">
            {categoryComparisonRows.slice(0, 6).map(row => (
              <div key={row.id} className="rounded-2xl border border-gray-200 bg-white/70 p-3 dark:border-gray-700 dark:bg-gray-950/40">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-50 dark:bg-gray-900" style={{ color: row.color }}>
                      {getIcon(row.icon, 16)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-black text-gray-900 dark:text-white">{row.name}</p>
                      <p className="text-[10px] font-black uppercase tracking-wider text-gray-500 dark:text-gray-300">
                        {formatComparisonPercent(row.deltaPercent)}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className={cn("text-sm font-black", row.delta > 0 ? "text-rose-700 dark:text-rose-400" : row.delta < 0 ? "text-primary" : "text-gray-900 dark:text-white")}>
                      {privacyMode ? '••••••' : `${row.delta > 0 ? '+' : row.delta < 0 ? '-' : ''}${formatPrivateCurrency(Math.abs(row.delta))}`}
                    </p>
                    <p className="text-[10px] font-bold text-gray-500 dark:text-gray-300">
                      {formatPrivateCurrency(row.amount)} / {formatPrivateCurrency(row.previousAmount)}
                    </p>
                  </div>
                </div>
              </div>
            ))}
            {categoryComparisonRows.length === 0 && (
              <div className="rounded-2xl border-2 border-dashed border-gray-200 p-8 text-center text-sm font-bold italic text-gray-500 dark:border-gray-700 dark:text-gray-400">
                {t('reports.noReports')}
              </div>
            )}
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
