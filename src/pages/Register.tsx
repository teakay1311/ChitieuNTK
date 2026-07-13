import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { signUpWithEmail } from '../lib/supabase';
import { AuthLayout } from '../components/layout/AuthLayout';
import { useLanguage } from '../contexts/LanguageContext';

export function Register() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { t } = useLanguage();

  const getRegisterErrorMessage = (err: any) => {
    const message = String(err?.message || '').toLowerCase();
    const code = String(err?.code || '').toLowerCase();

    if (code === 'user_already_exists' || message.includes('already registered') || message.includes('already exists')) {
      return t('auth.emailInUse') || 'Email already in use.';
    }

    if (message.includes('signup') && (message.includes('disabled') || message.includes('not allowed'))) {
      return t('auth.signupDisabled');
    }

    if (message.includes('vite_supabase') || message.includes('environment variables') || message.includes('api key') || message.includes('invalid jwt') || message.includes('jwt')) {
      return t('auth.invalidApiKey');
    }

    if (message.includes('database') || message.includes('saving new user')) {
      return t('auth.databaseSignupError');
    }

    return err?.message || t('auth.error') || 'An error occurred.';
  };

  const isDuplicateSignup = (data: Awaited<ReturnType<typeof signUpWithEmail>>) => {
    const identities = data.user?.identities;
    return Array.isArray(identities) && identities.length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    
    if (password.length < 6) {
      setError(t('auth.passwordTooShort') || 'Password must be at least 6 characters.');
      return;
    }

    setLoading(true);

    try {
      const result = await signUpWithEmail(email.trim(), password);
      if (isDuplicateSignup(result)) {
        setError(t('auth.emailInUse') || 'Email already in use.');
        return;
      }

      if (result.session) {
        navigate('/');
        return;
      }

      setMessage(t('auth.confirmEmailMessage'));
      setPassword('');
    } catch (err: any) {
      setError(getRegisterErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={t('auth.registerTitle')}
      subtitle={t('auth.registerSubtitle')}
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
        
        <div className="space-y-4">
          <div>
            <label htmlFor="register-email" className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-2 ml-1">
              {t('auth.emailLabel')}
            </label>
            <div className="relative group">
              <input
                id="register-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="block w-full px-5 py-3.5 bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-white/5 rounded-2xl shadow-sm placeholder-gray-400 dark:placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent focus:bg-white dark:focus:bg-gray-900 transition-all sm:text-sm text-gray-900 dark:text-white"
                placeholder={t('auth.emailPlaceholder')}
              />
              <div className="absolute inset-0 rounded-2xl border-2 border-primary opacity-0 group-focus-within:opacity-10 pointer-events-none transition-opacity"></div>
            </div>
          </div>

          <div>
            <label htmlFor="register-password" className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-2 ml-1">
              {t('auth.passwordLabel')}
            </label>
            <div className="relative group">
              <input
                id="register-password"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="block w-full px-5 py-3.5 bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-white/5 rounded-2xl shadow-sm placeholder-gray-400 dark:placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent focus:bg-white dark:focus:bg-gray-900 transition-all sm:text-sm text-gray-900 dark:text-white"
                placeholder={t('auth.passwordPlaceholder')}
                minLength={6}
              />
              <div className="absolute inset-0 rounded-2xl border-2 border-primary opacity-0 group-focus-within:opacity-10 pointer-events-none transition-opacity"></div>
            </div>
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
                <span>{t('auth.creatingAccount')}</span>
              </span>
            ) : t('common.createAccount')}
          </button>
        </div>
      </form>

      <div className="mt-10 text-center">
        <p className="text-sm font-bold text-gray-500 dark:text-gray-400">
          {t('common.alreadyHaveAccount')} <Link to="/login" className="inline-flex min-h-10 items-center font-black text-primary hover:underline">{t('common.signIn')}</Link>
        </p>
      </div>
    </AuthLayout>
  );
}
