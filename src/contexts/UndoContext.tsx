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

  const clearTimer = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const registerUndo = useCallback((action: UndoAction) => {
    clearTimer();
    setLastAction(action);
    setMessage(action.label);
    timerRef.current = window.setTimeout(() => {
      setLastAction(null);
      setMessage('');
    }, 10000);
  }, []);

  const undoLastAction = useCallback(async () => {
    if (!lastAction || undoing) return;
    setUndoing(true);
    clearTimer();
    try {
      await lastAction.undo();
      setLastAction(null);
      setMessage(t('undo.done'));
      timerRef.current = window.setTimeout(() => setMessage(''), 2500);
    } catch (error) {
      console.error('Undo failed:', error);
      setMessage(t('undo.failed'));
      timerRef.current = window.setTimeout(() => setMessage(''), 3500);
    } finally {
      setUndoing(false);
    }
  }, [lastAction, t, undoing]);

  useEffect(() => () => clearTimer(), []);

  return (
    <UndoContext.Provider value={{ canUndo: Boolean(lastAction), registerUndo, undoLastAction }}>
      {children}
      {message && (
        <div role="status" aria-live="polite" className="fixed bottom-24 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border border-[#E6E2DC] bg-white px-4 py-3 shadow-lg dark:border-[#34312D] dark:bg-[#1C1B19] md:bottom-8">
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
