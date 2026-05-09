import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  createCategory,
  createExpense,
  deleteCategory,
  fetchExpenses,
  handleSupabaseError,
  OperationType,
  subscribeToCategories,
  subscribeToProfile,
  updateMonthlyBudget,
} from '../lib/supabase';
import { getIcon, AVAILABLE_ICONS } from '../lib/icons';
import { cn, parseAmount } from '../lib/utils';
import { Check, Plus, Trash2, Download, Upload, Moon, Sun, Laptop } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import Papa from 'papaparse';
import { useLanguage } from '../contexts/LanguageContext';

const COLORS = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', 
  '#10b981', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', 
  '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#64748b'
];

export function Settings() {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const { theme, setTheme, accentColor, setAccentColor } = useTheme();
  const [categories, setCategories] = useState<any[]>([]);
  const [monthlyBudget, setMonthlyBudget] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);
  const [showSavedToast, setShowSavedToast] = useState(false);
  
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newIcon, setNewIcon] = useState(AVAILABLE_ICONS[0]);
  const [newColor, setNewColor] = useState(COLORS[0]);
  const [submitting, setSubmitting] = useState(false);
  const [importing, setImporting] = useState(false);
  
  const fileInputRef = useRef<HTMLInputElement>(null);

  const formatNumber = (val: string) => {
    const numericValue = val.replace(/[^0-9]/g, '');
    if (!numericValue) return '';
    return parseInt(numericValue).toLocaleString('vi-VN');
  };

  useEffect(() => {
    if (!user) return;
    
    const userUnsub = subscribeToProfile(user.id, (profile) => {
      if (profile?.monthlyBudget !== undefined) {
        setMonthlyBudget(formatNumber(profile.monthlyBudget.toString()));
      }
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}`));

    const unsubCats = subscribeToCategories(user.id, (items) => {
      setCategories(items);
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}/categories`));
    
    return () => {
      userUnsub();
      unsubCats();
    };
  }, [user]);

  const handleUpdateBudget = async () => {
    if (!user) return;
    setSavingBudget(true);
    try {
      const val = parseFloat(monthlyBudget.replace(/\./g, ''));
      const finalVal = isNaN(val) ? 0 : val;
      await updateMonthlyBudget(user.id, finalVal);
      setMonthlyBudget(formatNumber(finalVal.toString()));
      setShowSavedToast(true);
      setTimeout(() => setShowSavedToast(false), 3000);
    } catch (error) {
       handleSupabaseError(error, OperationType.UPDATE, `users/${user.id}`);
    } finally {
      setSavingBudget(false);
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
      
      const csv = Papa.unparse(data);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `chi_tieu_ntk_export_${new Date().getTime()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
       handleSupabaseError(error, OperationType.GET, `users/${user.id}/expenses`);
    }
  };

  const handleImportCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    
    setImporting(true);
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        try {
          let count = 0;
          const knownCategories = [...categories];
          const headers = {
            date: t('settings.csvHeaderDate'),
            amount: t('settings.csvHeaderAmount'),
            category: t('settings.csvHeaderCategory'),
            note: t('settings.csvHeaderNote')
          };

          for (const row of results.data as any[]) {
            const dateStr = row[headers.date] || row['Ngay'] || row['Date'] || row['date'];
            const sumStr = row[headers.amount] || row['SoTien'] || row['Amount'] || row['amount'];
            let catName = row[headers.category] || row['DanhGia'] || row['Category'] || row['category'];
            const noteStr = row[headers.note] || row['GhiChu'] || row['Note'] || row['note'] || '';
            
            if (!dateStr || !sumStr) continue; 
            const amount = parseAmount(sumStr + '');
            if (amount <= 0) continue;
            
            catName = catName || t('dashboard.unknownCategory');
            let categoryId = '';
            
            let existingCat = knownCategories.find(c => c.name.toLowerCase() === catName.toLowerCase());
            if (existingCat) {
              categoryId = existingCat.id;
            } else if (catName.toLowerCase() !== t('dashboard.unknownCategory').toLowerCase() && catName.trim() !== '') {
               const createdCategory = await createCategory(user.id, {
                 name: catName,
                 icon: AVAILABLE_ICONS[0],
                 color: COLORS[0],
               });
               knownCategories.push(createdCategory);
               categoryId = createdCategory.id;
            } else {
              const fallbackCategory = knownCategories.find(c => ['khác', 'other', 'unknown'].includes(c.name.toLowerCase())) || knownCategories[0];
              if (fallbackCategory) {
                categoryId = fallbackCategory.id;
              } else {
                const createdCategory = await createCategory(user.id, {
                  name: t('dashboard.unknownCategory'),
                  icon: AVAILABLE_ICONS[0],
                  color: COLORS[0],
                });
                knownCategories.push(createdCategory);
                categoryId = createdCategory.id;
              }
            }
            
            await createExpense(user.id, {
              amount,
              categoryId,
              date: dateStr,
              timestamp: new Date(`${dateStr}T12:00:00`).getTime(),
              note: noteStr,
            });
            count++;
          }
          alert(t('settings.importSuccess', { count }));
        } catch (error) {
          console.error(error);
          alert(t('settings.importError'));
        } finally {
          setImporting(false);
          if (fileInputRef.current) fileInputRef.current.value = '';
        }
      },
      error: (error) => {
        alert(t('settings.importReadError') + ': ' + error.message);
        setImporting(false);
      }
    });
  };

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
      setShowAdd(false);
      setNewName('');
      setNewIcon(AVAILABLE_ICONS[0]);
      setNewColor(COLORS[0]);
    } catch (error) {
      handleSupabaseError(error, OperationType.CREATE, `users/${user.id}/categories`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCategory = async (id: string) => {
    if (!user) return;
    if (confirm(t('settings.deleteCategoryConfirm'))) {
      try {
        await deleteCategory(user.id, id);
      } catch (error) {
        handleSupabaseError(error, OperationType.DELETE, `users/${user.id}/categories/${id}`);
      }
    }
  };

  return (
    <div className="space-y-8 max-w-4xl mx-auto pb-12">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl font-black tracking-tighter text-gray-900 dark:text-white">{t('settings.title')}</h2>
          <p className="text-gray-500 dark:text-gray-300 font-medium mt-1">{t('settings.subtitle')}</p>
        </div>
      </div>
      
      <div className="glass-card rounded-3xl shadow-sm p-8 space-y-8">
        <section className="space-y-6">
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h3 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.appearance')}</h3>
          </div>
          
          <div className="space-y-4">
            <p className="text-sm font-bold uppercase tracking-wider text-gray-400 dark:text-gray-200">{t('settings.themeLabel')}</p>
            <div className="flex bg-gray-100 dark:bg-gray-900/50 p-1.5 rounded-2xl w-fit">
              <button
                onClick={() => setTheme('light')}
                className={cn(
                   "flex items-center space-x-2 px-6 py-2.5 text-sm font-bold rounded-xl transition-all",
                   theme === 'light' ? "bg-white dark:bg-gray-800 text-primary shadow-sm" : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
                )}
              >
                <Sun className="w-4 h-4" />
                <span>{t('settings.light')}</span>
              </button>
              <button
                onClick={() => setTheme('dark')}
                className={cn(
                   "flex items-center space-x-2 px-6 py-2.5 text-sm font-bold rounded-xl transition-all",
                   theme === 'dark' ? "bg-white dark:bg-gray-800 text-primary shadow-sm" : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
                )}
              >
                <Moon className="w-4 h-4" />
                <span>{t('settings.dark')}</span>
              </button>
              <button
                onClick={() => setTheme('system')}
                className={cn(
                   "flex items-center space-x-2 px-6 py-2.5 text-sm font-bold rounded-xl transition-all",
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
                   className={cn(
                     "w-10 h-10 rounded-xl flex justify-center items-center transition-all hover:scale-110 shadow-sm",
                     accentColor === color ? "ring-4 ring-primary/20 scale-110" : "opacity-80 hover:opacity-100"
                   )}
                   style={{ backgroundColor: color }}
                 >
                   {accentColor === color && <Check className="w-5 h-5 text-white" style={{ color: color === '#ffffff' ? '#000' : '#fff' }} />}
                 </button>
               ))}
               <div className="relative w-10 h-10 rounded-xl overflow-hidden border-2 border-dashed border-gray-200 dark:border-gray-700 group">
                  <input 
                    type="color" 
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

        <section className="pt-8 border-t border-gray-100 dark:border-white/5 space-y-6">
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h3 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.finance')}</h3>
          </div>
          
          <div className="space-y-4 relative">
            <label className="block text-sm font-bold uppercase tracking-wider text-gray-400 dark:text-gray-200">{t('settings.monthlyBudgetLabel')}</label>
            <div className="flex space-x-3">
              <input
                type="text"
                inputMode="numeric"
                value={monthlyBudget}
                onChange={(e) => setMonthlyBudget(formatNumber(e.target.value))}
                className="flex-1 px-5 py-4 bg-gray-100 dark:bg-gray-900/50 border-none text-gray-900 dark:text-gray-100 rounded-2xl focus:ring-2 focus:ring-primary outline-none font-bold text-lg"
                placeholder={t('settings.monthlyBudgetPlaceholder')}
              />
              <button 
                type="button"
                onClick={handleUpdateBudget}
                disabled={savingBudget}
                className="px-8 py-4 font-black text-primary-foreground bg-primary hover:opacity-90 rounded-2xl shadow-lg shadow-primary/20 disabled:opacity-50 transition-all active:scale-95"
              >
                {savingBudget ? t('settings.saving') : t('settings.save')}
              </button>
            </div>

            <AnimatePresence>
              {showSavedToast && (
                <motion.div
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
        </section>
      </div>

      <div className="glass-card rounded-3xl shadow-sm p-8 space-y-6">
         <div className="flex items-center justify-between">
           <div className="flex items-center space-x-2">
             <div className="w-1.5 h-6 bg-primary rounded-full" />
             <h3 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.categories')}</h3>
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
           <form onSubmit={handleAddCategory} className="bg-white/50 dark:bg-gray-900/50 p-6 rounded-3xl border-2 border-dashed border-primary/30 mb-8 animate-in fade-in zoom-in duration-300">
             <div className="space-y-6">
                <div>
                  <label className="block text-sm font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-wider">{t('settings.categoryName')}</label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="block w-full px-4 py-3 bg-white dark:bg-gray-800 border-none text-gray-900 dark:text-gray-100 rounded-2xl focus:ring-2 focus:ring-primary outline-none font-bold"
                    maxLength={30}
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-bold text-gray-400 dark:text-gray-200 mb-3 uppercase tracking-wider">{t('settings.icon')}</label>
                  <div className="grid grid-cols-5 xs:grid-cols-7 gap-2">
                     {AVAILABLE_ICONS.map(iconName => (
                       <button
                         key={iconName}
                         type="button"
                         onClick={() => setNewIcon(iconName)}
                         className={cn(
                           "p-3 rounded-xl flex justify-center items-center transition-all",
                           newIcon === iconName ? "bg-primary text-primary-foreground scale-110 shadow-lg shadow-primary/20" : "bg-white dark:bg-gray-800 text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
                         )}
                       >
                         {getIcon(iconName, 20)}
                       </button>
                     ))}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-bold text-gray-400 dark:text-gray-200 mb-3 uppercase tracking-wider">{t('settings.color')}</label>
                  <div className="grid grid-cols-6 sm:grid-cols-9 gap-2">
                     {COLORS.map(color => (
                       <button
                         key={color}
                         type="button"
                         onClick={() => setNewColor(color)}
                         className={cn(
                           "w-8 h-8 rounded-full flex justify-center items-center transition-all hover:scale-110",
                           newColor === color ? "ring-4 ring-offset-2 ring-gray-200 dark:ring-offset-gray-900 scale-110" : "opacity-80"
                         )}
                         style={{ backgroundColor: color }}
                       >
                         {newColor === color && <Check className="w-4 h-4 text-white" />}
                       </button>
                     ))}
                  </div>
                </div>

                <div className="flex justify-end space-x-3 pt-4">
                   <button 
                     type="button"
                     onClick={() => setShowAdd(false)}
                     className="px-6 py-3 font-bold text-gray-500 hover:text-gray-900 dark:hover:text-gray-100 rounded-2xl transition-colors"
                   >
                     {t('common.cancel')}
                   </button>
                   <button 
                     type="submit"
                     disabled={submitting || !newName.trim()}
                     className="px-8 py-3 font-black text-primary-foreground bg-primary rounded-2xl shadow-lg shadow-primary/25 disabled:opacity-50 transition-all active:scale-95"
                   >
                     {t('settings.saveCategory')}
                   </button>
                </div>
             </div>
           </form>
         )}

         <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
           {categories.map(cat => (
             <div key={cat.id} className="p-4 rounded-2xl bg-white/50 dark:bg-gray-900/40 border border-gray-100 dark:border-white/5 flex items-center justify-between group hover:shadow-md transition-all">
               <div className="flex items-center space-x-4">
                 <div className="w-12 h-12 rounded-xl flex items-center justify-center bg-gray-50 dark:bg-gray-950/50 shadow-inner" style={{ color: cat.color }}>
                   {getIcon(cat.icon, 24)}
                 </div>
                 <span className="font-extrabold text-gray-900 dark:text-gray-100">{cat.name}</span>
               </div>
               <button 
                 onClick={() => handleDeleteCategory(cat.id)}
                 className="w-10 h-10 flex items-center justify-center text-gray-300 hover:text-red-500 dark:hover:text-red-400 rounded-xl hover:bg-red-50 dark:hover:bg-red-950/20 opacity-0 group-hover:opacity-100 transition-all"
               >
                 <Trash2 className="w-5 h-5" />
               </button>
             </div>
           ))}
           {categories.length === 0 && (
             <div className="col-span-full py-12 text-center text-gray-400 dark:text-gray-600 font-bold italic border-2 border-dashed border-gray-50 dark:border-gray-900 rounded-3xl">{t('settings.noCategories')}</div>
           )}
         </div>
      </div>
      
      <div className="glass-card rounded-3xl shadow-sm p-8 space-y-6">
        <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-primary rounded-full" />
            <h3 className="text-xl font-bold text-gray-900 dark:text-white">{t('settings.data')}</h3>
        </div>
        <p className="text-gray-500 dark:text-gray-300 font-medium">{t('settings.dataSubtitle')}</p>
        <div className="flex flex-wrap gap-4">
          <button 
            type="button"
            onClick={handleExportCSV}
            className="flex items-center px-6 py-4 font-black text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 hover:shadow-lg rounded-2xl transition-all border border-gray-100 dark:border-gray-800 shadow-sm grow sm:grow-0 justify-center"
          >
            <Download className="w-5 h-5 mr-3 text-primary" />
            {t('settings.exportCSV')}
          </button>
          <label className="flex items-center px-6 py-4 font-black text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 hover:shadow-lg rounded-2xl transition-all border border-gray-100 dark:border-gray-800 shadow-sm cursor-pointer disabled:opacity-50 grow sm:grow-0 justify-center">
            <Upload className="w-5 h-5 mr-3 text-primary" />
            {importing ? t('settings.importing') : t('settings.importCSV')}
            <input 
              type="file" 
              accept=".csv" 
              className="hidden" 
              onChange={handleImportCSV} 
              ref={fileInputRef}
              disabled={importing}
            />
          </label>
        </div>
      </div>

      <div className="p-8 flex flex-col items-center">
          <p className="text-sm font-bold text-gray-400 dark:text-gray-300 mb-4">{t('settings.loggedInAs', { email: user?.email })}</p>
          <button 
             onClick={logout}
             className="px-8 py-3 font-black text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 rounded-2xl transition-all"
           >
             {t('settings.logout')}
           </button>
      </div>
    </div>
  );
}
