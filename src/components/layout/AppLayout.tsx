import React from 'react';
import { Outlet, NavLink, useLocation, Link } from 'react-router-dom';
import { BarChart3, LayoutDashboard, PieChart, Settings, Sun, Moon, LogOut, Wallet, ChevronLeft, ChevronRight, Languages, Eye, EyeOff } from 'lucide-react';
import { cn } from '../../lib/utils';
import { motion } from 'motion/react';
import { useTheme } from '../../contexts/ThemeContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useAuth } from '../../contexts/AuthContext';
import { usePrivacy } from '../../contexts/PrivacyContext';
import { useUndo } from '../../contexts/UndoContext';

export function AppLayout() {
  const location = useLocation();
  const { theme, setTheme, actualTheme } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const { logout } = useAuth();
  const { privacyMode, togglePrivacyMode } = usePrivacy();
  const { undoLastAction, canUndo } = useUndo();
  
  const navItems = [
    { path: '/', label: t('nav.dashboard'), icon: LayoutDashboard },
    { path: '/reports', label: t('nav.reports'), icon: PieChart },
    { path: '/comparison', label: t('nav.comparison'), icon: BarChart3 },
    { path: '/settings', label: t('nav.settings'), icon: Settings },
  ];

  const [isCollapsed, setIsCollapsed] = React.useState(() => {
    return localStorage.getItem('sidebar-collapsed') === 'true';
  });

  const toggleSidebar = () => {
    const newState = !isCollapsed;
    setIsCollapsed(newState);
    localStorage.setItem('sidebar-collapsed', String(newState));
  };

  const toggleTheme = () => {
    setTheme(actualTheme === 'dark' ? 'light' : 'dark');
  };

  const toggleLanguage = () => {
    setLanguage(language === 'vi' ? 'en' : 'vi');
  };

  React.useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tagName = target.tagName.toLowerCase();
      return tagName === 'input' || tagName === 'textarea' || tagName === 'select' || target.isContentEditable;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const isUndoShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey;
      if (!isUndoShortcut || isEditableTarget(event.target)) return;

      event.preventDefault();
      if (canUndo) {
        void undoLastAction();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canUndo, undoLastAction]);

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex flex-col lg:flex-row antialiased font-sans transition-colors duration-500">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[70] focus:rounded-xl focus:bg-primary focus:px-4 focus:py-3 focus:text-sm focus:font-bold focus:text-primary-foreground">
        {t('nav.skipToContent')}
      </a>
      {/* Mobile Nav - Bottom */}
      <nav className="lg:hidden fixed bottom-3 left-3 right-3 h-16 pb-safe bg-white/90 dark:bg-gray-900/90 backdrop-blur-xl border border-gray-200 dark:border-white/5 rounded-2xl shadow-2xl z-50 flex items-center justify-around px-2">
        {navItems.map((item) => {
          const isActive = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              className={cn(
                "flex min-w-0 flex-1 flex-col items-center justify-center space-y-1 py-1 px-2 rounded-xl transition-all",
                isActive 
                  ? "text-primary bg-primary/10" 
                  : "text-gray-500 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5"
              )}
            >
              <item.icon className={cn("w-5 h-5", isActive && "stroke-[2.5px]")} />
              <span className="max-w-full truncate text-[10px] font-black uppercase tracking-wider">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Header for Mobile */}
      <header className="lg:hidden sticky top-0 bg-white/90 dark:bg-gray-950/90 backdrop-blur-md border-b border-gray-200 dark:border-white/5 z-40 px-4 py-3 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-2">
          <div className="w-7 h-7 rounded-lg bg-primary flex items-center justify-center shadow-lg shadow-primary/30 shrink-0">
            <Wallet className="w-4 h-4 text-primary-foreground" />
          </div>
          <div className="text-base font-black tracking-tighter bg-gradient-to-br from-gray-900 to-gray-600 dark:from-white dark:to-gray-400 bg-clip-text text-transparent">
            Chi Tiêu NTK
          </div>
        </div>
        <div className="flex items-center space-x-2">
          <button
            onClick={togglePrivacyMode}
            aria-label={privacyMode ? t('privacy.show') : t('privacy.hide')}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-gray-100 dark:bg-gray-900 text-gray-500 transition-all border border-gray-200 dark:border-white/5"
          >
            {privacyMode ? <EyeOff className="w-4 h-4 text-primary" /> : <Eye className="w-4 h-4 text-primary" />}
          </button>
          <button 
            onClick={toggleLanguage}
            aria-label={t('nav.switchLanguage')}
            className="flex h-10 min-w-10 items-center justify-center rounded-xl bg-gray-100 dark:bg-gray-900 px-2 text-[10px] font-black uppercase text-gray-500 transition-all border border-gray-200 dark:border-white/5"
          >
            {language === 'vi' ? 'VI' : 'EN'}
          </button>
          <button 
            onClick={toggleTheme}
            aria-label={t('nav.switchTheme')}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-gray-100 dark:bg-gray-900 text-gray-500 transition-all border border-gray-200 dark:border-white/5"
          >
            {actualTheme === 'dark' ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4 text-primary" />}
          </button>
        </div>
      </header>

      {/* Desktop Nav - Sidebar */}
      <motion.nav 
        animate={{ width: isCollapsed ? 88 : 288 }}
        className="hidden lg:flex flex-col glass-card border-r border-gray-200 dark:border-white/5 h-screen sticky top-0 z-30 transition-none"
      >
        <div className={cn("p-8 relative", isCollapsed && "px-6")}>
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center shadow-lg shadow-primary/30 shrink-0">
              <Wallet className="w-5 h-5 text-primary-foreground" />
            </div>
            {!isCollapsed && (
              <motion.div
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                className="text-xl font-black tracking-tighter bg-gradient-to-br from-gray-900 to-gray-600 dark:from-white dark:to-gray-400 bg-clip-text text-transparent whitespace-nowrap"
              >
                Chi Tiêu NTK
              </motion.div>
            )}
          </div>
          
          <button 
            onClick={toggleSidebar}
            aria-label={isCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
            className="absolute -right-3 top-10 w-6 h-6 rounded-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 flex items-center justify-center shadow-sm text-gray-500 hover:text-primary transition-colors z-10"
          >
            {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex-1 px-4 space-y-2 mt-2 overflow-y-auto overflow-x-hidden hide-scrollbar mb-4">
          {navItems.map((item, index) => (
            <motion.div
              key={item.path}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: index * 0.1 }}
            >
              <NavLink
                to={item.path}
                aria-label={item.label}
                className={({ isActive }) =>
                  cn(
                    "flex items-center rounded-2xl transition-all duration-300 font-bold text-sm group relative overflow-hidden",
                    isCollapsed ? "justify-center p-3.5" : "px-4 py-3.5",
                    isActive 
                      ? "bg-primary text-primary-foreground shadow-xl shadow-primary/25 scale-[1.02]" 
                      : "text-gray-500 dark:text-gray-200 hover:bg-gray-100/50 dark:hover:bg-gray-800/50 hover:text-gray-900 dark:hover:text-gray-100"
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <item.icon className={cn("w-5 h-5 transition-transform group-hover:scale-110 shrink-0", !isCollapsed && "mr-3", isActive ? "text-primary-foreground" : "text-gray-400")} />
                    {!isCollapsed && <span>{item.label}</span>}
                  </>
                )}
              </NavLink>
            </motion.div>
          ))}
        </div>

        <div className={cn("p-6 border-t border-gray-100 dark:border-white/5 space-y-3 shrink-0", isCollapsed && "px-4")}>
          {!isCollapsed && (
            <div className="px-4 py-2">
               <p className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400 dark:text-white mb-1">{t('settings.appearance')}</p>
            </div>
          )}

          <motion.button
            whileHover={{ x: isCollapsed ? 0 : 4 }}
            onClick={toggleLanguage}
            aria-label={t('nav.switchLanguage')}
            className={cn(
              "flex items-center w-full rounded-2xl text-sm font-bold text-gray-500 dark:text-gray-200 hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition-all",
              isCollapsed ? "justify-center p-3" : "px-4 py-3"
            )}
          >
            <div className={cn("w-8 h-8 rounded-lg bg-gray-50 dark:bg-gray-900 flex items-center justify-center shrink-0", !isCollapsed && "mr-3")}>
               <Languages className="w-4 h-4 text-primary" />
            </div>
            {!isCollapsed && (
              <div className="flex items-center justify-between flex-1">
                <span>{language === 'vi' ? 'Tiếng Việt' : 'English'}</span>
                <span className="text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded-md uppercase">{language === 'vi' ? 'VI' : 'EN'}</span>
              </div>
            )}
          </motion.button>

          <motion.button
            whileHover={{ x: isCollapsed ? 0 : 4 }}
            onClick={togglePrivacyMode}
            aria-label={privacyMode ? t('privacy.show') : t('privacy.hide')}
            className={cn(
              "flex items-center w-full rounded-2xl text-sm font-bold text-gray-500 dark:text-gray-200 hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition-all",
              isCollapsed ? "justify-center p-3" : "px-4 py-3"
            )}
          >
            <div className={cn("w-8 h-8 rounded-lg bg-gray-50 dark:bg-gray-900 flex items-center justify-center shrink-0", !isCollapsed && "mr-3")}>
               {privacyMode ? <EyeOff className="w-4 h-4 text-primary" /> : <Eye className="w-4 h-4 text-primary" />}
            </div>
            {!isCollapsed && <span>{privacyMode ? t('privacy.show') : t('privacy.hide')}</span>}
          </motion.button>
          
          <motion.button
            whileHover={{ x: isCollapsed ? 0 : 4 }}
            onClick={toggleTheme}
            aria-label={t('nav.switchTheme')}
            className={cn(
              "flex items-center w-full rounded-2xl text-sm font-bold text-gray-500 dark:text-gray-200 hover:bg-gray-100/50 dark:hover:bg-gray-800/50 transition-all",
              isCollapsed ? "justify-center p-3" : "px-4 py-3"
            )}
          >
            <div className={cn("w-8 h-8 rounded-lg bg-gray-50 dark:bg-gray-900 flex items-center justify-center shrink-0", !isCollapsed && "mr-3")}>
               <motion.div
                 initial={false}
                 animate={{ rotate: actualTheme === 'dark' ? 180 : 0 }}
               >
                 {actualTheme === 'dark' ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4 text-primary" />}
               </motion.div>
            </div>
            {!isCollapsed && <span>{actualTheme === 'dark' ? t('settings.light') : t('settings.dark')}</span>}
          </motion.button>

          <motion.button
            whileHover={{ x: isCollapsed ? 0 : 4 }}
            onClick={logout}
            aria-label={t('nav.logout')}
            className={cn(
              "flex items-center w-full rounded-2xl text-sm font-bold text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition-all",
              isCollapsed ? "justify-center p-3" : "px-4 py-3"
            )}
          >
            <div className={cn("w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/30 flex items-center justify-center shrink-0", !isCollapsed && "mr-3")}>
               <LogOut className="w-4 h-4" />
            </div>
            {!isCollapsed && <span>{t('nav.logout')}</span>}
          </motion.button>
        </div>
      </motion.nav>

      {/* Main Content */}
      <main id="main-content" className="flex-1 pb-28 lg:pb-0 overflow-x-hidden relative">
        <div className="max-w-7xl mx-auto w-full relative min-h-screen">
          <div className="p-4 sm:p-5 lg:p-8">
            <Outlet />
          </div>
        </div>
      </main>
    </div>
  );
}
