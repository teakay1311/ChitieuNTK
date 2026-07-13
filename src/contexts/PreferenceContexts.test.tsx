import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageProvider, useLanguage } from './LanguageContext';
import { ThemeProvider, useTheme } from './ThemeContext';

function LanguageProbe() {
  const { language, t } = useLanguage();
  return <span>{language}:{t('common.save')}</span>;
}

function ThemeProbe() {
  const { theme, actualTheme } = useTheme();
  return <span>{theme}:{actualTheme}</span>;
}

describe('stored appearance preferences', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('falls back to Vietnamese when the stored language is invalid', async () => {
    localStorage.setItem('app_lang', 'broken');
    render(<LanguageProvider><LanguageProbe /></LanguageProvider>);

    expect(screen.getByText('vi:Lưu')).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement.lang).toBe('vi'));
  });

  it('falls back to the configured theme when the stored theme is invalid', async () => {
    localStorage.setItem('vite-ui-theme', 'broken');
    render(<ThemeProvider defaultTheme="light"><ThemeProbe /></ThemeProvider>);

    await waitFor(() => expect(screen.getByText('light:light')).toBeInTheDocument());
    expect(document.documentElement).toHaveClass('light');
  });
});
