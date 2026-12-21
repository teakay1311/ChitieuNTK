import React from 'react';
import { Outlet, NavLink, useLocation, Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Languages,
  LayoutDashboard,
  LogOut,
  Moon,
  PieChart,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { cn, parseAmount } from '../../lib/utils';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useAuth } from '../../contexts/AuthContext';
import { usePrivacy } from '../../contexts/PrivacyContext';
import { useUndo } from '../../contexts/UndoContext';
import { useFeedback } from '../../contexts/FeedbackContext';
import { useOfflineSync } from '../../contexts/OfflineSyncContext';
import { searchExpenses, subscribeToCategories, subscribeToExpenses, type CategoryRecord, type ExpenseRecord } from '../../lib/backend';
import { normalizeSearchText, searchOfflineDrafts, type GlobalSearchItem } from '../../lib/globalSearch';
import { mergeExpensesWithPendingDrafts } from '../../lib/analytics';
import {
  buildSpendingAnomalies,
  getSpendingAlertPreferences,
  setSpendingAlertPreferences,
  type SpendingAlertPreferences,
} from '../../lib/spendingAnomaly';
import { endOfMonth, format, startOfMonth, subMonths } from 'date-fns';
import { motion } from 'motion/react';
import { useDialogFocus } from '../../hooks/useDialogFocus';

