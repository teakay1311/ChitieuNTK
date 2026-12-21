import { RecoverDrafts } from './pages/RecoverDrafts';
import React, { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { PrivacyProvider } from './contexts/PrivacyContext';
import { UndoProvider } from './contexts/UndoContext';
import { OfflineSyncProvider } from './contexts/OfflineSyncContext';
import { FeedbackProvider, useFeedback } from './contexts/FeedbackContext';
import { AppLayout } from './components/layout/AppLayout';
import { Login } from './pages/Login';
import { Register } from './pages/Register';
import { ForgotPassword } from './pages/ForgotPassword';
import { AuthCallback } from './pages/AuthCallback';
import { ResetPassword } from './pages/ResetPassword';

const Dashboard = React.lazy(() => import('./pages/Dashboard').then(module => ({ default: module.Dashboard })));
const Reports = React.lazy(() => import('./pages/Reports').then(module => ({ default: module.Reports })));
const Comparison = React.lazy(() => import('./pages/Comparison').then(module => ({ default: module.Comparison })));
const Settings = React.lazy(() => import('./pages/Settings').then(module => ({ default: module.Settings })));

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, state, retryInitialization, logout } = useAuth();
  const location = useLocation();
  const { notify } = useFeedback();
  const { t } = useLanguage();

  if (loading) {
    return <div role="status" aria-live="polite" className="flex min-h-dvh items-center justify-center bg-[#F7F6F3] dark:bg-[#151412]">
      <span className="size-8 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
      <span className="sr-only">Loading</span>
    </div>;
  }

  if (state === 'initialization_error' || state === 'session_error') {
    return <main className="flex min-h-dvh items-center justify-center bg-[#F7F6F3] p-6 dark:bg-[#151412]">
      <section role="alert" className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm dark:border-rose-900/50 dark:bg-[#1c1b19]">
        <h1 className="text-lg font-semibold text-[#1F1E1B] dark:text-white">Không thể chuẩn bị tài khoản</h1>
        <p className="mt-2 text-sm text-[#6F6B64] dark:text-[#B8B2A9]">Hãy thử lại. Dữ liệu giao dịch của bạn chưa bị thay đổi.</p>
        <div className="mt-5 flex justify-center gap-3">
          <button type="button" onClick={() => void retryInitialization()} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Thử lại</button>
          <button type="button" onClick={() => { void logout().catch(() => notify(t('common.error'), 'error')); }} className="rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:border-gray-700 dark:text-gray-200">Đăng xuất</button>
        </div>
      </section>
    </main>;
  }

  if (!user) {
    const hashParams = new URLSearchParams(location.hash.startsWith('#') ? location.hash.slice(1) : location.hash);
    const authError = hashParams.get('error_code') || hashParams.get('error');
    if (authError) {
      const next = authError === 'otp_expired' ? 'otp_expired' : 'auth_link_invalid';
      return <Navigate to={`/login?authError=${next}`} replace />;
    }
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, state } = useAuth();

  if (loading && state !== 'bootstrapping') return null;

  if (user) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}

function AppRoutes() {
  const pageFallback = (
    <div className="min-h-[50vh] flex items-center justify-center">
      <div className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
    </div>
  );

  return (
    <Routes>
      <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
      <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />
      <Route path="/forgot-password" element={<PublicRoute><ForgotPassword /></PublicRoute>} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/recover-drafts" element={<RecoverDrafts />} />
      
      <Route path="/" element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        <Route index element={<Suspense fallback={pageFallback}><Dashboard /></Suspense>} />
        <Route path="reports" element={<Suspense fallback={pageFallback}><Reports /></Suspense>} />
        <Route path="comparison" element={<Suspense fallback={pageFallback}><Comparison /></Suspense>} />
        <Route path="settings" element={<Suspense fallback={pageFallback}><Settings /></Suspense>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <PrivacyProvider>
          <AuthProvider>
            <OfflineSyncProvider>
              <FeedbackProvider>
                <UndoProvider>
                  <MotionConfig reducedMotion="user" transition={{ duration: 0.16, ease: 'easeOut' }}>
                    <BrowserRouter>
                      <AppRoutes />
                    </BrowserRouter>
                  </MotionConfig>
                </UndoProvider>
              </FeedbackProvider>
            </OfflineSyncProvider>
          </AuthProvider>
        </PrivacyProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}
