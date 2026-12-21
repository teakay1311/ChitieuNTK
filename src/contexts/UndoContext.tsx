import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLanguage } from './LanguageContext';

type UndoAction = {
  label: string;
  undo: () => Promise<void>;
};

interface UndoContextType {
  canUndo: boolean;
  registerUndo: (action: UndoAction) => void;
  undoLastAction: () => Promise<void>;
}

const UndoContext = createContext<UndoContextType | undefined>(undefined);

export function UndoProvider({ children }: { children: React.ReactNode }) {
  const { t } = useLanguage();
  const [lastAction, setLastAction] = useState<UndoAction | null>(null);
  const [message, setMessage] = useState('');
  const [undoing, setUndoing] = useState(false);
  const timerRef = useRef<number | null>(null);
  const actionRef = useRef<UndoAction | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  const clearTimer = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const registerUndo = useCallback((action: UndoAction) => {
    clearTimer();
    actionRef.current = action;
    setLastAction(action);
    setMessage(action.label);
    timerRef.current = window.setTimeout(() => {
      if (actionRef.current !== action) return;
      actionRef.current = null;
      setLastAction(null);
      setMessage('');
    }, 10000);
  }, []);

  const undoLastAction = useCallback(async () => {
    const action = actionRef.current;
    if (!action || busyRef.current) return;
    busyRef.current = true;
    setUndoing(true);
    clearTimer();
    try {
      await action.undo();
      if (!mountedRef.current || actionRef.current !== action) return;
      actionRef.current = null;
      setLastAction(null);
      setMessage(t('undo.done'));
      timerRef.current = window.setTimeout(() => setMessage(''), 2500);
    } catch (error) {
      console.error('Undo failed:', error);
      if (!mountedRef.current || actionRef.current !== action) return;
      setMessage(t('undo.failed'));
      timerRef.current = window.setTimeout(() => {
        if (actionRef.current !== action) return;
        actionRef.current = null;
        setLastAction(null);
        setMessage('');
      }, 3500);
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setUndoing(false);
    }
  }, [t]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; clearTimer(); };
  }, []);

  return (
    <UndoContext.Provider value={{ canUndo: Boolean(lastAction), registerUndo, undoLastAction }}>
      {children}
      {message && (
        <div role="status" aria-live="polite" className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-[#E6E2DC] bg-white px-4 py-3 shadow-lg dark:border-[#34312D] dark:bg-[#1C1B19] lg:bottom-8">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-black text-gray-900 dark:text-white">{message}</p>
            {lastAction && (
              <button
                type="button"
                onClick={undoLastAction}
                disabled={undoing}
                className="shrink-0 rounded-xl bg-primary px-4 py-2 text-xs font-black text-primary-foreground disabled:opacity-50"
              >
                {undoing ? t('undo.undoing') : t('undo.action')}
              </button>
            )}
          </div>
        </div>
      )}
    </UndoContext.Provider>
  );
}

export function useUndo() {
  const context = useContext(UndoContext);
  if (!context) {
    throw new Error('useUndo must be used within an UndoProvider');
  }
  return context;
}
