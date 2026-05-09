import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { signInWithEmail, signInWithGoogle, signUpWithEmail } from '../lib/supabase';
import { AuthLayout } from '../components/layout/AuthLayout';
import { useLanguage } from '../contexts/LanguageContext';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { t } = useLanguage();

  const handleGoogleSignIn = async () => {
    setError('');
    try {
      await signInWithGoogle();
      navigate('/');
    } catch (err: any) {
      setError(t('auth.googleError') || 'Google sign in failed.');
    }
  };

  const handleTestLogin = async () => {
    setLoading(true);
    setError('');
    const testEmail = 'test@minami.demo';
    const testPass = '123456';
    
    try {
      await signInWithEmail(testEmail, testPass);
      navigate('/');
    } catch (err: any) {
      if (err.code === 'invalid_credentials' || err.message?.toLowerCase().includes('invalid')) {
        try {
          await signUpWithEmail(testEmail, testPass);
          navigate('/');
        } catch (createErr: any) {
          setError(t('auth.testCreateError') || 'Cannot create test account.');
        }
      } else {
        setError(t('auth.error') || 'An error occurred.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await signInWithEmail(email, password);
      navigate('/');
    } catch (err: any) {
      if (err.code === 'invalid_credentials' || err.message?.toLowerCase().includes('invalid')) {
        setError(t('auth.invalidCredentials') || 'Invalid email or password.');
      } else {
        setError(t('auth.error') || 'An error occurred.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout 
      title={t('auth.loginTitle')} 
      subtitle={t('auth.loginSubtitle')}
    >
      <form className="space-y-5" onSubmit={handleSubmit}>
        {error && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 p-4 rounded-2xl text-sm text-center font-bold border border-rose-100 dark:border-rose-900/30"
          >
            {error}
          </motion.div>
        )}
        
        <div className="space-y-4">
          <div>
            <label className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-2 ml-1">
              {t('auth.emailLabel')}
            </label>
            <div className="relative group">
              <input
                type="email"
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
              <label className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest">
                {t('auth.passwordLabel')}
              </label>
              <Link to="/forgot-password" title={t('auth.forgotPassword')} className="text-[10px] font-black text-primary uppercase tracking-widest hover:underline">
                {t('auth.forgotPassword')}
              </Link>
            </div>
            <div className="relative group">
              <input
                type="password"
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

        <div></div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={loading}
            className="w-full flex justify-center py-3.5 px-4 rounded-2xl shadow-xl shadow-primary/20 text-sm font-black text-white bg-primary hover:bg-primary/90 hover:shadow-2xl hover:shadow-primary/30 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed transition-all transform active:scale-[0.98]"
          >
            {loading ? (
              <span className="flex items-center space-x-2">
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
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
        
        <div className="relative py-4">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-gray-100 dark:border-white/5"></div>
          </div>
          <div className="relative flex justify-center text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">
            <span className="px-4 bg-white dark:bg-gray-950">{t('common.socialAuth')}</span>
          </div>
        </div>
        
        <div>
          <button
            type="button"
            onClick={handleGoogleSignIn}
            className="w-full flex items-center justify-center space-x-3 py-3.5 px-4 border border-gray-200 dark:border-white/10 rounded-2xl shadow-sm text-sm font-black text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-950 hover:bg-gray-50 dark:hover:bg-gray-800 transition-all active:scale-[0.98]"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                fill="#4285F4"
              />
              <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
              />
              <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                fill="#FBBC05"
              />
              <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
              />
            </svg>
            <span>{t('common.continueWithGoogle')}</span>
          </button>
        </div>
      </form>

      <div className="mt-10 text-center">
        <p className="text-sm font-bold text-gray-500 dark:text-gray-400">
          {t('common.newHere')} <Link to="/register" className="text-primary hover:underline font-black">{t('common.createAccount')}</Link>
        </p>
      </div>
    </AuthLayout>
  );
}
