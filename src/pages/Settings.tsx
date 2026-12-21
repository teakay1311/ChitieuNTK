import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { getReadableForeground, useTheme } from '../contexts/ThemeContext';
import {
  createCategory,
  createCategorySuggestionAlias,
  commitExpenseImport,
  deleteExpense,
  deleteCategorySuggestionAlias,
  deleteCategory,
  fetchCategoryUsage,
  fetchCategorySuggestionAliases,
  fetchExpenses,
  isCategoryInUseError,
  isCategorySelectable,
  logBackendError,
  mergeCategory,
  OperationType,
  permanentlyDeleteExpenses,
  restoreExpense,
  restoreStarterCategories,
  runSystemChecks,
  type SystemCheckResult,
  type ExpenseImportPreview as ExpenseImportConflictPreview,
  subscribeToCategories,
  subscribeToDeletedExpenses,
  subscribeToProfile,
  updateCategoryState,
  updateCategorySuggestionAlias,
  updateDefaultExpenseCategory,
  updateMonthlyBudget,
  previewExpenseImport,
  getCategorySuggestionStatusV3,
  resetCategorySuggestionsV3,
} from '../lib/backend';
import { normalizeCategorySuggestionText, SUGGESTION_INTENTS, type SuggestionIntent } from '../lib/categorySuggestionV2';
import { cacheCategorySuggestionAliases, clearCategorySuggestionCache } from '../lib/categorySuggestionCache';
import { getIcon, AVAILABLE_ICONS } from '../lib/icons';
import { cn, parseAmount, parseFlexibleDate, dateToTimestamp } from '../lib/utils';
import { Check, Plus, Trash2, Download, Upload, Moon, Sun, Laptop, ShieldCheck, Palette, Wallet, Tags, Database, Archive, Eye, EyeOff } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import Papa from 'papaparse';
import { useLanguage } from '../contexts/LanguageContext';
import { usePrivacy } from '../contexts/PrivacyContext';
import { useUndo } from '../contexts/UndoContext';
import { useFeedback } from '../contexts/FeedbackContext';
import {
  DASHBOARD_VISIBILITY_EVENT,
  getDashboardVisibility,
  setDashboardBlockVisibility,
} from '../lib/dashboardPreferences';
import {
  getOfflineDrafts,
  OFFLINE_QUEUE_EVENT,
  replaceOfflineDraftCategory,
} from '../lib/offlineQueue';
import { readTabState, writeTabState } from '../lib/tabState';
import { writeDefaultExpenseCategoryPreference } from '../lib/defaultExpenseCategoryPreference';

const COLORS = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', 
  '#10b981', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', 
  '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#64748b'
];
const STARTER_CATEGORY_NAMES = ['Ăn uống', 'Di chuyển', 'Mua sắm', 'Hóa đơn', 'Giải trí', 'Khác'];

type ParsedImportRow = {
  rowNumber: number;
  amount: number;
  date: string;
  categoryName: string;
  note: string;
};

type ImportPreview = {
  valid: ParsedImportRow[];
  invalid: Array<{ rowNumber: number; reason: string }>;
  fileName: string;
  contentHash: string;
  operationId: string;
  rows: Array<ParsedImportRow & { timestamp: number; rowFingerprint: string }>;
  conflicts: ExpenseImportConflictPreview | null;
};

const normalizeImportText = (value: string) => value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');

const createImportRowFingerprint = (row: ParsedImportRow) => [
  row.date,
  row.amount,
  normalizeImportText(row.categoryName),
  normalizeImportText(row.note),
].join('\u001f');

const hashCsvFile = async (file: File) => {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
};

type SettingsSection = 'appearance' | 'finance' | 'categories' | 'data' | 'trash' | 'system';

const getSettingsTabState = (userId: string | undefined) => {
  const defaults = {
    activeSection: 'appearance' as SettingsSection,
    monthlyBudget: '',
    budgetDirty: false,
    showAdd: false,
    newName: '',
    newIcon: AVAILABLE_ICONS[0],
    newColor: COLORS[0],
  };
  const saved = readTabState(userId, 'settings', defaults);
  const sections: SettingsSection[] = ['appearance', 'finance', 'categories', 'data', 'trash', 'system'];

  return {
    activeSection: sections.includes(saved.activeSection as SettingsSection) ? saved.activeSection : defaults.activeSection,
    monthlyBudget: typeof saved.monthlyBudget === 'string' ? saved.monthlyBudget : '',
    budgetDirty: saved.budgetDirty === true,
    showAdd: saved.showAdd === true,
    newName: typeof saved.newName === 'string' ? saved.newName : '',
    newIcon: typeof saved.newIcon === 'string' && AVAILABLE_ICONS.includes(saved.newIcon) ? saved.newIcon : defaults.newIcon,
    newColor: typeof saved.newColor === 'string' && COLORS.includes(saved.newColor) ? saved.newColor : defaults.newColor,
  };
};

