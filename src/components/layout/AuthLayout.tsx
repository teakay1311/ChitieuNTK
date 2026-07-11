import React from 'react';
import { Wallet } from 'lucide-react';
import { motion } from 'motion/react';

interface AuthLayoutProps {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
}

export function AuthLayout({ children, title, subtitle }: AuthLayoutProps) {
  return (
    <div className="min-h-screen w-full flex items-start justify-center relative overflow-x-hidden overflow-y-auto px-4 py-4 pt-5 sm:items-center sm:py-8 font-sans selection:bg-primary/20 transition-colors">
      {/* Background Image with Slow Pan */}
      <div 
        className="absolute inset-0 bg-cover bg-center transition-transform duration-[40s] ease-linear scale-110 animate-slow-pan"
        style={{ backgroundImage: 'url("https://images.unsplash.com/photo-1497366216548-37526070297c?q=80&w=2069&auto=format&fit=crop")' }}
      />
      
      {/* Dynamic Overlays */}
      <div className="absolute inset-0 bg-gray-50/75 dark:bg-gray-950/85 backdrop-blur-[2px]"></div>
      <div className="absolute inset-0 bg-gradient-to-tr from-primary/10 via-transparent to-blue-500/10"></div>
      
      {/* Subtle Animated Orbs */}
      <div className="absolute top-[-10%] left-[-10%] hidden w-[50%] h-[50%] bg-primary/20 blur-[120px] rounded-full animate-pulse pointer-events-none sm:block"></div>
      <div className="absolute bottom-[-10%] right-[-10%] hidden w-[50%] h-[50%] bg-blue-600/10 blur-[120px] rounded-full animate-pulse [animation-delay:1s] pointer-events-none sm:block"></div>

      <main className="relative z-10 w-full max-w-md px-0 sm:px-6">
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="w-full bg-white/82 dark:bg-gray-900/82 backdrop-blur-2xl border border-white dark:border-white/10 rounded-3xl sm:rounded-[2.5rem] shadow-[0_20px_48px_-20px_rgba(0,0,0,0.28)] sm:shadow-[0_32px_64px_-16px_rgba(0,0,0,0.2)] overflow-hidden"
        >
          {/* Header */}
          <div className="pt-7 px-6 text-center sm:pt-10 sm:px-8">
            <motion.div 
              initial={{ scale: 0.8, rotate: -10 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", damping: 12 }}
              className="inline-flex items-center justify-center w-12 h-12 sm:w-14 sm:h-14 bg-primary rounded-2xl shadow-xl shadow-primary/30 mb-4 sm:mb-6"
            >
              <Wallet className="w-7 h-7 sm:w-8 sm:h-8 text-primary-foreground" />
            </motion.div>
            
            <h1 className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white tracking-tighter mb-2">{title}</h1>
            {subtitle && <p className="text-gray-500 dark:text-gray-400 text-sm font-medium">{subtitle}</p>}
          </div>

          {/* Content Area */}
          <div className="p-5 pb-6 sm:p-8 sm:pb-10">
            {children}
          </div>

          {/* Footer Branding */}
          <div className="pb-5 sm:pb-8 text-center border-t border-gray-100/50 dark:border-white/5 pt-4 sm:pt-6 mx-6 sm:mx-8">
             <p className="text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-[0.3em]">
               Chi Tiêu NTK • Smart Finance
             </p>
          </div>
        </motion.div>
      </main>
    </div>
  );
}
