import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Link } from 'react-router-dom';
import {
  createCategory,
  createExpense,
  deleteExpense,
  handleSupabaseError,
  OperationType,
  subscribeToCategories,
  subscribeToExpenses,
  subscribeToProfile,
} from '../lib/supabase';
import { parseAmount, formatCurrency, cn } from '../lib/utils';
import { getIcon, AVAILABLE_ICONS } from '../lib/icons';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import { vi, enUS } from 'date-fns/locale';
import { useLanguage } from '../contexts/LanguageContext';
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
  const [categories, setCategories] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [budget, setBudget] = useState<number>(0);
  
  const [amountStr, setAmountStr] = useState('');
  const [note, setNote] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [submitting, setSubmitting] = useState(false);
  const [monthlyTotal, setMonthlyTotal] = useState(0);
  const [monthlyCount, setMonthlyCount] = useState(0);
  const [monthlyLargest, setMonthlyLargest] = useState(0);
  
  // Quick Add Category State
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [addingCat, setAddingCat] = useState(false);

  const currentLocale = language === 'vi' ? vi : enUS;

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
    const start = startOfMonth(new Date()).getTime();
    const end = endOfMonth(new Date()).getTime();
    const unsubMonthly = subscribeToExpenses(user.id, { startTimestamp: start, endTimestamp: end }, (currentMonthExpenses) => {
      const currentMonthTotal = currentMonthExpenses
        .reduce((acc: number, curr: any) => acc + curr.amount, 0);
      setMonthlyTotal(currentMonthTotal);
      setMonthlyCount(currentMonthExpenses.length);
      setMonthlyLargest(Math.max(...currentMonthExpenses.map(expense => expense.amount), 0));
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}/expenses`));

    const unsubExp = subscribeToExpenses(user.id, { limit: 10 }, (items) => {
      setExpenses(items);
      setLoading(false);
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}/expenses`));

    return () => {
      unsubCats();
      unsubBudget();
      unsubMonthly();
      unsubExp();
    };
  }, [user]);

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
    if (!user || !selectedCategory) return;
    
    const parsedAmount = parseAmount(amountStr);
    if (parsedAmount <= 0) return;

    setSubmitting(true);
    try {
      const timestamp = new Date(`${date}T00:00:00`).getTime();
      
      await createExpense(user.id, {
        amount: parsedAmount,
        categoryId: selectedCategory,
        date: date,
        timestamp: timestamp,
        note: note.trim(),
      });

      setAmountStr('');
      setNote('');
    } catch (error) {
      handleSupabaseError(error, OperationType.CREATE, `users/${user.id}/expenses`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!user) return;
    if (confirm(t('dashboard.deleteConfirm'))) {
      try {
         await deleteExpense(user.id, id);
      } catch (error) {
         handleSupabaseError(error, OperationType.DELETE, `users/${user.id}/expenses/${id}`);
      }
    }
  };

  if (loading) return null;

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
          <div className="glass-card px-4 py-2 rounded-2xl flex items-center space-x-2 border border-primary/10">
            <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
            <span className="text-sm font-bold text-gray-700 dark:text-gray-300">Live Sync</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-8 space-y-8">
          {/* Form nhập liệu nhanh - Đưa lên trên đầu */}
          <div className="glass-card p-6 md:p-8 rounded-3xl shadow-sm relative overflow-hidden border border-primary/20 bg-gradient-to-br from-white to-gray-50 dark:from-gray-900 dark:to-gray-950">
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
               <label className="block text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest">{t('dashboard.amountLabel')}</label>
               <input
                 type="text"
                 required
                 placeholder={t('dashboard.amountPlaceholder')}
                 value={amountStr}
                 onChange={(e) => setAmountStr(e.target.value)}
                 className="block w-full px-5 py-3.5 text-2xl font-black border border-gray-200/50 dark:border-white/5 bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 rounded-2xl focus:ring-2 focus:ring-primary focus:border-transparent placeholder-gray-200 dark:placeholder-gray-800 transition-all outline-none"
               />
               {amountStr && parseAmount(amountStr) > 0 && (
                 <motion.p 
                   initial={{ opacity: 0, x: -5 }} animate={{ opacity: 1, x: 0 }}
                   className="mt-2 text-[10px] text-primary font-black uppercase tracking-widest px-1"
                 >
                   {t('dashboard.recorded')}: {formatCurrency(parseAmount(amountStr))}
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
                          : "border-gray-100 dark:border-white/5 bg-white/50 dark:bg-gray-900/30 text-gray-500 dark:text-gray-400 hover:bg-white dark:hover:bg-gray-800/80"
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
                   className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none transition-all text-sm"
                 />
               </div>
               <div>
                 <label className="block font-bold text-gray-400 dark:text-gray-200 mb-2 uppercase tracking-widest text-[9px]">{t('dashboard.noteLabel')}</label>
                 <input
                   type="text"
                   placeholder={t('dashboard.notePlaceholder')}
                   value={note}
                   onChange={(e) => setNote(e.target.value)}
                   className="block w-full px-4 py-3 border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-xl focus:ring-2 focus:ring-primary outline-none placeholder-gray-300 dark:placeholder-gray-700 transition-all text-sm"
                   maxLength={100}
                 />
               </div>
            </div>

            <motion.button
               type="submit"
               whileHover={{ scale: 1.01 }}
               whileTap={{ scale: 0.99 }}
               disabled={submitting || parseAmount(amountStr) <= 0}
               className="w-full flex justify-center mt-2 py-4 px-4 border border-transparent rounded-2xl shadow-xl shadow-primary/20 text-base font-black text-primary-foreground bg-primary hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 transition-all uppercase tracking-widest"
             >
               {submitting ? t('dashboard.saving') : t('dashboard.saveTransaction')}
             </motion.button>
          </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
             <div className="glass-card p-6 rounded-3xl border-l-4 border-primary">
                <p className="text-xs font-bold text-gray-400 dark:text-gray-200 uppercase tracking-widest mb-1">{t('dashboard.thisMonth')}</p>
                <p className="text-2xl font-black text-gray-900 dark:text-white">{formatCurrency(monthlyTotal)}</p>
             </div>
             <div className="glass-card p-6 rounded-3xl border-l-4 border-rose-500">
                <p className="text-xs font-bold text-gray-400 dark:text-gray-200 uppercase tracking-widest mb-1">{t('dashboard.largest')}</p>
                <p className="text-2xl font-black text-gray-900 dark:text-white">{formatCurrency(monthlyLargest)}</p>
             </div>
             <div className="glass-card p-6 rounded-3xl border-l-4 border-emerald-500">
                <p className="text-xs font-bold text-gray-400 dark:text-gray-200 uppercase tracking-widest mb-1">{t('dashboard.transactions')}</p>
                <p className="text-2xl font-black text-gray-900 dark:text-white">{monthlyCount}</p>
             </div>
          </div>

          {budget > 0 && (
            <div className="glass-card p-6 rounded-3xl relative overflow-hidden border border-primary/5">
              <div className="flex justify-between items-end mb-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-gray-400 dark:text-gray-200 mb-1">{t('dashboard.budgetTitle')}</p>
                  <p className="text-lg font-black text-gray-900 dark:text-white">
                    <span className="text-primary">{formatCurrency(monthlyTotal)}</span>
                    <span className="text-gray-300 dark:text-gray-700 mx-2">/</span>
                    <span className="text-gray-500 dark:text-gray-400">{formatCurrency(budget)}</span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-black text-primary">
                    {budget > 0 ? Math.round((monthlyTotal / budget) * 100) : 0}%
                  </p>
                </div>
              </div>
              <div className="w-full h-4 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden flex">
                <motion.div 
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min((monthlyTotal / budget) * 100, 100)}%` }}
                  className={cn(
                    "h-full rounded-full transition-all duration-1000",
                    (monthlyTotal / budget) > 0.9 ? "bg-rose-500" : "bg-primary"
                  )}
                />
              </div>
              {(monthlyTotal / budget) > 0.8 && (
                <p className="mt-3 text-xs font-bold text-rose-500 flex items-center gap-1">
                  {getIcon('AlertTriangle', 14)}
                  {t('dashboard.budgetWarning')}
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
            <motion.div variants={itemVariants} className="text-gray-500 dark:text-gray-400 text-sm italic border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl p-10 text-center flex flex-col items-center space-y-3">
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
                    className="glass-card p-4 rounded-2xl shadow-sm flex items-center justify-between group transition-all hover:scale-[1.02] hover:shadow-md"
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
                      <span className="font-bold text-rose-500 dark:text-rose-400 text-lg">-{formatCurrency(expense.amount)}</span>
                      <button 
                        onClick={() => handleDelete(expense.id)} 
                        className="w-9 h-9 flex items-center justify-center text-gray-300 dark:text-gray-600 hover:text-red-500 dark:hover:text-red-400 p-1.5 rounded-xl hover:bg-red-50 dark:hover:bg-red-900/30 opacity-0 group-hover:opacity-100 transition-all focus:opacity-100"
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
  </motion.div>
  );
}
