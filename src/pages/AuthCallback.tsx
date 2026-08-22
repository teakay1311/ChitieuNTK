import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { AuthLayout } from '../components/layout/AuthLayout';
import { useLanguage } from '../contexts/LanguageContext';
import { PASSWORD_RECOVERY_STORAGE_KEY, supabase } from '../lib/supabase';

function getHashParams(hash: string) {
  return new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
}

export function AuthCallback() {
  const { t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  const hashParams = useMemo(() => getHashParams(location.hash), [location.hash]);

  useEffect(() => {
    let mounted = true;

    const finishCallback = async () => {
      const errorCode = hashParams.get('error_code') || hashParams.get('error');
      const linkType = hashParams.get('type') || new URLSearchParams(location.search).get('type');

      if (errorCode) {
        const next = errorCode === 'otp_expired' ? 'otp_expired' : 'auth_link_invalid';
        navigate(`/login?authError=${next}`, { replace: true });
        return;
      }

      if (linkType === 'recovery') {
        sessionStorage.setItem(PASSWORD_RECOVERY_STORAGE_KEY, 'true');
        navigate(`/reset-password${location.hash}`, { replace: true });
        return;
      }

      if (linkType === 'signup') {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;

        if (data.session) {
          await supabase.auth.signOut();
          if (!mounted) return;
          navigate('/login?verified=1', { replace: true });
          return;
        }

        setError(t('auth.authLinkInvalid'));
        return;
      }

      setError(t('auth.authLinkInvalid'));
    };

    void finishCallback().catch((cause) => {
      if (!mounted) return;
      console.error('Failed to finish auth callback:', cause);
      setError(t('auth.authLinkInvalid'));
    });

    return () => {
      mounted = false;
    };
  }, [hashParams, location.hash, location.search, navigate, t]);

  return (
    <AuthLayout title={t('auth.verifyingEmailTitle')} subtitle={t('auth.verifyingEmailSubtitle')}>
      {error ? (
        <div className="space-y-5">
          <motion.div
            role="alert"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-rose-50 dark:bg-rose-900/20 text-rose-700 dark:text-rose-400 p-4 rounded-2xl text-sm text-center font-bold border border-rose-100 dark:border-rose-900/30"
          >
            {error}
          </motion.div>
          <Link
            to="/login"
            className="w-full flex justify-center py-3.5 px-4 rounded-2xl text-sm font-black text-primary bg-primary/5 dark:bg-primary/10 hover:bg-primary/10 dark:hover:bg-primary/20 transition-all border border-primary/10 dark:border-primary/20"
          >
            {t('forgotPassword.backToLogin')}
          </Link>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-4 py-8 text-center">
          <div className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
          <p className="text-sm font-bold text-gray-500 dark:text-gray-400">{t('auth.verifyingEmailSubtitle')}</p>
        </div>
      )}
    </AuthLayout>
  );
}
