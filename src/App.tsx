import React, { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { PrivacyProvider } from './contexts/PrivacyContext';
import { UndoProvider } from './contexts/UndoContext';
import { OfflineSyncProvider } from './contexts/OfflineSyncContext';
import { FeedbackProvider } from './contexts/FeedbackContext';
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
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return null;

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
  const { user, loading } = useAuth();

  if (loading) return null;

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
