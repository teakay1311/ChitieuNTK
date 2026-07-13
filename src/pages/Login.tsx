import React, { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { signInWithEmail, signUpWithEmail } from '../lib/supabase';
import { AuthLayout } from '../components/layout/AuthLayout';
import { useLanguage } from '../contexts/LanguageContext';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useLanguage();
  const routeState = location.state as { from?: { pathname?: string; search?: string; hash?: string } } | null;
  const returnPath = routeState?.from?.pathname
    ? `${routeState.from.pathname}${routeState.from.search || ''}${routeState.from.hash || ''}`
    : '/';

  const getLoginErrorMessage = (err: any) => {
    const message = String(err?.message || '').toLowerCase();
    const code = String(err?.code || '').toLowerCase();

    if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
      return t('auth.invalidCredentials') || 'Invalid email or password.';
    }

    if (message.includes('vite_supabase') || message.includes('environment variables') || message.includes('api key') || message.includes('invalid jwt') || message.includes('jwt')) {
      return t('auth.invalidApiKey');
    }

    return err?.message || t('auth.error') || 'An error occurred.';
  };

  const handleTestLogin = async () => {
    setLoading(true);
    setError('');
    setSearchParams({});
    const testEmail = 'demo@example.com';
    const testPass = '123456';
    
    try {
      await signInWithEmail(testEmail, testPass);
      navigate(returnPath, { replace: true });
    } catch (err: any) {
      if (err.code === 'invalid_credentials' || err.message?.toLowerCase().includes('invalid')) {
        try {
          const result = await signUpWithEmail(testEmail, testPass);
          const identities = result.user?.identities;
          if (Array.isArray(identities) && identities.length === 0) {
            setError(t('auth.emailInUse') || 'Email already in use.');
            return;
          }
          if (result.session) {
            navigate(returnPath, { replace: true });
          } else {
            setError(t('auth.demoConfirmationRequired'));
          }
        } catch (createErr: any) {
          setError(getLoginErrorMessage(createErr) || t('auth.testCreateError') || 'Cannot create test account.');
        }
      } else {
        setError(getLoginErrorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSearchParams({});
    setLoading(true);

    try {
      await signInWithEmail(email, password);
      navigate(returnPath, { replace: true });
    } catch (err: any) {
      setError(getLoginErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const routeError = searchParams.get('authError');
  const displayedError = error || (routeError ? (
    routeError === 'otp_expired' ? t('auth.linkExpired') : t('auth.authLinkInvalid')
  ) : '');
  const infoMessage = !displayedError && searchParams.get('verified') === '1'
    ? t('auth.emailVerified')
    : !displayedError && searchParams.get('passwordReset') === '1'
      ? t('resetPassword.successMessage')
      : '';

  return (
    <AuthLayout 
      title={t('auth.loginTitle')} 
      subtitle={t('auth.loginSubtitle')}
    >
      <form className="space-y-5" onSubmit={handleSubmit}>
        {displayedError && (
          <motion.div 
            role="alert"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 p-4 rounded-2xl text-sm text-center font-bold border border-rose-100 dark:border-rose-900/30"
          >
            {displayedError}
          </motion.div>
        )}
        {infoMessage && (
          <motion.div 
            role="status"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400 p-4 rounded-2xl text-sm text-center font-bold border border-emerald-100 dark:border-emerald-900/30"
          >
            {infoMessage}
          </motion.div>
        )}
        
        <div className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-2 ml-1">
              {t('auth.emailLabel')}
            </label>
            <div className="relative group">
              <input
                id="login-email"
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
            <div className="flex items-center justify-between mb-2 ml-1">
              <label htmlFor="login-password" className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest">
                {t('auth.passwordLabel')}
              </label>
              <Link to="/forgot-password" title={t('auth.forgotPassword')} className="inline-flex min-h-10 items-center text-[10px] font-black text-primary uppercase tracking-widest hover:underline">
                {t('auth.forgotPassword')}
              </Link>
            </div>
            <div className="relative group">
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="block w-full px-5 py-3.5 bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-white/5 rounded-2xl shadow-sm placeholder-gray-400 dark:placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent focus:bg-white dark:focus:bg-gray-900 transition-all sm:text-sm text-gray-900 dark:text-white"
                placeholder={t('auth.passwordPlaceholder')}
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
                <span>{t('auth.signingIn')}</span>
              </span>
            ) : t('auth.loginTitle')}
          </button>
        </div>
        
        <div className="pt-1">
          <button
            type="button"
            onClick={handleTestLogin}
            disabled={loading}
            className="w-full flex justify-center py-3.5 px-4 rounded-2xl text-sm font-black text-primary bg-primary/5 dark:bg-primary/10 hover:bg-primary/10 dark:hover:bg-primary/20 transition-all border border-primary/10 dark:border-primary/20"
          >
            {t('common.tryDemo')}
          </button>
        </div>
      </form>

      <div className="mt-10 text-center">
        <p className="text-sm font-bold text-gray-500 dark:text-gray-400">
          {t('common.newHere')} <Link to="/register" className="inline-flex min-h-10 items-center font-black text-primary hover:underline">{t('common.createAccount')}</Link>
        </p>
      </div>
    </AuthLayout>
  );
}
