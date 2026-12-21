import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { cloudAuth } from '../lib/cloudBackend';
import { AuthLayout } from '../components/layout/AuthLayout';
import { useLanguage } from '../contexts/LanguageContext';
import { PASSWORD_RECOVERY_STORAGE_KEY, updatePassword } from '../lib/backend';

export function ResetPassword() {
  const { t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const canReset = Boolean(new URLSearchParams(location.search).get('token'));
  const [loading, setLoading] = useState(false);
  const [resetSession, setResetSession] = useState<'signed_in' | 'unknown' | null>(null);

  const finishCloudReset = async () => {
    try {
      if (await cloudAuth.reconcilePasswordReset() === 'signed_out') {
        navigate('/login?passwordReset=1', { replace: true });
      } else {
        setResetSession('signed_in');
      }
    } catch {
      setResetSession('unknown');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password.length < 6) {
      setError(t('auth.passwordTooShort') || 'Password must be at least 6 characters.');
      return;
    }

    if (password !== confirmPassword) {
      setError(t('resetPassword.passwordsDoNotMatch'));
      return;
    }

    setLoading(true);
    try {
      await updatePassword(password);
      sessionStorage.removeItem(PASSWORD_RECOVERY_STORAGE_KEY);
      setPassword('');
      setConfirmPassword('');
      setResetSession('unknown');
      await finishCloudReset();
    } catch (err: any) {
      const message = String(err?.message || '').toLowerCase();
      if (message.includes('session') || message.includes('jwt')) {
        setError(t('resetPassword.sessionMissing'));
      } else {
        setError(t('resetPassword.error'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout title={t('resetPassword.title')} subtitle={t('resetPassword.subtitle')}>
      {resetSession ? (
        <div className="space-y-4">
          <p role="status">{t('resetPassword.passwordChanged')}</p>
          {resetSession === 'signed_in' ? <Link to="/">{t('nav.dashboard')}</Link> : (
            <button type="button" disabled={loading} onClick={async () => {
              setLoading(true);
              await finishCloudReset();
              setLoading(false);
            }}>{t('resetPassword.retrySessionCheck')}</button>
          )}
        </div>
      ) : (
        <form className="space-y-5" onSubmit={handleSubmit}>
          {(error || !canReset) && (
            <motion.div
              role="alert"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="bg-rose-50 dark:bg-rose-900/20 text-rose-700 dark:text-rose-400 p-4 rounded-2xl text-sm text-center font-bold border border-rose-100 dark:border-rose-900/30"
            >
              {error || t('resetPassword.sessionMissing')}
            </motion.div>
          )}

          {canReset && (
            <>
              <div className="space-y-4">
                <div>
                  <label htmlFor="reset-password-new" className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-2 ml-1">
                    {t('resetPassword.newPasswordLabel')}
                  </label>
                  <div className="relative group">
                    <input
                      id="reset-password-new"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="block w-full px-5 py-3.5 bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-white/5 rounded-2xl shadow-sm placeholder-gray-400 dark:placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent focus:bg-white dark:focus:bg-gray-900 transition-all sm:text-sm text-gray-900 dark:text-white"
                      placeholder={t('resetPassword.newPasswordPlaceholder')}
                      minLength={6}
                    />
                    <div className="absolute inset-0 rounded-2xl border-2 border-primary opacity-0 group-focus-within:opacity-10 pointer-events-none transition-opacity"></div>
                  </div>
                </div>

                <div>
                  <label htmlFor="reset-password-confirm" className="block text-[10px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-2 ml-1">
                    {t('resetPassword.confirmPasswordLabel')}
                  </label>
                  <div className="relative group">
                    <input
                      id="reset-password-confirm"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="block w-full px-5 py-3.5 bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-white/5 rounded-2xl shadow-sm placeholder-gray-400 dark:placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent focus:bg-white dark:focus:bg-gray-900 transition-all sm:text-sm text-gray-900 dark:text-white"
                      placeholder={t('resetPassword.confirmPasswordPlaceholder')}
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
                      <span>{t('resetPassword.updating')}</span>
                    </span>
                  ) : t('resetPassword.submit')}
                </button>
              </div>
            </>
          )}

          {!canReset && (
            <Link
              to="/forgot-password"
              className="w-full flex justify-center py-3.5 px-4 rounded-2xl text-sm font-black text-primary bg-primary/5 dark:bg-primary/10 hover:bg-primary/10 dark:hover:bg-primary/20 transition-all border border-primary/10 dark:border-primary/20"
            >
              {t('resetPassword.requestNewLink')}
            </Link>
          )}
        </form>
      )}
    </AuthLayout>
  );
}