export function AppLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { setTheme, actualTheme } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const { user, logout } = useAuth();
  const { notify } = useFeedback();
  const { privacyMode, togglePrivacyMode, formatPrivateCurrency } = usePrivacy();
  const { undoLastAction, canUndo } = useUndo();
  const { drafts } = useOfflineSync();
  const [categories, setCategories] = React.useState<CategoryRecord[]>([]);
  const [alertHistory, setAlertHistory] = React.useState<{ key: string; expenses: ExpenseRecord[] }>();
  const [historyAllowedFor, setHistoryAllowedFor] = React.useState<string>();
  const reportContext = React.useMemo(() => ({
    reportReady: () => setHistoryAllowedFor(user?.id),
  }), [user?.id]);
  const [activeTool, setActiveTool] = React.useState<'search' | 'alerts' | null>(null);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchItems, setSearchItems] = React.useState<GlobalSearchItem[]>([]);
  const [searchTotal, setSearchTotal] = React.useState(0);
  const [searchNextOffset, setSearchNextOffset] = React.useState<number | null>(null);
  const [searchLoading, setSearchLoading] = React.useState(false);
  const [searchError, setSearchError] = React.useState(false);
  const [selectedResult, setSelectedResult] = React.useState(0);
  const [alertPreferences, setAlertPreferencesState] = React.useState<SpendingAlertPreferences>({ seen: [], dismissed: [] });
  const [monthKey, setMonthKey] = React.useState(() => format(new Date(), 'yyyy-MM'));
  const searchRequestRef = React.useRef(0);
  const lastToolTriggerRef = React.useRef<HTMLElement | null>(null);
  const searchOpen = activeTool === 'search';
  const alertsOpen = activeTool === 'alerts';

  const closeSearch = React.useCallback(() => setActiveTool(current => current === 'search' ? null : current), []);
  const closeAlerts = React.useCallback(() => setActiveTool(current => current === 'alerts' ? null : current), []);
  const { dialogRef: searchDialogRef, captureTrigger: captureSearchTrigger } = useDialogFocus<HTMLDivElement>(searchOpen, closeSearch);
  const { dialogRef: alertsDialogRef, captureTrigger: captureAlertsTrigger } = useDialogFocus<HTMLDivElement>(alertsOpen, closeAlerts);

  const navItems = [
    { path: '/', label: t('nav.dashboard'), icon: LayoutDashboard },
    { path: '/reports', label: t('nav.reports'), icon: PieChart },
    { path: '/comparison', label: t('nav.comparison'), icon: BarChart3 },
    { path: '/settings', label: t('nav.settings'), icon: Settings },
  ];

  const { historyStartDate, currentMonthStartDate, currentMonthEndDate } = React.useMemo(() => {
    const now = new Date();
    return {
      historyStartDate: format(startOfMonth(subMonths(now, 5)), 'yyyy-MM-dd'),
      currentMonthStartDate: format(startOfMonth(now), 'yyyy-MM-dd'),
      currentMonthEndDate: format(endOfMonth(now), 'yyyy-MM-dd'),
    };
  }, [monthKey]);
  const parsedSearchAmount = React.useMemo(() => parseAmount(searchQuery), [searchQuery]);
  const searchReady = normalizeSearchText(searchQuery).length >= 2 || parsedSearchAmount > 0;
  const offlineSearchItems = React.useMemo(
    () => searchReady ? searchOfflineDrafts(drafts, categories, searchQuery, parsedSearchAmount) : [],
    [categories, drafts, parsedSearchAmount, searchQuery, searchReady]
  );
  const visibleOfflineSearchItems = React.useMemo(() => {
    const savedIds = new Set(searchItems.map(item => item.expense.id));
    return offlineSearchItems.filter(item => !savedIds.has(item.expense.id));
  }, [offlineSearchItems, searchItems]);
  const combinedSearchItems = React.useMemo(
    () => [...visibleOfflineSearchItems, ...searchItems],
    [searchItems, visibleOfflineSearchItems]
  );
  const historyKey = JSON.stringify([user?.id, historyStartDate, currentMonthEndDate]);
  const historyReady = alertHistory?.key === historyKey;
  const isReportRoute = location.pathname === '/reports' || location.pathname === '/comparison';
  const shouldLoadHistory = Boolean(user && (!isReportRoute || alertsOpen || historyAllowedFor === user.id));
  const linkedHistoricalExpenses = React.useMemo(
    () => mergeExpensesWithPendingDrafts(
      alertHistory?.key === historyKey ? alertHistory.expenses : [],
      drafts.filter(draft => draft.userId === user?.id),
      { startDate: historyStartDate, endDate: currentMonthEndDate }
    ),
    [alertHistory, historyKey, drafts, user?.id, historyStartDate, currentMonthEndDate]
  );
  const currentAnomalies = React.useMemo(() => {
    const candidates = linkedHistoricalExpenses.filter(
      expense => expense.date >= currentMonthStartDate && expense.date <= currentMonthEndDate
    );
    return buildSpendingAnomalies(candidates, linkedHistoricalExpenses);
  }, [currentMonthEndDate, currentMonthStartDate, linkedHistoricalExpenses]);
  const visibleAnomalies = React.useMemo(
    () => currentAnomalies.filter(item => !alertPreferences.dismissed.includes(item.fingerprint)),
    [alertPreferences.dismissed, currentAnomalies]
  );
  const unreadAlerts = visibleAnomalies.filter(item => !alertPreferences.seen.includes(item.fingerprint)).length;

  React.useEffect(() => {
    const timer = window.setInterval(() => setMonthKey(format(new Date(), 'yyyy-MM')), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  React.useEffect(() => {
    setCategories([]);
    setAlertPreferencesState(user ? getSpendingAlertPreferences(user.id) : { seen: [], dismissed: [] });
    if (!user) return;
    return subscribeToCategories(user.id, setCategories, () => setCategories([]));
  }, [user]);

  React.useEffect(() => {
    if (!user || !shouldLoadHistory) return;
    setHistoryAllowedFor(user.id);
    return subscribeToExpenses(
      user.id,
      { startDate: historyStartDate, endDate: currentMonthEndDate },
      expenses => setAlertHistory({ key: historyKey, expenses }),
      () => setAlertHistory(current => current?.key === historyKey ? current : { key: historyKey, expenses: [] }),
    );
  }, [currentMonthEndDate, historyKey, historyStartDate, shouldLoadHistory, user]);

  React.useEffect(() => {
    if (!searchOpen || !user || !searchReady) {
      setSearchItems([]);
      setSearchTotal(0);
      setSearchNextOffset(null);
      setSearchLoading(false);
      setSearchError(false);
      return;
    }
    const requestId = ++searchRequestRef.current;
    setSearchItems([]);
    setSearchTotal(0);
    setSearchNextOffset(null);
    setSearchLoading(true);
    setSearchError(false);
    const timer = window.setTimeout(() => {
      void searchExpenses(searchQuery.trim(), parsedSearchAmount).then(page => {
        if (requestId !== searchRequestRef.current) return;
        setSearchItems(page.items);
        setSearchTotal(page.totalCount);
        setSearchNextOffset(page.nextOffset);
      }).catch(() => {
        if (requestId !== searchRequestRef.current) return;
        setSearchItems([]);
        setSearchTotal(0);
        setSearchNextOffset(null);
        setSearchError(true);
      }).finally(() => {
        if (requestId === searchRequestRef.current) setSearchLoading(false);
      });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      searchRequestRef.current += 1;
    };
  }, [parsedSearchAmount, searchOpen, searchQuery, searchReady, user]);

  React.useEffect(() => setSelectedResult(0), [searchQuery]);
  React.useEffect(() => {
    if (selectedResult >= combinedSearchItems.length) setSelectedResult(Math.max(0, combinedSearchItems.length - 1));
  }, [combinedSearchItems.length, selectedResult]);
  React.useEffect(() => {
    if (!searchOpen || combinedSearchItems.length === 0) return;
    document.getElementById(`global-search-result-${selectedResult}`)?.scrollIntoView({ block: 'nearest' });
  }, [combinedSearchItems.length, searchOpen, selectedResult]);
  const openSearch = (trigger?: HTMLElement | null) => {
    const restoreTarget = trigger || (alertsOpen ? lastToolTriggerRef.current : null);
    if (trigger) lastToolTriggerRef.current = trigger;
    captureSearchTrigger(restoreTarget);
    setActiveTool('search');
  };

  const saveAlertPreferences = (next: SpendingAlertPreferences) => {
    if (!user) return;
    setAlertPreferencesState(setSpendingAlertPreferences(user.id, next));
  };

  const markVisibleAlertsSeen = (items = visibleAnomalies) => {
    const nextSeen = [...new Set([...alertPreferences.seen, ...items.map(item => item.fingerprint)])].slice(-200);
    if (nextSeen.length === alertPreferences.seen.length
      && nextSeen.every((fingerprint, index) => fingerprint === alertPreferences.seen[index])) return;
    saveAlertPreferences({ ...alertPreferences, seen: nextSeen });
  };

  const openAlerts = (trigger?: HTMLElement | null) => {
    if (trigger) lastToolTriggerRef.current = trigger;
    captureAlertsTrigger(trigger);
    setActiveTool('alerts');
    markVisibleAlertsSeen();
  };

  const visibleAlertsRef = React.useRef(markVisibleAlertsSeen);
  visibleAlertsRef.current = markVisibleAlertsSeen;
  React.useEffect(() => {
    if (alertsOpen && historyReady) visibleAlertsRef.current();
  }, [alertsOpen, historyReady]);

  const openSearchItem = (item: GlobalSearchItem) => {
    setActiveTool(null);
    if (item.kind === 'offlineDraft') {
      navigate(`/?draft=${encodeURIComponent(item.expense.id)}#offline-drafts`);
    } else {
      navigate(`/reports?expense=${encodeURIComponent(item.expense.id)}`);
    }
  };

  const openAnomaly = (expenseId: string, pending: boolean) => {
    setActiveTool(null);
    navigate(pending
      ? `/?draft=${encodeURIComponent(expenseId)}#offline-drafts`
      : `/reports?expense=${encodeURIComponent(expenseId)}`);
  };

  const loadMoreSearchResults = () => {
    if (searchNextOffset === null || searchLoading) return;
    const requestId = ++searchRequestRef.current;
    setSearchLoading(true);
    void searchExpenses(searchQuery.trim(), parsedSearchAmount, 20, searchNextOffset).then(page => {
      if (requestId !== searchRequestRef.current) return;
      setSearchItems(current => {
        const next = [...current, ...page.items];
        return next.filter((item, index) => next.findIndex(candidate => candidate.expense.id === item.expense.id) === index);
      });
      setSearchTotal(page.totalCount);
      setSearchNextOffset(page.nextOffset);
    }).catch(() => {
      if (requestId === searchRequestRef.current) setSearchError(true);
    }).finally(() => {
      if (requestId === searchRequestRef.current) setSearchLoading(false);
    });
  };

  const [isCollapsed, setIsCollapsed] = React.useState(
    () => localStorage.getItem('sidebar-collapsed') === 'true'
  );

  const toggleSidebar = () => {
    const next = !isCollapsed;
    setIsCollapsed(next);
    localStorage.setItem('sidebar-collapsed', String(next));
  };

  const toggleTheme = () => setTheme(actualTheme === 'dark' ? 'light' : 'dark');
  const toggleLanguage = () => setLanguage(language === 'vi' ? 'en' : 'vi');

  React.useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tagName = target.tagName.toLowerCase();
      return tagName === 'input' || tagName === 'textarea' || tagName === 'select' || target.isContentEditable;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const isSearchShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k';
      if (isSearchShortcut) {
        event.preventDefault();
        const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        captureSearchTrigger(alertsOpen ? lastToolTriggerRef.current : activeElement);
        setActiveTool('search');
        return;
      }
      const isUndoShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey;
      if (!isUndoShortcut || isEditableTarget(event.target)) return;
      event.preventDefault();
      if (canUndo) void undoLastAction();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [alertsOpen, canUndo, captureSearchTrigger, undoLastAction]);

  const utilityButtonClass = cn(
    'flex min-h-11 items-center rounded-xl text-sm font-medium text-[#6F6B64] hover:bg-[#F1EFEB] hover:text-[#1F1E1B]',
    'dark:text-[#B8B2A9] dark:hover:bg-[#292723] dark:hover:text-white',
    isCollapsed ? 'justify-center px-3' : 'gap-3 px-3'
  );

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (combinedSearchItems.length === 0) return;
      event.preventDefault();
      setSelectedResult(current => event.key === 'ArrowDown'
        ? (current + 1) % combinedSearchItems.length
        : (current - 1 + combinedSearchItems.length) % combinedSearchItems.length);
    } else if (event.key === 'Enter' && combinedSearchItems[selectedResult]) {
      event.preventDefault();
      openSearchItem(combinedSearchItems[selectedResult]);
    }
  };

  const matchLabel = (reason: GlobalSearchItem['matchReason']) => {
    if (reason === 'amount') return t('globalTools.matchedAmount');
    if (reason === 'category') return t('globalTools.matchedCategory');
    return t('globalTools.matchedNote');
  };

  const toolButtonClass = 'relative flex size-11 items-center justify-center rounded-xl text-[#6F6B64] hover:bg-[#EFEDE9] dark:text-[#B8B2A9] dark:hover:bg-[#292723]';

  return (
    <div className="flex min-h-dvh flex-col bg-[#F7F6F3] font-sans text-[#1F1E1B] dark:bg-[#151412] dark:text-[#F4F1EC] lg:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        {t('nav.skipToContent')}
      </a>

      <header className="sticky top-0 z-40 flex items-center justify-between border-b border-[#E6E2DC] bg-[#F7F6F3] px-4 py-3 dark:border-[#34312D] dark:bg-[#151412] lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <img src="/app-icon.svg" alt="" className="size-8 shrink-0 rounded-lg" />
          <span className="hidden truncate text-sm font-semibold sm:block">Chi Tiêu NTK</span>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={(event) => openSearch(event.currentTarget)} aria-label={t('globalTools.searchShortcut')} className={toolButtonClass}>
            <Search className="size-4" />
          </button>
          <button type="button" onClick={(event) => openAlerts(event.currentTarget)} aria-label={t('globalTools.alerts')} className={toolButtonClass}>
            <Bell className="size-4" />
            {unreadAlerts > 0 && <span className="absolute right-1.5 top-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[9px] font-semibold tabular-nums text-primary-foreground">{Math.min(unreadAlerts, 99)}</span>}
          </button>
          <button type="button" onClick={togglePrivacyMode} aria-label={privacyMode ? t('privacy.show') : t('privacy.hide')} className="flex size-11 items-center justify-center rounded-xl text-[#6F6B64] hover:bg-[#EFede9] dark:text-[#B8B2A9] dark:hover:bg-[#292723]">
            {privacyMode ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
          <button type="button" onClick={toggleLanguage} aria-label={t('nav.switchLanguage')} className="flex size-11 items-center justify-center rounded-xl text-xs font-semibold text-[#6F6B64] hover:bg-[#EFEDE9] dark:text-[#B8B2A9] dark:hover:bg-[#292723]">
            {language === 'vi' ? 'VI' : 'EN'}
          </button>
          <button type="button" onClick={toggleTheme} aria-label={t('nav.switchTheme')} className="flex size-11 items-center justify-center rounded-xl text-[#6F6B64] hover:bg-[#EFEDE9] dark:text-[#B8B2A9] dark:hover:bg-[#292723]">
            {actualTheme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
      </header>

      <nav className="fixed inset-x-3 bottom-3 z-50 flex h-[calc(4rem+env(safe-area-inset-bottom))] items-center justify-around rounded-2xl border border-[#E6E2DC] bg-white px-2 pb-safe shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] lg:hidden">
        {navItems.map(item => {
          const isActive = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium',
                isActive ? 'bg-[#F1EFEB] text-primary dark:bg-[#292723]' : 'text-[#6F6B64] dark:text-[#B8B2A9]'
              )}
            >
              <item.icon className="size-5" strokeWidth={isActive ? 2.25 : 1.75} />
              <span className="max-w-full truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <aside className={cn(
        'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-[#E6E2DC] bg-[#F7F6F3] dark:border-[#34312D] dark:bg-[#151412] lg:flex',
        isCollapsed ? 'w-20' : 'w-60'
      )}>
        <div className={cn('relative flex h-20 items-center gap-3 px-5', isCollapsed && 'justify-center px-3')}>
          <img src="/app-icon.svg" alt="" className="size-9 shrink-0 rounded-xl" />
          {!isCollapsed && <span className="whitespace-nowrap text-base font-semibold">Chi Tiêu NTK</span>}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={isCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
            className="absolute -right-3 top-7 flex size-6 items-center justify-center rounded-full border border-[#E6E2DC] bg-white text-[#6F6B64] shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] dark:text-[#B8B2A9]"
          >
            {isCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronLeft className="size-3.5" />}
          </button>
        </div>

        <nav aria-label={t('nav.primaryNavigation')} className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
          <button type="button" onClick={(event) => openSearch(event.currentTarget)} aria-label={t('globalTools.searchShortcut')} className={utilityButtonClass}>
            <Search className="size-4 shrink-0" />
            {!isCollapsed && <><span className="flex-1 text-left">{t('globalTools.search')}</span><kbd className="text-[10px] text-[#6F6B64] dark:text-[#B8B2A9]">⌘K</kbd></>}
          </button>
          <button type="button" onClick={(event) => openAlerts(event.currentTarget)} aria-label={t('globalTools.alerts')} className={utilityButtonClass}>
            <span className="relative">
              <Bell className="size-4 shrink-0" />
              {unreadAlerts > 0 && <span className="absolute -right-2 -top-2 min-w-4 rounded-full bg-primary px-1 text-center text-[9px] font-semibold tabular-nums text-primary-foreground">{Math.min(unreadAlerts, 99)}</span>}
            </span>
            {!isCollapsed && <span>{t('globalTools.alerts')}</span>}
          </button>
          <div className="my-2 border-t border-[#E6E2DC] dark:border-[#34312D]" />
          {navItems.map(item => (
            <NavLink
              key={item.path}
              to={item.path}
              aria-label={item.label}
              className={({ isActive }) => cn(
                'flex min-h-11 items-center rounded-xl text-sm font-medium',
                isCollapsed ? 'justify-center px-3' : 'gap-3 px-3',
                isActive
                  ? 'bg-[#ECE9E4] text-[#1F1E1B] dark:bg-[#292723] dark:text-white'
                  : 'text-[#6F6B64] hover:bg-[#F1EFEB] hover:text-[#1F1E1B] dark:text-[#B8B2A9] dark:hover:bg-[#292723] dark:hover:text-white'
              )}
            >
              {({ isActive }) => (
                <>
                  <item.icon className={cn('size-4.5 shrink-0', isActive && 'text-primary')} strokeWidth={isActive ? 2.25 : 1.75} />
                  {!isCollapsed && <span>{item.label}</span>}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="space-y-1 border-t border-[#E6E2DC] p-3 dark:border-[#34312D]">
          <button type="button" onClick={toggleLanguage} aria-label={t('nav.switchLanguage')} className={utilityButtonClass}>
            <Languages className="size-4 shrink-0" />
            {!isCollapsed && <span>{language === 'vi' ? 'Tiếng Việt' : 'English'}</span>}
          </button>
          <button type="button" onClick={togglePrivacyMode} aria-label={privacyMode ? t('privacy.show') : t('privacy.hide')} className={utilityButtonClass}>
            {privacyMode ? <EyeOff className="size-4 shrink-0" /> : <Eye className="size-4 shrink-0" />}
            {!isCollapsed && <span>{privacyMode ? t('privacy.show') : t('privacy.hide')}</span>}
          </button>
          <button type="button" onClick={toggleTheme} aria-label={t('nav.switchTheme')} className={utilityButtonClass}>
            {actualTheme === 'dark' ? <Sun className="size-4 shrink-0" /> : <Moon className="size-4 shrink-0" />}
            {!isCollapsed && <span>{actualTheme === 'dark' ? t('settings.light') : t('settings.dark')}</span>}
          </button>
          <button type="button" onClick={() => { void logout().catch(() => notify(t('common.error'), 'error')); }} aria-label={t('nav.logout')} className={cn(utilityButtonClass, 'text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/20')}>
            <LogOut className="size-4 shrink-0" />
            {!isCollapsed && <span>{t('nav.logout')}</span>}
          </button>
        </div>
      </aside>

      <main id="main-content" className="relative flex-1 overflow-x-hidden pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-0">
        <div className="mx-auto min-h-dvh w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
          <Outlet context={reportContext} />
        </div>
      </main>

      {searchOpen && (
          <motion.div
            className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 p-3 pt-[max(1rem,env(safe-area-inset-top))] sm:p-6 sm:pt-[10vh]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
          >
            <button type="button" className="absolute inset-0" aria-label={t('globalTools.close')} onClick={closeSearch} />
            <motion.div
              ref={searchDialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="global-search-title"
              tabIndex={-1}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              className="relative flex max-h-[min(42rem,calc(100dvh-2rem))] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E6E2DC] bg-white shadow-xl dark:border-[#34312D] dark:bg-[#1C1B19]"
            >
              <div className="flex items-center gap-3 border-b border-[#E6E2DC] px-4 dark:border-[#34312D]">
                <Search className="size-5 shrink-0 text-[#6F6B64] dark:text-[#B8B2A9]" />
                <label id="global-search-title" htmlFor="global-search-input" className="sr-only">{t('globalTools.search')}</label>
                <input
                  id="global-search-input"
                  autoFocus
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={t('globalTools.searchHint')}
                  aria-controls="global-search-results"
                  aria-activedescendant={combinedSearchItems[selectedResult] ? `global-search-result-${selectedResult}` : undefined}
                  className="min-h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-[#6F6B64] dark:placeholder:text-[#B8B2A9]"
                />
                <button type="button" onClick={closeSearch} aria-label={t('globalTools.close')} className="flex size-10 items-center justify-center rounded-xl text-[#6F6B64] hover:bg-[#F1EFEB] dark:text-[#B8B2A9] dark:hover:bg-[#292723]">
                  <X className="size-4" />
                </button>
              </div>

              <div id="global-search-results" role="listbox" className="min-h-36 flex-1 overflow-y-auto p-2">
                {!searchReady && <p className="px-3 py-10 text-center text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('globalTools.searchEmpty')}</p>}
                {searchLoading && combinedSearchItems.length === 0 && <p role="status" className="px-3 py-10 text-center text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('globalTools.searching')}</p>}
                {searchError && <p role="alert" className="m-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300">{t('globalTools.searchError')}</p>}
                {searchReady && !searchLoading && combinedSearchItems.length === 0 && !searchError && (
                  <p className="px-3 py-10 text-center text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('globalTools.noResults')}</p>
                )}

                {visibleOfflineSearchItems.length > 0 && (
                  <div className="mb-2">
                    <p className="px-3 py-2 text-xs font-semibold text-[#6F6B64] dark:text-[#B8B2A9]">{t('globalTools.pendingGroup')}</p>
                    {visibleOfflineSearchItems.map((item, index) => (
                      <button
                        id={`global-search-result-${index}`}
                        role="option"
                        aria-selected={selectedResult === index}
                        key={`${item.kind}-${item.expense.id}`}
                        type="button"
                        onMouseEnter={() => setSelectedResult(index)}
                        onClick={() => openSearchItem(item)}
                        className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left', selectedResult === index && 'bg-[#F1EFEB] dark:bg-[#292723]')}
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/30"><Bell className="size-4" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{item.category?.name || t('dashboard.unknownCategory')}</span>
                          <span className="block truncate text-xs text-[#6F6B64] dark:text-[#B8B2A9]">{item.expense.date} · {item.expense.note || t('reports.noNote')} · {matchLabel(item.matchReason)}</span>
                        </span>
                        <span className="shrink-0 text-sm font-semibold tabular-nums">{formatPrivateCurrency(item.expense.amount)}</span>
                      </button>
                    ))}
                  </div>
                )}

                {searchItems.length > 0 && (
                  <div>
                    <p className="flex items-center justify-between px-3 py-2 text-xs font-semibold text-[#6F6B64] dark:text-[#B8B2A9]"><span>{t('globalTools.syncedGroup')}</span><span className="tabular-nums">{searchItems.length}/{searchTotal}</span></p>
                    {searchItems.map((item, itemIndex) => {
                      const index = visibleOfflineSearchItems.length + itemIndex;
                      return (
                        <button
                          id={`global-search-result-${index}`}
                          role="option"
                          aria-selected={selectedResult === index}
                          key={`${item.kind}-${item.expense.id}`}
                          type="button"
                          onMouseEnter={() => setSelectedResult(index)}
                          onClick={() => openSearchItem(item)}
                          className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left', selectedResult === index && 'bg-[#F1EFEB] dark:bg-[#292723]')}
                        >
                          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.category?.color || '#94a3b8' }} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{item.category?.name || t('dashboard.unknownCategory')}</span>
                            <span className="block truncate text-xs text-[#6F6B64] dark:text-[#B8B2A9]">{item.expense.date} · {item.expense.note || t('reports.noNote')} · {matchLabel(item.matchReason)}</span>
                          </span>
                          <span className="shrink-0 text-sm font-semibold tabular-nums">{formatPrivateCurrency(item.expense.amount)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {searchNextOffset !== null && (
                  <button type="button" disabled={searchLoading} onClick={loadMoreSearchResults} className="mt-2 w-full rounded-xl px-3 py-2.5 text-sm font-medium text-primary hover:bg-primary/5 disabled:opacity-50">
                    {searchLoading ? t('globalTools.searching') : t('globalTools.loadMore')}
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
      )}

      {alertsOpen && (
          <motion.div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-0 sm:items-stretch sm:justify-end"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
          >
            <button type="button" className="absolute inset-0" aria-label={t('globalTools.close')} onClick={closeAlerts} />
            <motion.div
              ref={alertsDialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="spending-alerts-title"
              tabIndex={-1}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              className="relative flex max-h-[85dvh] w-full max-w-md flex-col rounded-t-2xl border border-[#E6E2DC] bg-white pb-[env(safe-area-inset-bottom)] shadow-xl dark:border-[#34312D] dark:bg-[#1C1B19] sm:h-full sm:max-h-none sm:rounded-none sm:border-y-0 sm:border-r-0"
            >
              <div className="flex min-h-16 items-center justify-between border-b border-[#E6E2DC] px-5 dark:border-[#34312D]">
                <h2 id="spending-alerts-title" className="text-balance text-lg font-semibold">{t('globalTools.alerts')}</h2>
                <button type="button" onClick={closeAlerts} aria-label={t('globalTools.close')} className="flex size-10 items-center justify-center rounded-xl text-[#6F6B64] hover:bg-[#F1EFEB] dark:text-[#B8B2A9] dark:hover:bg-[#292723]"><X className="size-4" /></button>
              </div>

              <div className="flex-1 overflow-y-auto p-3">
                {!historyReady && <p role="status" className="py-6 text-center text-sm">{t('common.loading')}</p>}
                {historyReady && visibleAnomalies.length === 0 && (
                  <div className="flex min-h-48 flex-col items-center justify-center px-6 text-center">
                    <span className="mb-3 flex size-10 items-center justify-center rounded-xl bg-[#F1EFEB] text-[#6F6B64] dark:bg-[#292723] dark:text-[#B8B2A9]"><Bell className="size-4" /></span>
                    <p className="text-pretty text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('globalTools.alertsEmpty')}</p>
                  </div>
                )}
                {visibleAnomalies.map(anomaly => {
                  const category = categories.find(item => item.id === anomaly.categoryId);
                  return (
                    <div key={anomaly.fingerprint} className="mb-2 flex items-start gap-2 rounded-xl border border-[#E6E2DC] p-3 dark:border-[#34312D]">
                      <button type="button" onClick={() => openAnomaly(anomaly.expenseId, anomaly.pending)} className="flex min-w-0 flex-1 items-start gap-3 text-left">
                        <span className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-xl',
                          anomaly.severity === 'danger' ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300'
                        )}><AlertTriangle className="size-4" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-medium">{category?.name || t('dashboard.unknownCategory')}</span>
                            <span className="shrink-0 text-sm font-semibold tabular-nums">{formatPrivateCurrency(anomaly.amount)}</span>
                          </span>
                          <span className="mt-1 block text-pretty text-xs text-[#6F6B64] dark:text-[#B8B2A9]">{t('globalTools.alertDescription', { multiple: anomaly.multiple.toFixed(1), baseline: formatPrivateCurrency(anomaly.baseline) })}</span>
                          <span className="mt-1 block text-xs text-[#6F6B64] dark:text-[#B8B2A9]">{anomaly.date}{anomaly.pending ? ` · ${t('globalTools.pending')}` : ''}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={t('globalTools.dismissAlert')}
                        onClick={() => saveAlertPreferences({ ...alertPreferences, dismissed: [...alertPreferences.dismissed, anomaly.fingerprint] })}
                        className="flex size-9 shrink-0 items-center justify-center rounded-xl text-[#6F6B64] hover:bg-[#F1EFEB] dark:text-[#B8B2A9] dark:hover:bg-[#292723]"
                      ><X className="size-3.5" /></button>
                    </div>
                  );
                })}
              </div>

              {alertPreferences.dismissed.length > 0 && (
                <div className="border-t border-[#E6E2DC] p-3 dark:border-[#34312D]">
                  <button type="button" onClick={() => saveAlertPreferences({ ...alertPreferences, dismissed: [] })} className="w-full rounded-xl px-3 py-2.5 text-sm font-medium text-primary hover:bg-primary/5">{t('globalTools.restoreAlerts')}</button>
                </div>
              )}
            </motion.div>
          </motion.div>
      )}
    </div>
  );
}