export function Settings() {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const { formatPrivateCurrency } = usePrivacy();
  const { registerUndo } = useUndo();
  const { notify } = useFeedback();
  const { theme, setTheme, accentColor, setAccentColor } = useTheme();
  const restoredTabState = useMemo(() => getSettingsTabState(user?.id), [user?.id]);
  const [categories, setCategories] = useState<any[]>([]);
  const [deletedExpenses, setDeletedExpenses] = useState<any[]>([]);
  const [categoryUsage, setCategoryUsage] = useState<Record<string, number>>({});
  const [categoryBusyId, setCategoryBusyId] = useState('');
  const [mergeTargets, setMergeTargets] = useState<Record<string, string>>({});
  const [insightsEnabled, setInsightsEnabledState] = useState(true);
  const [monthlyBudget, setMonthlyBudget] = useState(restoredTabState.monthlyBudget);
  const [budgetDirty, setBudgetDirty] = useState(restoredTabState.budgetDirty);
  const [savingBudget, setSavingBudget] = useState(false);
  const [showSavedToast, setShowSavedToast] = useState(false);
  const [savedDefaultCategoryId, setSavedDefaultCategoryId] = useState<string | null>(null);
  const [defaultCategoryDraftId, setDefaultCategoryDraftId] = useState<string | null>(null);
  const [defaultCategoryDirty, setDefaultCategoryDirty] = useState(false);
  const [savingDefaultCategory, setSavingDefaultCategory] = useState(false);
  const [defaultCategoryMessage, setDefaultCategoryMessage] = useState('');
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  
  const [showAdd, setShowAdd] = useState(restoredTabState.showAdd);
  const [newName, setNewName] = useState(restoredTabState.newName);
  const [newIcon, setNewIcon] = useState(restoredTabState.newIcon);
  const [newColor, setNewColor] = useState(restoredTabState.newColor);
  const [submitting, setSubmitting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [showImportConflict, setShowImportConflict] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const [systemChecks, setSystemChecks] = useState<SystemCheckResult[]>([]);
  const [checkingSystem, setCheckingSystem] = useState(false);
  const [restoringStarterCategories, setRestoringStarterCategories] = useState(false);
  const [starterRestoreMessage, setStarterRestoreMessage] = useState('');
  const [trashBusy, setTrashBusy] = useState(false);
  const [activeSection, setActiveSection] = useState<SettingsSection>(restoredTabState.activeSection);
  const [suggestionProfile, setSuggestionProfile] = useState<any | null>(null);
  const [suggestionAliases, setSuggestionAliases] = useState<any[]>([]);
  const [aliasPhrase, setAliasPhrase] = useState('');
  const [aliasCategoryId, setAliasCategoryId] = useState('');
  const [editingAliasId, setEditingAliasId] = useState('');
  const [suggestionBusy, setSuggestionBusy] = useState(false);
  const [suggestionV3Enabled, setSuggestionV3Enabled] = useState(false);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const budgetDirtyRef = useRef(budgetDirty);
  const defaultCategoryDirtyRef = useRef(defaultCategoryDirty);
  const settingsSections = [
    { id: 'appearance' as SettingsSection, label: t('settings.appearance'), icon: Palette },
    { id: 'finance' as SettingsSection, label: t('settings.finance'), icon: Wallet },
    { id: 'categories' as SettingsSection, label: t('settings.categories'), icon: Tags },
    { id: 'data' as SettingsSection, label: t('settings.data'), icon: Database },
    { id: 'trash' as SettingsSection, label: t('settings.trash'), icon: Archive },
    { id: 'system' as SettingsSection, label: t('settings.systemCheck'), icon: ShieldCheck },
  ];

  const activeCategories = useMemo(() => categories.filter(isCategorySelectable), [categories]);
  const categorySuggestionsV2Enabled = suggestionV3Enabled;

  useEffect(() => {
    setProfileLoaded(false);
    setCategoriesLoaded(false);
    setSavedDefaultCategoryId(null);
    setDefaultCategoryDraftId(null);
    defaultCategoryDirtyRef.current = false;
    setDefaultCategoryDirty(false);
    setDefaultCategoryMessage('');
  }, [user?.id]);

  useEffect(() => {
    budgetDirtyRef.current = budgetDirty;
  }, [budgetDirty]);

  useEffect(() => {
    defaultCategoryDirtyRef.current = defaultCategoryDirty;
  }, [defaultCategoryDirty]);

  useEffect(() => {
    writeTabState(user?.id, 'settings', {
      activeSection,
      monthlyBudget,
      budgetDirty,
      showAdd,
      newName,
      newIcon,
      newColor,
    });
  }, [activeSection, budgetDirty, monthlyBudget, newColor, newIcon, newName, showAdd, user?.id]);

  const formatNumber = (val: string) => {
    const numericValue = val.replace(/[^0-9]/g, '');
    if (!numericValue) return '';
    return parseInt(numericValue).toLocaleString('vi-VN');
  };

  const refreshCategoryUsage = useCallback(async () => {
    if (!user) {
      setCategoryUsage({});
      return;
    }
    try {
      const counts = await fetchCategoryUsage(user.id);
      const knownDraftIds = new Set<string>();
      getOfflineDrafts(user.id).forEach(item => {
        if (knownDraftIds.has(item.id)) return;
        knownDraftIds.add(item.id);
        if (!item.categoryId) return;
        counts[item.categoryId] = (counts[item.categoryId] || 0) + 1;
      });
      setCategoryUsage(counts);
    } catch (error) {
      logBackendError(error, OperationType.GET, `users/${user.id}/expenses (category usage)`);
    }
  }, [user]);

  const handleToggleInsights = () => {
    if (!user) return;
    const next = !insightsEnabled;
    setInsightsEnabledState(next);
    setDashboardBlockVisibility(user.id, 'personalInsights', next);
  };

  useEffect(() => {
    if (!user) return;
    const updatePreference = () => setInsightsEnabledState(getDashboardVisibility(user.id).personalInsights);
    updatePreference();
    window.addEventListener(DASHBOARD_VISIBILITY_EVENT, updatePreference);
    window.addEventListener('storage', updatePreference);
    return () => {
      window.removeEventListener(DASHBOARD_VISIBILITY_EVENT, updatePreference);
      window.removeEventListener('storage', updatePreference);
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;
    
    const userUnsub = subscribeToProfile(user.id, (profile) => {
      setSuggestionProfile(profile);
      if (profile?.monthlyBudget !== undefined && !budgetDirtyRef.current) {
        setMonthlyBudget(formatNumber(profile.monthlyBudget.toString()));
      }
      const nextDefaultCategoryId = profile?.defaultExpenseCategoryId || null;
      writeDefaultExpenseCategoryPreference(user.id, nextDefaultCategoryId, profile?.updatedAt);
      setSavedDefaultCategoryId(nextDefaultCategoryId);
      if (!defaultCategoryDirtyRef.current) {
        setDefaultCategoryDraftId(nextDefaultCategoryId);
      }
      setProfileLoaded(true);
    }, (error) => {
      setProfileLoaded(true);
      logBackendError(error, OperationType.GET, `users/${user.id}`);
    });

    const unsubCats = subscribeToCategories(user.id, (items) => {
      setCategories(items);
      setCategoriesLoaded(true);
    }, (error) => logBackendError(error, OperationType.GET, `users/${user.id}/categories`));

    const unsubTrash = subscribeToDeletedExpenses(user.id, (items) => {
      setDeletedExpenses(items);
      void refreshCategoryUsage();
    }, (error) => logBackendError(error, OperationType.GET, `users/${user.id}/expenses/trash`));
    const refreshOfflineUsage = () => {
      void refreshCategoryUsage();
    };
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshOfflineUsage);
    window.addEventListener('storage', refreshOfflineUsage);
    
    return () => {
      userUnsub();
      unsubCats();
      unsubTrash();
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshOfflineUsage);
      window.removeEventListener('storage', refreshOfflineUsage);
    };
  }, [refreshCategoryUsage, user]);

  useEffect(() => {
    if (!categoriesLoaded || !defaultCategoryDraftId) return;
    if (activeCategories.some(category => category.id === defaultCategoryDraftId)) return;
    setSavedDefaultCategoryId(null);
    setDefaultCategoryDraftId(null);
    defaultCategoryDirtyRef.current = false;
    setDefaultCategoryDirty(false);
    setDefaultCategoryMessage(t('settings.defaultCategoryUnavailable'));
  }, [activeCategories, categoriesLoaded, defaultCategoryDraftId, t]);

  useEffect(() => {
    if (!user) {
      setSuggestionV3Enabled(false);
      return;
    }
    let active = true;
    void getCategorySuggestionStatusV3().then((status) => {
      if (active) setSuggestionV3Enabled(status.enabled);
    }).catch((error) => {
      if (active) setSuggestionV3Enabled(false);
      logBackendError(error, OperationType.GET, `users/${user.id}/category-suggestions-v3/status`);
    });
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    if (!user || !categorySuggestionsV2Enabled) {
      setSuggestionAliases([]);
      return;
    }

    let active = true;
    void fetchCategorySuggestionAliases(user.id)
      .then((items) => {
        if (active) {
          setSuggestionAliases(items);
          cacheCategorySuggestionAliases(user.id, items);
        }
      })
      .catch((error) => {
        if (active) logBackendError(error, OperationType.GET, `users/${user.id}/category-suggestion-aliases`);
      });

    return () => {
      active = false;
    };
  }, [categorySuggestionsV2Enabled, user]);

  const handleUpdateBudget = async () => {
    if (!user) return;
    setSavingBudget(true);
    try {
      const val = parseFloat(monthlyBudget.replace(/\./g, ''));
      const finalVal = isNaN(val) ? 0 : val;
      await updateMonthlyBudget(user.id, finalVal);
      setMonthlyBudget(formatNumber(finalVal.toString()));
      budgetDirtyRef.current = false;
      setBudgetDirty(false);
      setShowSavedToast(true);
      setTimeout(() => setShowSavedToast(false), 3000);
    } catch (error) {
      notify(t('common.error'), 'error');
       logBackendError(error, OperationType.UPDATE, `users/${user.id}`);
    } finally {
      setSavingBudget(false);
    }
  };

  const handleUpdateDefaultCategory = async () => {
    if (!user || savingDefaultCategory) return;
    setSavingDefaultCategory(true);
    setDefaultCategoryMessage('');
    try {
      await updateDefaultExpenseCategory(user.id, defaultCategoryDraftId);
      setSavedDefaultCategoryId(defaultCategoryDraftId);
      defaultCategoryDirtyRef.current = false;
      setDefaultCategoryDirty(false);
      setDefaultCategoryMessage(t('settings.defaultCategorySaved'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('DEFAULT_CATEGORY_NOT_SELECTABLE')) {
        setSavedDefaultCategoryId(null);
        setDefaultCategoryDraftId(null);
        defaultCategoryDirtyRef.current = false;
        setDefaultCategoryDirty(false);
        setDefaultCategoryMessage(t('settings.defaultCategoryUnavailable'));
      } else {
        setDefaultCategoryMessage(t('settings.defaultCategorySaveError'));
      }
      logBackendError(error, OperationType.UPDATE, `users/${user.id}/default-expense-category`);
    } finally {
      setSavingDefaultCategory(false);
    }
  };

  const handleExportCSV = async () => {
    if (!user) return;
    try {
      const expenses = await fetchExpenses(user.id);
      
      const data = expenses.map(item => {
        const cat = categories.find(c => c.id === item.categoryId);
        return {
          [t('settings.csvHeaderDate')]: item.date,
          [t('settings.csvHeaderAmount')]: item.amount,
          [t('settings.csvHeaderCategory')]: cat ? cat.name : t('dashboard.unknownCategory'),
          [t('settings.csvHeaderNote')]: item.note || ''
        };
      });
      
      const csv = Papa.unparse(data, { escapeFormulae: true });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `chi_tieu_ntk_export_${new Date().getTime()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      notify(t('common.error'), 'error');
       logBackendError(error, OperationType.GET, `users/${user.id}/expenses`);
    }
  };

  const parseCsvRows = (rows: any[]) => {
    const valid: ParsedImportRow[] = [];
    const invalid: Array<{ rowNumber: number; reason: string }> = [];
    const headers = {
      date: t('settings.csvHeaderDate'),
      amount: t('settings.csvHeaderAmount'),
      category: t('settings.csvHeaderCategory'),
      note: t('settings.csvHeaderNote')
    };
    const pickCsvValue = (row: any, keys: string[], allowEmpty = false) => {
      for (const key of keys) {
        const value = row[key];
        if (value === undefined || value === null) continue;
        if (allowEmpty || String(value).trim() !== '') return value;
      }
      return undefined;
    };
    const dateHeaders = [headers.date, 'Ngày', 'Ngay', 'Date', 'date'];
    const amountHeaders = [headers.amount, 'Số tiền', 'So tien', 'SoTien', 'Amount', 'amount'];
    const categoryHeaders = [headers.category, 'Danh mục', 'Danh muc', 'DanhMuc', 'Category', 'category'];
    const noteHeaders = [headers.note, 'Ghi chú', 'Ghi chu', 'GhiChu', 'Note', 'note'];

    rows.forEach((row, index) => {
      const rowNumber = index + 2;
      const dateStr = pickCsvValue(row, dateHeaders);
      const sumStr = pickCsvValue(row, amountHeaders);
      const categoryName = pickCsvValue(row, categoryHeaders) || t('dashboard.unknownCategory');
      const note = pickCsvValue(row, noteHeaders, true) || '';

      if (!dateStr || !sumStr) {
        invalid.push({ rowNumber, reason: t('settings.importMissingRequired') });
        return;
      }

      const date = parseFlexibleDate(String(dateStr));
      if (!date) {
        invalid.push({ rowNumber, reason: t('settings.importInvalidDate') });
        return;
      }

      const amount = parseAmount(String(sumStr));
      if (amount <= 0) {
        invalid.push({ rowNumber, reason: t('settings.importInvalidAmount') });
        return;
      }

      valid.push({
        rowNumber,
        amount,
        date,
        categoryName: String(categoryName).trim() || t('dashboard.unknownCategory'),
        note: String(note).trim(),
      });
    });

    return { valid, invalid };
  };

  const handleImportCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    
    setImporting(true);
    setImportPreview(null);
    setShowImportConflict(false);
    setImportMessage('');
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        void (async () => {
          try {
            const parsed = parseCsvRows(results.data as any[]);
            const rows = parsed.valid.map(row => ({
              ...row,
              timestamp: dateToTimestamp(row.date, '12:00:00'),
              rowFingerprint: createImportRowFingerprint(row),
            }));
            const contentHash = await hashCsvFile(file);
            const conflicts = rows.length > 0 ? await previewExpenseImport(contentHash, rows) : null;
            setImportPreview({
              ...parsed,
              fileName: file.name,
              contentHash,
              operationId: crypto.randomUUID(),
              rows,
              conflicts,
            });
          } catch (error) {
            console.error('Failed to preview CSV import:', error);
            setImportMessage(t('settings.importError'));
          } finally {
            setImporting(false);
          }
        })();
      },
      error: (error) => {
        setImportMessage(`${t('settings.importReadError')}: ${error.message}`);
        setImporting(false);
      }
    });
  };

  const handleConfirmImport = async (resolution?: 'import_all' | 'skip_duplicates') => {
    if (!user || !importPreview || importPreview.valid.length === 0) return;

    if (importPreview.conflicts?.requiresConfirmation && !resolution) {
      setShowImportConflict(true);
      return;
    }

    setImporting(true);
    try {
      const result = await commitExpenseImport(
        importPreview.operationId,
        importPreview.contentHash,
        importPreview.fileName,
        importPreview.rows,
        resolution || 'import_all'
      );
      setImportMessage(t('settings.importResult', {
        count: result.insertedCount,
        skipped: importPreview.invalid.length + result.skippedCount,
      }));
      setImportPreview(null);
      setShowImportConflict(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (error) {
      console.error(error);
      setImportMessage(t('settings.importError'));
    } finally {
      setImporting(false);
    }
  };

  const handleCancelImport = () => {
    setImportPreview(null);
    setShowImportConflict(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleRunSystemChecks = async () => {
    if (!user) return;

    setCheckingSystem(true);
    try {
      const results = await runSystemChecks(user.id);
      setSystemChecks(results);
    } finally {
      setCheckingSystem(false);
    }
  };

  const handleRestoreStarterCategories = async () => {
    if (!user) return;
    const existingNames = new Set(categories.map(category => normalizeImportText(String(category.name || ''))));
    const missing = STARTER_CATEGORY_NAMES.filter(name => !existingNames.has(normalizeImportText(name)));
    if (missing.length === 0) {
      setStarterRestoreMessage(t('settings.starterCategoriesComplete'));
      return;
    }
    if (!confirm(t('settings.restoreStarterCategoriesConfirm', { categories: missing.join(', ') }))) return;

    setRestoringStarterCategories(true);
    try {
      const inserted = await restoreStarterCategories();
      setStarterRestoreMessage(t('settings.restoreStarterCategoriesResult', { count: inserted }));
    } catch (error) {
      notify(t('common.error'), 'error');
      logBackendError(error, OperationType.CREATE, `users/${user.id}/categories/starter`);
      setStarterRestoreMessage(t('common.error'));
    } finally {
      setRestoringStarterCategories(false);
    }
  };

  const closeAddCategory = useCallback(() => {
    setShowAdd(false);
    setNewName('');
    setNewIcon(AVAILABLE_ICONS[0]);
    setNewColor(COLORS[0]);
  }, []);

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newName.trim()) return;

    setSubmitting(true);
    try {
      await createCategory(user.id, {
        name: newName.trim(),
        icon: newIcon,
        color: newColor,
      });
      closeAddCategory();
    } catch (error) {
      notify(t('common.error'), 'error');
      logBackendError(error, OperationType.CREATE, `users/${user.id}/categories`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCategory = async (category: any) => {
    if (!user) return;
    const usageCount = categoryUsage[category.id] || 0;
    if (usageCount > 0) {
      notify(t('settings.deleteCategoryBlocked', { count: usageCount }), 'error');
      return;
    }

    if (confirm(t('settings.deleteCategoryConfirm'))) {
      setCategoryBusyId(category.id);
      try {
        await deleteCategory(user.id, category.id);
        setCategories((current) => current.filter((item) => item.id !== category.id));
        setCategoryUsage((current) => {
          const next = { ...current };
          delete next[category.id];
          return next;
        });
      } catch (error) {
        if (isCategoryInUseError(error)) {
          setCategoryUsage((current) => ({ ...current, [category.id]: error.count }));
          notify(t('settings.deleteCategoryBlocked', { count: error.count }), 'error');
        } else {
          notify((error as { code?: string })?.code === '23503' ? t('settings.categoryLinked') : t('common.error'), 'error');
          logBackendError(error, OperationType.DELETE, `users/${user.id}/categories/${category.id}`);
        }
      } finally {
        setCategoryBusyId('');
      }
    }
  };

  const handleToggleCategoryHidden = async (category: any) => {
    if (!user) return;
    setCategoryBusyId(category.id);
    try {
      await updateCategoryState(user.id, category.id, { hidden: !category.hiddenAt });
    } catch (error) {
      notify(t('common.error'), 'error');
      logBackendError(error, OperationType.UPDATE, `users/${user.id}/categories/${category.id}`);
    } finally {
      setCategoryBusyId('');
    }
  };

  const handleToggleCategoryArchived = async (category: any) => {
    if (!user) return;
    setCategoryBusyId(category.id);
    try {
      await updateCategoryState(user.id, category.id, { archived: !category.archivedAt });
    } catch (error) {
      notify(t('common.error'), 'error');
      logBackendError(error, OperationType.UPDATE, `users/${user.id}/categories/${category.id}`);
    } finally {
      setCategoryBusyId('');
    }
  };

  const handleMergeCategory = async (category: any) => {
    if (!user) return;
    const targetId = mergeTargets[category.id];
    const target = categories.find(item => item.id === targetId);
    if (!target || target.id === category.id) return;

    const usageCount = categoryUsage[category.id] || 0;
    if (!confirm(t('settings.mergeCategoryConfirm', { source: category.name, target: target.name, count: usageCount }))) return;

    setCategoryBusyId(category.id);
    try {
      await mergeCategory(user.id, category.id, target.id);
      replaceOfflineDraftCategory(user.id, category.id, target.id);
      setMergeTargets((current) => ({ ...current, [category.id]: '' }));
      await refreshCategoryUsage();
    } catch (error) {
      notify(t('common.error'), 'error');
      logBackendError(error, OperationType.UPDATE, `users/${user.id}/categories/${category.id}/merge`);
    } finally {
      setCategoryBusyId('');
    }
  };

  const clearAliasEditor = () => {
    setAliasPhrase('');
    setAliasCategoryId('');
    setEditingAliasId('');
  };

  const handleSetSuggestionIntent = async (category: any, value: string) => {
    if (!user || !isCategorySelectable(category)) return;
    setCategoryBusyId(category.id);
    try {
      await updateCategoryState(user.id, category.id, {
        suggestionIntent: value ? value as SuggestionIntent : null,
      });
    } catch (error) {
      notify(t('settings.suggestionIntentConflict'), 'error');
      logBackendError(error, OperationType.UPDATE, `users/${user.id}/categories/${category.id}/suggestion-intent`);
    } finally {
      setCategoryBusyId('');
    }
  };

  const handleSaveSuggestionAlias = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || !aliasCategoryId || !aliasPhrase.trim()) return;

    setSuggestionBusy(true);
    try {
      const input = { categoryId: aliasCategoryId, phrase: aliasPhrase.trim() };
      const saved = editingAliasId
        ? await updateCategorySuggestionAlias(user.id, editingAliasId, input)
        : await createCategorySuggestionAlias(user.id, input);
      setSuggestionAliases((current) => editingAliasId
        ? current.map((alias) => alias.id === editingAliasId ? saved : alias)
        : [...current, saved]);
      cacheCategorySuggestionAliases(user.id, editingAliasId
        ? suggestionAliases.map((alias) => alias.id === editingAliasId ? saved : alias)
        : [...suggestionAliases, saved]);
      clearAliasEditor();
    } catch (error) {
      notify(t('settings.suggestionAliasError'), 'error');
      logBackendError(error, OperationType.WRITE, `users/${user.id}/category-suggestion-aliases`);
    } finally {
      setSuggestionBusy(false);
    }
  };

  const handleEditSuggestionAlias = (alias: any) => {
    setEditingAliasId(alias.id);
    setAliasPhrase(alias.phrase);
    setAliasCategoryId(alias.categoryId);
  };

  const handleDeleteSuggestionAlias = async (alias: any) => {
    if (!user || !confirm(t('settings.suggestionAliasDeleteConfirm'))) return;
    setSuggestionBusy(true);
    try {
      await deleteCategorySuggestionAlias(user.id, alias.id);
      setSuggestionAliases((current) => current.filter((item) => item.id !== alias.id));
      cacheCategorySuggestionAliases(user.id, suggestionAliases.filter((item) => item.id !== alias.id));
      if (editingAliasId === alias.id) clearAliasEditor();
    } catch (error) {
      notify(t('settings.suggestionAliasError'), 'error');
      logBackendError(error, OperationType.DELETE, `users/${user.id}/category-suggestion-aliases/${alias.id}`);
    } finally {
      setSuggestionBusy(false);
    }
  };

  const handleResetSuggestionLearning = async () => {
    if (!user || !confirm(t('settings.suggestionResetConfirm'))) return;
    setSuggestionBusy(true);
    try {
      await resetCategorySuggestionsV3();
      clearCategorySuggestionCache(user.id);
      notify(t('settings.suggestionResetSuccess'), 'success');
    } catch (error) {
      notify(t('settings.suggestionAliasError'), 'error');
      logBackendError(error, OperationType.WRITE, `users/${user.id}/category-suggestions-v3/reset`);
    } finally {
      setSuggestionBusy(false);
    }
  };

  const handleRestoreExpense = async (expense: any) => {
    if (!user || trashBusy) return;
    const previousDeletedExpenses = deletedExpenses;
    setTrashBusy(true);
    setDeletedExpenses((current) => current.filter(item => item.id !== expense.id));
    try {
      await restoreExpense(user.id, expense.id);
      registerUndo({
        label: t('undo.restoredExpense'),
        undo: async () => {
          await deleteExpense(user.id, expense.id);
        },
      });
    } catch (error) {
      notify(t('common.error'), 'error');
      setDeletedExpenses(previousDeletedExpenses);
      logBackendError(error, OperationType.UPDATE, `users/${user.id}/expenses/${expense.id}`);
    } finally {
      setTrashBusy(false);
    }
  };

  const deleteFromTrash = async (ids: string[]) => {
    if (!user) return;
    setTrashBusy(true);
    try {
      await permanentlyDeleteExpenses(user.id, ids);
    } catch (error) {
      notify(t('settings.trashDeleteError'), 'error');
      logBackendError(error, OperationType.DELETE, `users/${user.id}/expenses/trash`);
    } finally {
      try {
        setDeletedExpenses(await fetchExpenses(user.id, { deleted: 'deleted' }));
        await refreshCategoryUsage();
      } catch (error) {
        notify(t('common.loadError'), 'error');
        logBackendError(error, OperationType.GET, `users/${user.id}/expenses/trash`);
      } finally {
        setTrashBusy(false);
      }
    }
  };

  const handlePermanentDeleteExpense = async (expense: { id: string }) => {
    if (!user || trashBusy || !confirm(t('settings.deleteForeverConfirm'))) return;
    await deleteFromTrash([expense.id]);
  };

  const handleEmptyTrash = async () => {
    if (!user || trashBusy || deletedExpenses.length === 0 || !confirm(t('settings.emptyTrashConfirm'))) return;
    await deleteFromTrash(deletedExpenses.map(item => item.id));
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-12 sm:space-y-6">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-balance text-2xl font-semibold sm:text-3xl">{t('settings.title')}</h1>
          <p className="mt-1 text-pretty text-sm text-[#6F6B64] dark:text-[#B8B2A9]">{t('settings.subtitle')}</p>
        </div>
      </div>

      <div className="sticky top-[65px] z-30 -mx-4 border-y border-[#E6E2DC] bg-[#F7F6F3] px-4 py-3 dark:border-[#34312D] dark:bg-[#151412] lg:static lg:mx-0 lg:rounded-2xl lg:border lg:bg-white lg:shadow-sm lg:dark:bg-[#1C1B19]">
        <div role="group" aria-label={t('settings.title')} className="flex gap-2 overflow-x-auto hide-scrollbar">
          {settingsSections.map(section => {
            const Icon = section.icon;
            const isActive = activeSection === section.id;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => setActiveSection(section.id)}
                aria-pressed={isActive}
                className={cn(
                  "flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium",
                  isActive
                    ? "bg-[#ECE9E4] text-[#1F1E1B] dark:bg-[#292723] dark:text-white"
                    : "text-[#6F6B64] hover:bg-[#F1EFEB] hover:text-[#1F1E1B] dark:text-[#B8B2A9] dark:hover:bg-[#292723] dark:hover:text-white"
                )}
              >
                <Icon className="h-4 w-4" />
                <span>{section.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      
      {activeSection === 'appearance' && (
      <div className="space-y-8 rounded-2xl border border-[#E6E2DC] bg-white p-5 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-8">
        <section className="space-y-6">
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.appearance')}</h2>
          </div>
          
          <div className="space-y-4">
            <p className="text-sm font-bold uppercase tracking-wider text-gray-400 dark:text-gray-200">{t('settings.themeLabel')}</p>
            <div role="group" aria-label={t('settings.themeLabel')} className="grid grid-cols-1 min-[420px]:grid-cols-3 bg-gray-100 dark:bg-gray-900/50 p-1.5 rounded-2xl w-full sm:w-fit border border-gray-200 dark:border-gray-700">
              <button
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                className={cn(
                   "flex items-center justify-center space-x-2 px-4 sm:px-6 py-2.5 text-sm font-bold rounded-xl transition-all",
                   theme === 'light' ? "bg-white dark:bg-gray-800 text-primary shadow-sm" : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
                )}
              >
                <Sun className="w-4 h-4" />
                <span>{t('settings.light')}</span>
              </button>
              <button
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={cn(
                   "flex items-center justify-center space-x-2 px-4 sm:px-6 py-2.5 text-sm font-bold rounded-xl transition-all",
                   theme === 'dark' ? "bg-white dark:bg-gray-800 text-primary shadow-sm" : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
                )}
              >
                <Moon className="w-4 h-4" />
                <span>{t('settings.dark')}</span>
              </button>
              <button
                onClick={() => setTheme('system')}
                aria-pressed={theme === 'system'}
                className={cn(
                   "flex items-center justify-center space-x-2 px-4 sm:px-6 py-2.5 text-sm font-bold rounded-xl transition-all",
                   theme === 'system' ? "bg-white dark:bg-gray-800 text-primary shadow-sm" : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
                )}
              >
                <Laptop className="w-4 h-4" />
                <span>{t('settings.system')}</span>
              </button>
            </div>
          </div>

          <div className="space-y-4">
            <p className="text-sm font-bold uppercase tracking-wider text-gray-400 dark:text-gray-200">{t('settings.accentColor')}</p>
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-9 lg:grid-cols-10 gap-3">
               {COLORS.map(color => (
                 <button
                   key={color}
                   type="button"
                   onClick={() => setAccentColor(color)}
                   aria-label={`${t('settings.accentColor')}: ${color}`}
                   aria-pressed={accentColor === color}
                   className={cn(
                     "w-10 h-10 rounded-xl flex justify-center items-center transition-all hover:scale-110 shadow-sm",
                     accentColor === color ? "ring-4 ring-primary/20 scale-110" : "opacity-80 hover:opacity-100"
                   )}
                   style={{ backgroundColor: color }}
                 >
                   {accentColor === color && <Check className="w-5 h-5" style={{ color: 'var(--accent-foreground)' }} />}
                 </button>
               ))}
               <div className="relative w-10 h-10 rounded-xl overflow-hidden border-2 border-dashed border-gray-200 dark:border-gray-700 group focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 dark:focus-within:ring-offset-[#1C1B19]">
                  <input 
                    type="color" 
                    aria-label={t('settings.accentColor')}
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none text-gray-400 group-hover:text-primary">
                    <Plus className="w-5 h-5" />
                  </div>
               </div>
            </div>
            <p className="text-xs text-gray-500 font-medium">{t('settings.accentColorSubtitle')}</p>
          </div>
        </section>

      </div>
      )}

      {activeSection === 'finance' && (
      <div className="space-y-8 rounded-2xl border border-[#E6E2DC] bg-white p-5 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-8">
        <section className="space-y-6">
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.finance')}</h2>
          </div>
          
          <div className="space-y-4 relative">
            <label htmlFor="settings-monthly-budget" className="block text-sm font-bold uppercase tracking-wider text-gray-400 dark:text-gray-200">{t('settings.monthlyBudgetLabel')}</label>
            <div className="flex flex-col sm:flex-row gap-3 min-w-0">
              <input
                id="settings-monthly-budget"
                type="text"
                inputMode="numeric"
                value={monthlyBudget}
                onChange={(e) => {
                  budgetDirtyRef.current = true;
                  setMonthlyBudget(formatNumber(e.target.value));
                  setBudgetDirty(true);
                }}
                className="w-full min-w-0 flex-1 px-5 py-4 bg-gray-100 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 rounded-2xl focus:ring-2 focus:ring-primary outline-none font-bold text-lg"
                placeholder={t('settings.monthlyBudgetPlaceholder')}
              />
              <button 
                type="button"
                onClick={handleUpdateBudget}
                disabled={savingBudget}
                className="w-full shrink-0 rounded-xl bg-primary px-8 py-4 font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 sm:w-auto"
              >
                {savingBudget ? t('settings.saving') : t('settings.save')}
              </button>
            </div>

            <AnimatePresence>
              {showSavedToast && (
                <motion.div
                  role="status"
                  aria-live="polite"
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  className="absolute -top-12 left-1/2 -translate-x-1/2 bg-emerald-500 text-white px-4 py-2 rounded-xl text-xs font-black shadow-lg shadow-emerald-500/20 z-10 flex items-center space-x-2 whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{t('settings.budgetSaved')}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="rounded-3xl border border-gray-200 bg-white/60 p-4 dark:border-gray-700 dark:bg-gray-900/50">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1">
                <label htmlFor="settings-default-expense-category" className="block text-sm font-black text-gray-900 dark:text-white">
                  {t('settings.defaultCategoryLabel')}
                </label>
                <p className="mt-1 text-xs font-bold text-gray-500 dark:text-gray-300">
                  {t('settings.defaultCategoryDescription')}
                </p>
                <select
                  id="settings-default-expense-category"
                  value={defaultCategoryDraftId || ''}
                  disabled={!profileLoaded || !categoriesLoaded || savingDefaultCategory}
                  onChange={(event) => {
                    defaultCategoryDirtyRef.current = true;
                    setDefaultCategoryDirty(true);
                    setDefaultCategoryDraftId(event.target.value || null);
                    setDefaultCategoryMessage('');
                  }}
                  className="mt-3 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-700 dark:bg-gray-950/50 dark:text-white"
                >
                  <option value="">{t('settings.defaultCategoryNone')}</option>
                  {activeCategories.map(category => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => void handleUpdateDefaultCategory()}
                disabled={!profileLoaded || !categoriesLoaded || savingDefaultCategory || !defaultCategoryDirty || defaultCategoryDraftId === savedDefaultCategoryId}
                className="w-full shrink-0 rounded-xl bg-primary px-6 py-3 text-sm font-black text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {savingDefaultCategory ? t('settings.saving') : t('settings.save')}
              </button>
            </div>
            {defaultCategoryMessage && (
              <p role="status" aria-live="polite" className="mt-3 text-xs font-bold text-gray-600 dark:text-gray-300">
                {defaultCategoryMessage}
              </p>
            )}
          </div>

          <div className="rounded-3xl border border-gray-200 bg-white/60 p-4 dark:border-gray-700 dark:bg-gray-900/50">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-black text-gray-900 dark:text-white">{t('settings.insightsToggle')}</p>
                <p className="mt-1 text-xs font-bold text-gray-500 dark:text-gray-300">{t('settings.insightsToggleDesc')}</p>
              </div>
              <button
                type="button"
                onClick={handleToggleInsights}
                aria-label={t('settings.insightsToggle')}
                className={cn(
                  "relative h-8 w-14 rounded-full transition-colors",
                  insightsEnabled ? "bg-primary" : "bg-gray-300 dark:bg-gray-700"
                )}
                aria-pressed={insightsEnabled}
              >
                <span className={cn(
                  "absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow transition-transform",
                  insightsEnabled && "translate-x-6"
                )} />
              </button>
            </div>
          </div>
        </section>
      </div>
      )}

      {activeSection === 'categories' && (
      <div className="space-y-6 rounded-2xl border border-[#E6E2DC] bg-white p-5 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-8">
           <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
           <div className="flex items-center space-x-2">
             <div className="w-1.5 h-6 bg-primary rounded-full" />
             <h2 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.categories')}</h2>
           </div>
           {!showAdd && (
             <button 
               onClick={() => setShowAdd(true)}
               className="flex items-center text-sm font-black text-primary hover:underline uppercase tracking-wider"
             >
               <Plus className="w-4 h-4 mr-1" />
               {t('settings.addNewCategory')}
             </button>
           )}
         </div>

         {showAdd && (
           <form onSubmit={handleAddCategory} className="mb-8 rounded-2xl border border-dashed border-primary/30 bg-primary/5 p-5 sm:p-6">
             <div className="space-y-6">
                <div>
                  <label htmlFor="settings-category-name" className="block text-sm font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-wider">{t('settings.categoryName')}</label>
                  <input
                    id="settings-category-name"
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="block w-full px-4 py-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 rounded-2xl focus:ring-2 focus:ring-primary outline-none font-bold"
                    maxLength={30}
                  />
                </div>
                
                <div>
                  <p className="block text-sm font-bold text-gray-400 dark:text-gray-200 mb-3 uppercase tracking-wider">{t('settings.icon')}</p>
                  <div role="group" aria-label={t('settings.icon')} className="grid grid-cols-5 xs:grid-cols-7 gap-2">
                     {AVAILABLE_ICONS.map(iconName => (
                       <button
                         key={iconName}
                         type="button"
                         onClick={() => setNewIcon(iconName)}
                         aria-label={`${t('settings.icon')}: ${iconName}`}
                         aria-pressed={newIcon === iconName}
                         className={cn(
                           "p-3 rounded-xl flex justify-center items-center transition-all",
                           newIcon === iconName ? "bg-primary text-primary-foreground" : "bg-white dark:bg-gray-800 text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700"
                         )}
                       >
                         {getIcon(iconName, 20)}
                       </button>
                     ))}
                  </div>
                </div>

                <div>
                  <p className="block text-sm font-bold text-gray-400 dark:text-gray-200 mb-3 uppercase tracking-wider">{t('settings.color')}</p>
                  <div role="group" aria-label={t('settings.color')} className="grid grid-cols-6 sm:grid-cols-9 gap-2">
                     {COLORS.map(color => (
                       <button
                         key={color}
                         type="button"
                         onClick={() => setNewColor(color)}
                         aria-label={`${t('settings.color')}: ${color}`}
                         aria-pressed={newColor === color}
                         className={cn(
                           "w-8 h-8 rounded-full flex justify-center items-center transition-all hover:scale-110",
                           newColor === color ? "ring-4 ring-offset-2 ring-gray-200 dark:ring-offset-gray-900 scale-110" : "opacity-80"
                         )}
                         style={{ backgroundColor: color }}
                       >
                         {newColor === color && <Check className="w-4 h-4" style={{ color: getReadableForeground(color) }} />}
                       </button>
                     ))}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:justify-end gap-3 pt-4">
                   <button
                     type="button"
                     onClick={closeAddCategory}
                     className="w-full sm:w-auto px-6 py-3 font-bold text-gray-500 hover:text-gray-900 dark:hover:text-gray-100 rounded-2xl transition-colors border border-gray-200 dark:border-gray-700"
                   >
                     {t('common.cancel')}
                   </button>
                   <button
                     type="submit"
                     disabled={submitting || !newName.trim()}
                     className="w-full rounded-xl bg-primary px-8 py-3 font-semibold text-primary-foreground disabled:opacity-50 sm:w-auto"
                   >
                     {t('settings.saveCategory')}
                   </button>
                </div>
             </div>
           </form>
         )}

         <div className="grid grid-cols-1 gap-4">
           {categories.map(cat => {
             const usageCount = categoryUsage[cat.id] || 0;
             const targetCategory = categories.find(item => item.id === cat.mergedIntoCategoryId);
             const mergeOptions = activeCategories.filter(item => item.id !== cat.id);
             const isBusy = categoryBusyId === cat.id;
             const statusLabel = cat.mergedIntoCategoryId
               ? t('settings.categoryMerged', { target: targetCategory?.name || t('dashboard.unknownCategory') })
               : cat.archivedAt
                 ? t('settings.categoryArchived')
                 : cat.hiddenAt
                   ? t('settings.categoryHidden')
                   : t('settings.categoryActive');

             return (
             <div key={cat.id} className="rounded-3xl border border-gray-200 bg-white/60 p-4 transition-all hover:shadow-md dark:border-gray-700 dark:bg-gray-900/50">
               <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                 <div className="flex min-w-0 items-start gap-4">
                   <div className="w-12 h-12 shrink-0 rounded-xl flex items-center justify-center bg-gray-50 dark:bg-gray-950/50 shadow-inner" style={{ color: cat.color }}>
                     {getIcon(cat.icon, 24)}
                   </div>
                   <div className="min-w-0">
                     <div className="flex flex-wrap items-center gap-2">
                       <span className="font-extrabold text-gray-900 dark:text-gray-100">{cat.name}</span>
                       <span className={cn(
                         "rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wider",
                         cat.mergedIntoCategoryId || cat.archivedAt
                           ? "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                           : cat.hiddenAt
                             ? "bg-amber-50 text-amber-700 dark:bg-amber-950/20 dark:text-amber-300"
                             : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/20 dark:text-emerald-300"
                       )}>
                         {statusLabel}
                       </span>
                     </div>
                     <p className="mt-1 text-xs font-bold text-gray-500 dark:text-gray-300">
                       {t('settings.categoryUsage', { count: usageCount })}
                     </p>
                   </div>
                 </div>

                 <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end">
                   <button
                     type="button"
                     onClick={() => handleToggleCategoryHidden(cat)}
                     disabled={isBusy || Boolean(cat.archivedAt)}
                     className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 px-3 py-2 text-xs font-black text-gray-700 transition-all hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                   >
                     {cat.hiddenAt ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                     {cat.hiddenAt ? t('settings.showCategory') : t('settings.hideCategory')}
                   </button>
                   <button
                     type="button"
                     onClick={() => handleToggleCategoryArchived(cat)}
                     disabled={isBusy || Boolean(cat.mergedIntoCategoryId)}
                     className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 px-3 py-2 text-xs font-black text-gray-700 transition-all hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                   >
                     {cat.archivedAt ? <Check className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                     {cat.archivedAt ? t('settings.restoreCategory') : t('settings.archiveCategory')}
                   </button>
                   <button
                     type="button"
                     onClick={() => handleDeleteCategory(cat)}
                     disabled={isBusy}
                     className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 px-3 py-2 text-xs font-black text-rose-700 transition-all hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/20"
                   >
                     <Trash2 className="h-4 w-4" />
                     {t('common.delete')}
                   </button>
                 </div>
               </div>

               {categorySuggestionsV2Enabled && isCategorySelectable(cat) && (
                 <label className="mt-4 grid grid-cols-1 gap-2 border-t border-gray-100 pt-4 text-xs font-black uppercase tracking-wider text-gray-500 dark:border-gray-800 dark:text-gray-300 sm:grid-cols-[minmax(0,1fr)_minmax(220px,0.7fr)] sm:items-center">
                   <span>{t('settings.suggestionIntentLabel')}</span>
                   <select
                     aria-label={`${t('settings.suggestionIntentLabel')} ${cat.name}`}
                     value={cat.suggestionIntent || ''}
                     onChange={(event) => void handleSetSuggestionIntent(cat, event.target.value)}
                     disabled={isBusy}
                     className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-bold normal-case text-gray-900 outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 dark:border-gray-700 dark:bg-gray-950 dark:text-white"
                   >
                     <option value="">{t('settings.suggestionIntentNone')}</option>
                     {SUGGESTION_INTENTS.map((intent) => (
                       <option key={intent} value={intent}>{t(`settings.suggestionIntent.${intent}`)}</option>
                     ))}
                   </select>
                 </label>
               )}

               {!cat.mergedIntoCategoryId && mergeOptions.length > 0 && (
                 <div className="mt-4 grid grid-cols-1 gap-2 border-t border-gray-100 pt-4 dark:border-gray-800 sm:grid-cols-[minmax(0,1fr)_auto]">
                   <select
                     aria-label={`${t('settings.mergeTargetPlaceholder')} ${cat.name}`}
                     value={mergeTargets[cat.id] || ''}
                     onChange={(event) => setMergeTargets((current) => ({ ...current, [cat.id]: event.target.value }))}
                     className="w-full rounded-2xl border border-gray-200 bg-white px-3 py-3 text-base sm:text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-950 dark:text-white"
                   >
                     <option value="">{t('settings.mergeTargetPlaceholder')}</option>
                     {mergeOptions.map(option => (
                       <option key={option.id} value={option.id}>{option.name}</option>
                     ))}
                   </select>
                   <button
                     type="button"
                     onClick={() => handleMergeCategory(cat)}
                     disabled={isBusy || !mergeTargets[cat.id]}
                     className="rounded-2xl bg-primary px-5 py-3 text-xs font-black uppercase tracking-widest text-primary-foreground disabled:opacity-50"
                   >
                     {t('settings.mergeCategory')}
                   </button>
                 </div>
               )}
             </div>
             );
           })}
           {categories.length === 0 && (
             <div className="col-span-full py-12 text-center text-gray-400 dark:text-gray-400 font-bold italic border-2 border-dashed border-gray-50 dark:border-gray-900 rounded-3xl">{t('settings.noCategories')}</div>
           )}
         </div>

         {categorySuggestionsV2Enabled && (
           <section className="mt-8 space-y-5 rounded-3xl border border-primary/20 bg-primary/5 p-5 dark:bg-primary/10">
             <div>
               <h3 className="text-base font-black text-gray-900 dark:text-white">{t('settings.suggestionTitle')}</h3>
               <p className="mt-1 text-sm font-medium text-gray-600 dark:text-gray-300">{t('settings.suggestionSubtitle')}</p>
             </div>

             <form onSubmit={handleSaveSuggestionAlias} className="grid grid-cols-1 gap-3 rounded-2xl bg-white/80 p-4 dark:bg-gray-950/50 md:grid-cols-[minmax(0,1fr)_minmax(180px,0.6fr)_auto]">
               <div>
                 <label htmlFor="suggestion-alias-phrase" className="sr-only">{t('settings.suggestionAliasPhrase')}</label>
                 <input
                   id="suggestion-alias-phrase"
                   value={aliasPhrase}
                   onChange={(event) => setAliasPhrase(event.target.value)}
                   placeholder={t('settings.suggestionAliasPhrase')}
                   maxLength={120}
                   className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                 />
                 {aliasPhrase.trim() && (
                   <p className="mt-1 text-xs text-gray-500 dark:text-gray-300">
                     {t('settings.suggestionNormalized')}: <span className="font-mono">{normalizeCategorySuggestionText(aliasPhrase)}</span>
                   </p>
                 )}
               </div>
               <select
                 aria-label={t('settings.suggestionAliasCategory')}
                 value={aliasCategoryId}
                 onChange={(event) => setAliasCategoryId(event.target.value)}
                 className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm font-bold text-gray-900 outline-none focus:ring-2 focus:ring-primary dark:border-gray-700 dark:bg-gray-900 dark:text-white"
               >
                 <option value="">{t('settings.suggestionAliasCategory')}</option>
                 {activeCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
               </select>
               <div className="flex gap-2">
                 <button type="submit" disabled={suggestionBusy || !aliasPhrase.trim() || !aliasCategoryId} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-black text-primary-foreground disabled:opacity-50">
                   {editingAliasId ? t('common.save') : t('settings.suggestionAliasAdd')}
                 </button>
                 {editingAliasId && (
                   <button type="button" onClick={clearAliasEditor} className="rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-black text-gray-700 dark:border-gray-700 dark:text-gray-200">{t('common.cancel')}</button>
                 )}
               </div>
             </form>

             {suggestionAliases.length > 0 ? (
               <div className="space-y-2">
                 {suggestionAliases.map((alias) => {
                   const category = categories.find((item) => item.id === alias.categoryId);
                   return (
                     <div key={alias.id} className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-white/70 px-4 py-3 dark:border-gray-700 dark:bg-gray-950/40 sm:flex-row sm:items-center sm:justify-between">
                       <div className="min-w-0">
                         <p className="font-black text-gray-900 dark:text-white">{alias.phrase}</p>
                         <p className="truncate text-xs text-gray-500 dark:text-gray-300">{category?.name || t('dashboard.unknownCategory')} · {alias.normalizedPhrase}</p>
                       </div>
                       <div className="flex shrink-0 gap-2">
                         <button type="button" onClick={() => handleEditSuggestionAlias(alias)} disabled={suggestionBusy} className="rounded-xl border border-gray-200 px-3 py-2 text-xs font-black text-gray-700 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200">{t('common.edit')}</button>
                         <button type="button" onClick={() => void handleDeleteSuggestionAlias(alias)} disabled={suggestionBusy} className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-black text-rose-700 disabled:opacity-50 dark:border-rose-900/60 dark:text-rose-400">{t('common.delete')}</button>
                       </div>
                     </div>
                   );
                 })}
               </div>
             ) : (
               <p className="text-sm font-medium text-gray-500 dark:text-gray-300">{t('settings.suggestionAliasEmpty')}</p>
             )}

             <button type="button" onClick={() => void handleResetSuggestionLearning()} disabled={suggestionBusy} className="rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-sm font-black text-rose-700 disabled:opacity-50 dark:border-rose-900/60 dark:bg-gray-950 dark:text-rose-400">
               {t('settings.suggestionReset')}
             </button>
           </section>
         )}
      </div>
      )}
      
      {activeSection === 'data' && (
      <div className="space-y-6 rounded-2xl border border-[#E6E2DC] bg-white p-5 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-8">
        <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.data')}</h2>
        </div>
        <p className="text-gray-500 dark:text-gray-300 font-medium">{t('settings.dataSubtitle')}</p>
        <div className="flex flex-wrap gap-4">
          <button 
            type="button"
            onClick={handleExportCSV}
            className="flex items-center px-6 py-4 font-black text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 hover:shadow-lg rounded-2xl transition-all border border-gray-200 dark:border-gray-700 shadow-sm grow sm:grow-0 justify-center"
          >
            <Download className="w-5 h-5 mr-3 text-primary" />
            {t('settings.exportCSV')}
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
            className="flex items-center px-6 py-4 font-black text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 hover:shadow-lg rounded-2xl transition-all border border-gray-200 dark:border-gray-700 shadow-sm cursor-pointer disabled:opacity-50 grow sm:grow-0 justify-center"
          >
            <Upload className="w-5 h-5 mr-3 text-primary" />
            {importing ? t('settings.importing') : t('settings.importCSV')}
          </button>
          <input
            type="file"
            accept=".csv"
            className="hidden"
            onChange={handleImportCSV}
            ref={fileInputRef}
            disabled={importing}
          />
        </div>

        {importMessage && (
          <p role="status" className="rounded-2xl border border-gray-200 bg-white/70 px-4 py-3 text-sm font-bold text-gray-700 dark:border-gray-700 dark:bg-gray-950/50 dark:text-gray-200">
            {importMessage}
          </p>
        )}

        {importPreview && (
          <div className="rounded-3xl border border-primary/20 bg-primary/5 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-gray-900 dark:text-white">{t('settings.importPreviewTitle')}</h3>
                <p className="text-sm font-bold text-gray-500 dark:text-gray-300">
                  {t('settings.importPreviewSummary', { valid: importPreview.valid.length, invalid: importPreview.invalid.length })}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleCancelImport}
                  className="px-4 py-2 rounded-xl text-sm font-black text-gray-500 hover:bg-white dark:hover:bg-gray-900 transition-all"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmImport()}
                  disabled={importing || importPreview.valid.length === 0}
                  className="px-5 py-2 rounded-xl text-sm font-black bg-primary text-primary-foreground disabled:opacity-50 transition-all"
                >
                  {importing ? t('settings.importing') : t('settings.importConfirm')}
                </button>
              </div>
            </div>

            {showImportConflict && importPreview.conflicts && (
              <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
                <p className="text-sm font-black text-amber-900 dark:text-amber-200">{t('settings.importDuplicateTitle')}</p>
                <p className="mt-1 text-xs font-bold text-amber-800 dark:text-amber-300">
                  {t('settings.importDuplicateSummary', {
                    sameFile: importPreview.conflicts.sameFile ? '✓' : '—',
                    existing: importPreview.conflicts.existingDuplicateCount,
                    withinFile: importPreview.conflicts.fileDuplicateCount,
                  })}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConfirmImport('import_all')}
                    disabled={importing}
                    className="rounded-xl bg-primary px-4 py-2 text-xs font-black text-primary-foreground disabled:opacity-50"
                  >
                    {t('settings.importAll')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmImport('skip_duplicates')}
                    disabled={importing}
                    className="rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-black text-amber-900 disabled:opacity-50 dark:border-amber-800 dark:bg-gray-950 dark:text-amber-200"
                  >
                    {t('settings.importSkipDuplicates')}
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelImport}
                    disabled={importing}
                    className="rounded-xl px-4 py-2 text-xs font-black text-gray-600 disabled:opacity-50 dark:text-gray-300"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )}

            {importPreview.invalid.length > 0 && (
              <div className="rounded-2xl bg-white/70 dark:bg-gray-950/50 border border-gray-200 dark:border-gray-700 p-3">
                <p className="text-[10px] uppercase tracking-widest font-black text-rose-700 dark:text-rose-400 mb-2">{t('settings.importSkippedRows')}</p>
                <div className="space-y-1 max-h-28 overflow-y-auto hide-scrollbar">
                  {importPreview.invalid.slice(0, 6).map(item => (
                    <p key={`${item.rowNumber}-${item.reason}`} className="text-xs font-bold text-gray-600 dark:text-gray-300">
                      {t('settings.importRow', { row: item.rowNumber })}: {item.reason}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {activeSection === 'trash' && (
      <div className="space-y-6 rounded-2xl border border-[#E6E2DC] bg-white p-5 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.trash')}</h2>
          </div>
          {deletedExpenses.length > 0 && (
            <button
              type="button"
              onClick={handleEmptyTrash}
              disabled={trashBusy}
              className="flex items-center justify-center px-5 py-3 rounded-2xl text-sm font-black text-rose-700 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/20 dark:text-rose-400 dark:hover:bg-rose-950/30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-4 h-4 mr-2" />
              {t('settings.emptyTrash')}
            </button>
          )}
        </div>
        <p className="text-gray-500 dark:text-gray-300 font-medium">{t('settings.trashSubtitle')}</p>

        {deletedExpenses.length === 0 ? (
          <div className="rounded-3xl border-2 border-dashed border-gray-200 dark:border-gray-700 p-8 text-center text-sm font-bold italic text-gray-500 dark:text-gray-400">
            {t('settings.trashEmpty')}
          </div>
        ) : (
          <div className="space-y-3">
            {deletedExpenses.map(expense => {
              const cat = categories.find(item => item.id === expense.categoryId);
              return (
                <div key={expense.id} className="rounded-2xl border border-gray-200 bg-white/70 p-4 dark:border-gray-700 dark:bg-gray-900/50">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 shrink-0 rounded-xl bg-gray-50 dark:bg-gray-950 flex items-center justify-center" style={{ color: cat?.color }}>
                        {cat ? getIcon(cat.icon, 20) : getIcon('HelpCircle', 20)}
                      </div>
                      <div className="min-w-0">
                        <p className="font-black text-gray-900 dark:text-white truncate">{cat?.name || t('dashboard.unknownCategory')}</p>
                        <p className="text-xs font-bold text-gray-500 dark:text-gray-300 truncate">
                          {expense.date}
                          {expense.note ? ` • ${expense.note}` : ''}
                        </p>
                        <p className="mt-1 text-[10px] font-black uppercase tracking-widest text-gray-400 dark:text-gray-400">
                          {t('settings.deletedAt')}: {expense.deletedAt ? new Date(expense.deletedAt).toLocaleDateString('vi-VN') : '--'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-col sm:items-end gap-3">
                      <p className="text-lg font-black text-rose-700 dark:text-rose-400">-{formatPrivateCurrency(expense.amount)}</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleRestoreExpense(expense)}
                          disabled={trashBusy}
                          className="rounded-xl bg-primary px-4 py-2 text-xs font-black text-primary-foreground disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {t('settings.restoreExpense')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePermanentDeleteExpense(expense)}
                          disabled={trashBusy}
                          className="rounded-xl border border-rose-200 px-4 py-2 text-xs font-black text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/20 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {t('settings.deleteForever')}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {activeSection === 'system' && (
      <div className="space-y-6 rounded-2xl border border-[#E6E2DC] bg-white p-5 shadow-sm dark:border-[#34312D] dark:bg-[#1C1B19] sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.systemCheck')}</h2>
          </div>
          <button
            type="button"
            onClick={handleRunSystemChecks}
            disabled={checkingSystem}
            className="flex items-center justify-center px-5 py-3 rounded-2xl text-sm font-black bg-primary text-primary-foreground disabled:opacity-50 transition-all"
          >
            <ShieldCheck className="w-4 h-4 mr-2" />
            {checkingSystem ? t('settings.checkingSystem') : t('settings.runSystemCheck')}
          </button>
        </div>
        <p className="text-gray-500 dark:text-gray-300 font-medium">{t('settings.systemCheckSubtitle')}</p>

        <div className="rounded-2xl border border-gray-200 bg-white/70 p-4 dark:border-gray-700 dark:bg-gray-950/40">
          <p className="text-sm font-black text-gray-900 dark:text-white">{t('settings.restoreStarterCategories')}</p>
          <p className="mt-1 text-xs font-bold text-gray-500 dark:text-gray-300">{t('settings.restoreStarterCategoriesDesc')}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleRestoreStarterCategories()}
              disabled={restoringStarterCategories}
              className="rounded-xl border border-primary/30 px-4 py-2 text-xs font-black text-primary hover:bg-primary/5 disabled:opacity-50"
            >
              {restoringStarterCategories ? t('settings.saving') : t('settings.restoreStarterCategories')}
            </button>
            {starterRestoreMessage && <span role="status" className="text-xs font-bold text-gray-600 dark:text-gray-300">{starterRestoreMessage}</span>}
          </div>
        </div>

        {systemChecks.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {systemChecks.map(check => (
              <div key={check.key} className={cn(
                "p-4 rounded-2xl border bg-white/60 dark:bg-gray-900/40",
                check.ok ? "border-emerald-200 dark:border-emerald-800/60" : "border-rose-200 dark:border-rose-800/60"
              )}>
                <div className="flex items-center gap-3">
                  <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", check.ok ? "bg-emerald-500" : "bg-rose-500")} />
                  <p className="font-black text-gray-900 dark:text-white">{check.label}</p>
                </div>
                <p className={cn("text-xs font-bold mt-2", check.ok ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400")}>{check.detail}</p>
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      <div className="p-8 flex flex-col items-center">
          <p className="text-sm font-bold text-gray-400 dark:text-gray-300 mb-4">{t('settings.loggedInAs', { email: user?.email || t('settings.demoAccount') })}</p>
          <button 
             onClick={() => { void logout().catch(() => notify(t('common.error'), 'error')); }}
             className="px-8 py-3 font-black text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/20 rounded-2xl transition-all"
           >
             {t('settings.logout')}
           </button>
      </div>
    </div>
  );
}
