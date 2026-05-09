import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { handleSupabaseError, OperationType, subscribeToCategories, subscribeToExpenses } from '../lib/supabase';
import { formatCurrency, cn } from '../lib/utils';
import { getIcon } from '../lib/icons';
import { startOfMonth, endOfMonth, startOfYear, endOfYear, format, isValid, parseISO, subMonths } from 'date-fns';
import { vi, enUS } from 'date-fns/locale';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, AreaChart, Area, XAxis, YAxis, CartesianGrid, LineChart, Line } from 'recharts';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronDown, Calendar as CalendarIcon, TrendingUp, PieChart as PieChartIcon, Activity } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

type FilterType = 'month' | 'last_month' | 'year' | 'custom';
type ChartType = 'area' | 'pie' | 'line';

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.1 }
  }
};

const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0 }
};

export function Reports() {
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const [categories, setCategories] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  
  const [startDate, setStartDate] = useState(format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(format(endOfMonth(new Date()), 'yyyy-MM-dd'));
  const [activeFilter, setActiveFilter] = useState<FilterType>('month');
  const [showFilterDropdown, setShowFilterDropdown] = useState(false);
  const [activeChart, setActiveChart] = useState<ChartType>('area');

  const currentLocale = language === 'vi' ? vi : enUS;

  const CHART_TABS = [
    { id: 'area', label: t('reports.trend'), icon: TrendingUp },
    { id: 'pie', label: t('reports.distribution'), icon: PieChartIcon },
    { id: 'line', label: t('reports.sample'), icon: Activity },
  ];

  useEffect(() => {
    if (!user) return;
    const unsubCats = subscribeToCategories(user.id, (items) => {
      setCategories(items);
    }, (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}/categories`));
    return () => unsubCats();
  }, [user]);

  useEffect(() => {
    if (!user || !startDate || !endDate) return;

    const startTimestamp = new Date(`${startDate}T00:00:00`).getTime();
    const endTimestamp = new Date(`${endDate}T23:59:59.999`).getTime();

    const unsubscribe = subscribeToExpenses(
      user.id,
      { startTimestamp, endTimestamp },
      setExpenses,
      (error) => handleSupabaseError(error, OperationType.GET, `users/${user.id}/expenses (filter)`)
    );

    return () => unsubscribe();
  }, [user, startDate, endDate]);

  const categoryTotals = useMemo(() => {
    const totals: Record<string, number> = {};
    expenses.forEach(exp => {
      totals[exp.categoryId] = (totals[exp.categoryId] || 0) + exp.amount;
    });

    return Object.entries(totals)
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
  }, [expenses, categories, t]);

  const timeData = useMemo(() => {
    const grouped: Record<string, number> = {};
    expenses.forEach(exp => {
      let key = exp.date;
      if (activeFilter === 'year') {
         key = exp.date.substring(0, 7);
      }
      grouped[key] = (grouped[key] || 0) + exp.amount;
    });
    return Object.entries(grouped)
      .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
      .map(([dateKey, amount]) => {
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
  }, [expenses, activeFilter, currentLocale]);

  const totalExpense = useMemo(() => expenses.reduce((sum, exp) => sum + exp.amount, 0), [expenses]);
  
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

  return (
    <div className="space-y-8 w-full">
      <div className="flex flex-col md:flex-row justify-between md:items-end gap-4 relative">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{t('reports.title')}</h2>
          <p className="text-gray-500 dark:text-gray-300 text-sm mt-1">{t('reports.subtitle')}</p>
        </div>
        
        {/* Smart Date Filter */}
        <div className="relative">
          <button
            onClick={() => setShowFilterDropdown(!showFilterDropdown)}
            className="flex items-center space-x-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 px-4 py-2.5 rounded-full text-sm font-medium text-gray-700 dark:text-gray-300 transition-all shadow-sm focus:outline-none focus:ring-2 focus:ring-primary"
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
                 <div className="fixed inset-0 z-40 bg-black/5 md:bg-transparent" onClick={() => setShowFilterDropdown(false)} />
                 <motion.div 
                   initial={{ opacity: 0, y: 10, scale: 0.95 }}
                   animate={{ opacity: 1, y: 0, scale: 1 }}
                   exit={{ opacity: 0, y: 10, scale: 0.95 }}
                   transition={{ duration: 0.2 }}
                   className="absolute right-0 mt-2 z-50 w-72 bg-white dark:bg-gray-800 rounded-2xl shadow-xl border border-gray-100 dark:border-gray-700 overflow-hidden"
                 >
                    <div className="p-2 space-y-1">
                      {['month', 'last_month', 'year'].map((filter) => (
                        <button
                          key={filter}
                          onClick={() => {
                            handleFilterChange(filter as FilterType);
                            setShowFilterDropdown(false);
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
                               <span className="block text-xs text-gray-500 dark:text-gray-400 mb-1">{t('reports.fromDate')}</span>
                               <input
                                 type="date"
                                 value={startDate}
                                 onChange={(e) => setStartDate(e.target.value)}
                                 className="block w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-lg text-sm focus:ring-blue-500 focus:border-blue-500"
                               />
                            </div>
                            <div>
                               <span className="block text-xs text-gray-500 dark:text-gray-400 mb-1">{t('reports.toDate')}</span>
                               <input
                                 type="date"
                                 value={endDate}
                                 onChange={(e) => setEndDate(e.target.value)}
                                 className="block w-full px-3 py-2 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 rounded-lg text-sm focus:ring-blue-500 focus:border-blue-500"
                               />
                            </div>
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

      {/* Summary Cards */}
      <motion.div 
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5"
      >
         <motion.div variants={itemVariants} whileHover={{ y: -2 }} className="glass-card p-5 rounded-3xl shadow-sm flex flex-col justify-center relative overflow-hidden group border border-white/10">
           <div className="absolute top-0 right-0 p-3 opacity-5 group-hover:scale-110 transition-transform">
             {getIcon('TrendingUp', 48)}
           </div>
           <h3 className="text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-1 uppercase tracking-widest">{t('reports.totalExpense')}</h3>
           <div className="text-2xl font-black text-gray-900 dark:text-white">{formatCurrency(totalExpense)}</div>
         </motion.div>
         
         <motion.div variants={itemVariants} whileHover={{ y: -2 }} className="glass-card p-5 rounded-3xl shadow-sm flex flex-col justify-center relative overflow-hidden group border border-white/10">
           <div className="absolute top-0 right-0 p-3 opacity-5 group-hover:scale-110 transition-transform">
             {getIcon('CreditCard', 48)}
           </div>
           <h3 className="text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-1 uppercase tracking-widest">{t('reports.largestTransaction')}</h3>
           {expenses.length > 0 ? (
             <div className="text-2xl font-black text-gray-900 dark:text-white">
               {formatCurrency(Math.max(...expenses.map(e => e.amount)))}
             </div>
           ) : (
             <div className="text-gray-400 dark:text-gray-300 italic text-xs">{t('reports.noData')}</div>
           )}
         </motion.div>
  
         <motion.div variants={itemVariants} whileHover={{ y: -2 }} className="glass-card p-5 rounded-3xl shadow-sm flex flex-col justify-center relative overflow-hidden group border border-white/10">
           <div className="absolute top-0 right-0 p-3 opacity-5 group-hover:scale-110 transition-transform">
             {getIcon('LayoutGrid', 48)}
           </div>
           <h3 className="text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-1 uppercase tracking-widest">{t('reports.mostExpensive')}</h3>
           {categoryTotals.length > 0 ? (
             <div className="flex items-center space-x-3">
               <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-white dark:bg-gray-900 shadow-sm" style={{ color: categoryTotals[0].color }}>
                 {getIcon(categoryTotals[0].icon, 18)}
               </div>
               <div className="text-xl font-black text-gray-900 dark:text-white truncate">
                 {categoryTotals[0].name}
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
        className="glass-card rounded-3xl shadow-sm overflow-hidden"
      >
        <div className="border-b border-gray-100 dark:border-white/5 px-4 py-3 flex space-x-2 overflow-x-auto hide-scrollbar bg-white/30 dark:bg-black/10">
          {CHART_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveChart(tab.id as ChartType)}
                className={cn(
                  "flex items-center space-x-2 px-4 py-2.5 rounded-2xl text-sm font-bold transition-all whitespace-nowrap",
                  activeChart === tab.id 
                    ? "bg-primary text-primary-foreground shadow-md shadow-primary/30" 
                    : "text-gray-600 dark:text-gray-400 hover:bg-white dark:hover:bg-gray-800"
                )}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeChart}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.3 }}
              className="w-full flex-col flex min-h-[400px]"
            >
              {activeChart === 'area' && (
                 <>
                   <div className="flex justify-between items-center mb-8">
                     <h3 className="text-lg font-bold text-gray-900 dark:text-white">{t('reports.trendTitle')}</h3>
                     <div className="flex items-center space-x-4 text-xs font-semibold text-gray-400 dark:text-gray-300">
                        <div className="flex items-center space-x-2">
                           <div className="w-3 h-3 rounded-full bg-blue-500"></div>
                           <span>{t('reports.expense')}</span>
                        </div>
                     </div>
                   </div>
                   {timeData.length > 0 ? (
                     <div className="w-full h-[350px]">
                       <ResponsiveContainer width="100%" height="100%">
                         <AreaChart data={timeData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                           <defs>
                             <linearGradient id="colorAmount" x1="0" y1="0" x2="0" y2="1">
                               <stop offset="5%" stopColor="var(--accent-color)" stopOpacity={0.4}/>
                               <stop offset="95%" stopColor="var(--accent-color)" stopOpacity={0}/>
                             </linearGradient>
                           </defs>
                           <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" opacity={0.1} />
                           <XAxis 
                             dataKey="label" 
                             axisLine={false} 
                             tickLine={false} 
                             tick={{ fontSize: 11, fill: '#64748b', fontWeight: 500 }} 
                             dy={10} 
                           />
                           <YAxis 
                             axisLine={false} 
                             tickLine={false} 
                             tick={{ fontSize: 11, fill: '#64748b', fontWeight: 500 }} 
                             tickFormatter={(value) => value >= 1000 ? `${value / 1000}k` : value}
                           />
                           <Tooltip
                             cursor={{ stroke: '#94a3b8', strokeWidth: 1, strokeDasharray: '4 4' }}
                             contentStyle={{ borderRadius: '16px', border: 'none', backgroundColor: 'rgba(255, 255, 255, 0.9)', backdropFilter: 'blur(10px)', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)' }}
                             formatter={(value: number) => [formatCurrency(value), t('reports.expense')]}
                             labelStyle={{ fontWeight: 800, marginBottom: '6px', color: '#1e293b' }}
                           />
                           <Area 
                             type="monotone" 
                             dataKey="amount" 
                             stroke="var(--accent-color)" 
                             strokeWidth={4}
                             dot={{ fill: 'var(--accent-color)', strokeWidth: 2, r: 5 }}
                             activeDot={{ r: 7, strokeWidth: 0 }}
                             fillOpacity={1} 
                             fill="url(#colorAmount)"
                           />
                         </AreaChart>
                       </ResponsiveContainer>
                     </div>
                   ) : (
                     <div className="flex-1 w-full flex items-center justify-center pb-8 border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl mt-4">
                       <p className="text-gray-400 dark:text-gray-500 font-medium italic">{t('reports.noReports')}</p>
                     </div>
                   )}
                 </>
              )}

              {activeChart === 'pie' && (
                 <>
                   <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-8 w-full text-left">{t('reports.distributionTitle')}</h3>
                   {categoryTotals.length > 0 ? (
                     <div className="w-full h-[350px] mt-4 relative">
                       <ResponsiveContainer width="100%" height="100%">
                         <PieChart>
                           <Pie
                             data={categoryTotals}
                             cx="50%"
                             cy="50%"
                             innerRadius="48%"
                             outerRadius="68%"
                             paddingAngle={8}
                             dataKey="amount"
                             stroke="none"
                           >
                             {categoryTotals.map((entry, index) => (
                               <Cell key={`cell-${index}`} fill={entry.color} />
                             ))}
                           </Pie>
                           <Tooltip 
                             formatter={(value: number) => formatCurrency(value)}
                             contentStyle={{ borderRadius: '16px', border: 'none', backgroundColor: 'rgba(255, 255, 255, 0.9)', backdropFilter: 'blur(10px)', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)' }}
                           />
                         </PieChart>
                       </ResponsiveContainer>
                       <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                         <span className="text-xs text-gray-400 dark:text-gray-300 font-bold uppercase tracking-wider">{t('reports.total')}</span>
                         <span className="text-3xl font-black text-gray-900 dark:text-white">{formatCurrency(totalExpense)}</span>
                       </div>
                     </div>
                   ) : (
                     <div className="flex-1 w-full flex items-center justify-center pb-8 border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl mt-4">
                       <p className="text-gray-400 dark:text-gray-500 font-medium italic">{t('reports.noReports')}</p>
                     </div>
                   )}
                 </>
              )}

              {activeChart === 'line' && (
                 <>
                   <div className="mb-8">
                     <h3 className="text-lg font-bold text-gray-900 dark:text-white">{t('reports.sampleTitle')}</h3>
                   </div>
                   <div className="w-full h-[350px]">
                     <ResponsiveContainer width="100%" height="100%">
                       <LineChart 
                         data={[
                           { day: '01', amount: 150000 },
                           { day: '02', amount: 300000 },
                           { day: '03', amount: 50000 },
                           { day: '04', amount: 20000 },
                           { day: '05', amount: 120000 },
                           { day: '06', amount: 450000 },
                           { day: '07', amount: 200000 },
                           { day: '08', amount: 500000 },
                           { day: '09', amount: 150000 },
                           { day: '10', amount: 80000 },
                           { day: '11', amount: 0 },
                           { day: '12', amount: 400000 },
                           { day: '13', amount: 350000 },
                           { day: '14', amount: 120000 },
                           { day: '15', amount: 250000 }
                         ]} 
                         margin={{ top: 20, right: 30, left: -10, bottom: 20 }}
                       >
                         <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" opacity={0.1} />
                         <XAxis 
                           dataKey="day" 
                           axisLine={false} 
                           tickLine={false} 
                           tick={{ fontSize: 11, fill: '#64748b', fontWeight: 500 }} 
                           dy={10}
                           label={{ value: 'Day', position: 'insideBottom', offset: -10, fill: '#94a3b8', fontSize: 11, fontWeight: 700 }}
                         />
                         <YAxis 
                           axisLine={false} 
                           tickLine={false} 
                           tick={{ fontSize: 11, fill: '#64748b', fontWeight: 500 }} 
                           tickFormatter={(value) => value >= 1000 ? `${value / 1000}k` : value}
                         />
                         <Tooltip
                           cursor={{ stroke: '#94a3b8', strokeWidth: 1, strokeDasharray: '4 4' }}
                           contentStyle={{ borderRadius: '16px', border: 'none', backgroundColor: 'rgba(255, 255, 255, 0.9)', backdropFilter: 'blur(10px)', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)' }}
                           formatter={(value: number) => [formatCurrency(value), t('reports.sample')]}
                         />
                         <Line 
                           type="monotone" 
                           dataKey="amount" 
                           stroke="#10b981" 
                           strokeWidth={4}
                           dot={{ fill: '#10b981', strokeWidth: 2, r: 5 }}
                           activeDot={{ r: 8, strokeWidth: 0 }}
                         />
                       </LineChart>
                     </ResponsiveContainer>
                   </div>
                 </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.div>
      
      <motion.div 
        variants={containerVariants}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true }}
        className="glass-card p-6 rounded-3xl shadow-sm border border-white/5"
      >
         <h3 className="text-[10px] font-bold text-gray-400 dark:text-gray-200 mb-6 uppercase tracking-widest">{t('reports.detailedAnalysis')}</h3>
         <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {categoryTotals.map(cat => (
              <motion.div 
                key={cat.id} 
                variants={itemVariants}
                whileHover={{ x: 2 }}
                className="flex items-center justify-between p-3.5 rounded-2xl border border-gray-200 dark:border-white/5 bg-white/40 dark:bg-gray-900/40 hover:bg-white dark:hover:bg-gray-800/80 transition-all cursor-default"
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
                             initial={{ width: 0 }}
                             whileInView={{ width: `${(cat.amount / totalExpense) * 100}%` }}
                             transition={{ duration: 1, delay: 0.2 }}
                             className="h-full rounded-full" 
                             style={{ backgroundColor: cat.color }}
                           />
                        </div>
                        <p className="text-[9px] text-gray-400 dark:text-gray-300 font-bold uppercase">{((cat.amount / totalExpense) * 100).toFixed(1)}%</p>
                     </div>
                   </div>
                </div>
                <div className="font-black text-gray-900 dark:text-white text-sm">
                  {formatCurrency(cat.amount)}
                </div>
              </motion.div>
            ))}
           {categoryTotals.length === 0 && (
              <motion.div variants={itemVariants} className="text-gray-400 dark:text-gray-500 italic text-sm col-span-1 sm:col-span-2 py-12 text-center border-2 border-dashed border-gray-100 dark:border-gray-800 rounded-3xl">
                {t('reports.noReports')}
              </motion.div>
           )}
         </div>
      </motion.div>
    </div>
  );
}
