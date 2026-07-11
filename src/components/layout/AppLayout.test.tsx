import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from './AppLayout';

const labels: Record<string, string> = {
  'nav.dashboard': 'Dashboard',
  'nav.reports': 'Reports',
  'nav.comparison': 'Comparison',
  'nav.settings': 'Settings',
  'nav.logout': 'Log out',
  'nav.expandSidebar': 'Expand sidebar',
  'nav.collapseSidebar': 'Collapse sidebar',
  'nav.switchLanguage': 'Switch language',
  'nav.switchTheme': 'Switch theme',
  'nav.skipToContent': 'Skip to main content',
  'privacy.show': 'Show amounts',
  'privacy.hide': 'Hide amounts',
  'settings.appearance': 'Appearance',
  'settings.light': 'Light',
  'settings.dark': 'Dark',
};

vi.mock('../../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn(), actualTheme: 'light' }),
}));
vi.mock('../../contexts/LanguageContext', () => ({
  useLanguage: () => ({ language: 'en', setLanguage: vi.fn(), t: (key: string) => labels[key] || key }),
}));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.mock('../../contexts/PrivacyContext', () => ({ usePrivacy: () => ({ privacyMode: false, togglePrivacyMode: vi.fn() }) }));
vi.mock('../../contexts/UndoContext', () => ({ useUndo: () => ({ canUndo: false, undoLastAction: vi.fn() }) }));

describe('AppLayout accessibility', () => {
  beforeEach(() => localStorage.setItem('sidebar-collapsed', 'true'));

  it('keeps collapsed navigation and utilities named and exposes a skip target', () => {
    render(<MemoryRouter><AppLayout /></MemoryRouter>);

    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(document.querySelector('a[aria-label="Dashboard"]')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Switch language' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Hide amounts' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Switch theme' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Log out' })).toHaveLength(1);
  });
});
