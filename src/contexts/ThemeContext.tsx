import React, { createContext, useContext, useEffect, useState } from 'react';

type Theme = 'light' | 'dark' | 'system';
const DEFAULT_ACCENT_COLOR = '#DF6247';

const normalizeAccentColor = (color: string) => /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_ACCENT_COLOR;
const normalizeTheme = (value: string | null, fallback: Theme): Theme => (
  value === 'light' || value === 'dark' || value === 'system' ? value : fallback
);

const getLuminance = (color: string) => {
  const hex = normalizeAccentColor(color).slice(1);
  const channels = [0, 2, 4].map(index => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
};

const getContrastRatio = (first: string, second: string) => {
  const lighter = Math.max(getLuminance(first), getLuminance(second));
  const darker = Math.min(getLuminance(first), getLuminance(second));
  return (lighter + 0.05) / (darker + 0.05);
};

const mixHex = (color: string, target: '#000000' | '#ffffff', amount: number) => {
  const sourceHex = normalizeAccentColor(color).slice(1);
  const targetHex = target.slice(1);
  const channels = [0, 2, 4].map(index => {
    const source = parseInt(sourceHex.slice(index, index + 2), 16);
    const destination = parseInt(targetHex.slice(index, index + 2), 16);
    return Math.round(source + (destination - source) * amount).toString(16).padStart(2, '0');
  });
  return `#${channels.join('')}`;
};

export function getReadableAccentText(color: string, theme: 'light' | 'dark') {
  const normalized = normalizeAccentColor(color);
  const background = theme === 'dark' ? '#292723' : '#F1EFEB';
  if (getContrastRatio(normalized, background) >= 4.5) return normalized;

  const target = theme === 'dark' ? '#ffffff' : '#000000';
  let low = 0;
  let high = 1;
  for (let index = 0; index < 16; index += 1) {
    const midpoint = (low + high) / 2;
    if (getContrastRatio(mixHex(normalized, target, midpoint), background) >= 4.5) high = midpoint;
    else low = midpoint;
  }
  return mixHex(normalized, target, high);
}

export function getReadableForeground(color: string) {
  const luminance = getLuminance(color);
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return blackContrast >= whiteContrast ? '#000000' : '#ffffff';
}

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
}

interface ThemeProviderState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  actualTheme: 'light' | 'dark';
  accentColor: string;
  setAccentColor: (color: string) => void;
}

const initialState: ThemeProviderState = {
  theme: 'system',
  setTheme: () => null,
  actualTheme: 'light',
  accentColor: DEFAULT_ACCENT_COLOR,
  setAccentColor: () => null,
};

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

export function ThemeProvider({
  children,
  defaultTheme = 'system',
  storageKey = 'vite-ui-theme',
  storageKeyAccent = 'vite-ui-accent',
  ...props
}: ThemeProviderProps & { storageKeyAccent?: string }) {
  const [theme, setTheme] = useState<Theme>(
    () => normalizeTheme(localStorage.getItem(storageKey), defaultTheme)
  );
  
  const [accentColor, setAccentColor] = useState<string>(
    () => normalizeAccentColor(localStorage.getItem(storageKeyAccent) || DEFAULT_ACCENT_COLOR)
  );

  const [actualTheme, setActualTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const root = window.document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      root.classList.remove('light', 'dark');

      if (theme === 'system') {
        const systemTheme = mediaQuery.matches ? 'dark' : 'light';
        root.classList.add(systemTheme);
        setActualTheme(systemTheme);
      } else {
        root.classList.add(theme);
        setActualTheme(theme);
      }
    };

    applyTheme();

    if (theme === 'system') {
      mediaQuery.addEventListener('change', applyTheme);
      return () => mediaQuery.removeEventListener('change', applyTheme);
    }
  }, [theme]);

  useEffect(() => {
    const root = window.document.documentElement;
    root.style.setProperty('--accent-color', accentColor);
    root.style.setProperty('--accent-foreground', getReadableForeground(accentColor));
    root.style.setProperty('--accent-text-color', getReadableAccentText(accentColor, actualTheme));
  }, [accentColor, actualTheme]);

  const value = {
    theme,
    setTheme: (theme: Theme) => {
      localStorage.setItem(storageKey, theme);
      setTheme(theme);
    },
    actualTheme,
    accentColor,
    setAccentColor: (color: string) => {
      const normalized = normalizeAccentColor(color);
      localStorage.setItem(storageKeyAccent, normalized);
      setAccentColor(normalized);
    }
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined)
    throw new Error('useTheme must be used within a ThemeProvider');

  return context;
};
