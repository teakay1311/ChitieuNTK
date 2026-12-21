import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

type FeedbackKind = 'success' | 'info' | 'error';

type FeedbackMessage = {
  id: number;
  kind: FeedbackKind;
  message: string;
};

type FeedbackContextValue = {
  notify: (message: string, kind?: FeedbackKind) => void;
};

const FeedbackContext = createContext<FeedbackContextValue | undefined>(undefined);

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const timerRef = useRef<number | null>(null);

  const notify = useCallback((nextMessage: string, kind: FeedbackKind = 'info') => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    const next = { id: Date.now(), kind, message: nextMessage };
    setMessage(next);
    timerRef.current = window.setTimeout(() => setMessage(current => current?.id === next.id ? null : current), kind === 'error' ? 6000 : 3500);
  }, []);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  return (
    <FeedbackContext.Provider value={{ notify }}>
      {children}
      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          aria-live={message.kind === 'error' ? 'assertive' : 'polite'}
          className={`fixed top-[calc(1rem+env(safe-area-inset-top))] left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border px-4 py-3 text-sm font-semibold shadow-lg ${
            message.kind === 'error'
              ? 'border-rose-200 bg-rose-50/95 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/95 dark:text-rose-200'
              : message.kind === 'success'
                ? 'border-emerald-200 bg-emerald-50/95 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/95 dark:text-emerald-200'
                : 'border-gray-200 bg-white/95 text-gray-800 dark:border-gray-700 dark:bg-gray-900/95 dark:text-gray-100'
          }`}
        >
          {message.message}
        </div>
      )}
    </FeedbackContext.Provider>
  );
}

export function useFeedback() {
  const context = useContext(FeedbackContext);
  if (!context) throw new Error('useFeedback must be used within a FeedbackProvider');
  return context;
}
