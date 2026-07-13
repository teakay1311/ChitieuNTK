import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { sendPasswordReset } from '../lib/supabase';
import { AuthLayout } from '../components/layout/AuthLayout';
import { useLanguage } from '../contexts/LanguageContext';
import { motion } from 'motion/react';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { t } = useLanguage();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);

    try {
      await sendPasswordReset(email.trim());
      setMessage(t('forgotPassword.successMessage'));
    } catch (err: any) {
      if (err.message?.toLowerCase().includes('not found')) {
        setError(t('forgotPassword.userNotFound'));
      } else {
        setError(t('forgotPassword.error'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={t('forgotPassword.title')}
      subtitle={t('forgotPassword.subtitle')}
    >
      <form className="space-y-5" onSubmit={handleSubmit}>
        {error && (
          <motion.div 
            role="alert"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 p-4 rounded-2xl text-sm text-center font-bold border border-rose-100 dark:border-rose-900/30"
          >
            {error}
          </motion.div>
        )}
        {message && (
          <motion.div 
            role="status"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400 p-4 rounded-2xl text-sm text-center font-bold border border-emerald-100 dark:border-emerald-900/30"
          >
            {message}
          </motion.div>
        )}
        
        <div>
          <label htmlFor="forgot-password-email" className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-2 ml-1">
            {t('forgotPassword.emailLabel')}
          </label>
          <div className="relative group">
            <input
              id="forgot-password-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="block w-full px-5 py-3.5 bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-white/5 rounded-2xl shadow-sm placeholder-gray-400 dark:placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent focus:bg-white dark:focus:bg-gray-900 transition-all sm:text-sm text-gray-900 dark:text-white"
              placeholder={t('forgotPassword.emailPlaceholder')}
            />
            <div className="absolute inset-0 rounded-2xl border-2 border-primary opacity-0 group-focus-within:opacity-10 pointer-events-none transition-opacity"></div>
          </div>
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={loading}
            className="w-full flex justify-center py-3.5 px-4 rounded-2xl shadow-xl shadow-primary/20 text-sm font-black text-primary-foreground bg-primary hover:bg-primary/90 hover:shadow-2xl hover:shadow-primary/30 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed transition-all transform active:scale-[0.98]"
          >
            {loading ? (
              <span className="flex items-center space-x-2">
                <div className="w-4 h-4 border-2 border-primary-foreground/30 border-t-primary-foreground rounded-full animate-spin"></div>
                <span>{t('forgotPassword.sending')}</span>
              </span>
            ) : t('forgotPassword.sendLink')}
          </button>
        </div>
      </form>

      <div className="mt-10 text-center">
        <Link to="/login" className="inline-flex min-h-10 items-center justify-center text-sm font-black text-primary hover:underline">
          {t('forgotPassword.backToLogin')}
        </Link>
      </div>
    </AuthLayout>
  );
}
