import React, { createContext, useContext, useEffect, useState } from 'react';
import { formatCurrency } from '../lib/utils';

interface PrivacyContextType {
  privacyMode: boolean;
  togglePrivacyMode: () => void;
  formatPrivateCurrency: (amount: number) => string;
}

const PrivacyContext = createContext<PrivacyContextType | undefined>(undefined);

export function PrivacyProvider({ children }: { children: React.ReactNode }) {
  const [privacyMode, setPrivacyMode] = useState(() => {
    return localStorage.getItem('privacy-mode') === 'true';
  });

  useEffect(() => {
    localStorage.setItem('privacy-mode', String(privacyMode));
  }, [privacyMode]);

  const togglePrivacyMode = () => setPrivacyMode((current) => !current);
  const formatPrivateCurrency = (amount: number) => privacyMode ? '••••••' : formatCurrency(amount);

  return (
    <PrivacyContext.Provider value={{ privacyMode, togglePrivacyMode, formatPrivateCurrency }}>
      {children}
    </PrivacyContext.Provider>
  );
}

export function usePrivacy() {
  const context = useContext(PrivacyContext);
  if (!context) {
    throw new Error('usePrivacy must be used within a PrivacyProvider');
  }
  return context;
}
