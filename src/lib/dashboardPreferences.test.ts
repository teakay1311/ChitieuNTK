import { beforeEach, describe, expect, it } from 'vitest';
import { INSIGHTS_ENABLED_STORAGE_KEY } from './insights';
import {
  DEFAULT_DASHBOARD_VISIBILITY,
  getDashboardVisibility,
  resetDashboardVisibility,
  setDashboardBlockVisibility,
} from './dashboardPreferences';

describe('dashboard preferences', () => {
  beforeEach(() => localStorage.clear());

  it('keeps visibility isolated by account and survives reload reads', () => {
    setDashboardBlockVisibility('user-a', 'personalInsights', false);
    expect(getDashboardVisibility('user-a').personalInsights).toBe(false);
    expect(getDashboardVisibility('user-b').personalInsights).toBe(true);
  });

  it('uses the legacy insight preference only for initial migration', () => {
    localStorage.setItem(INSIGHTS_ENABLED_STORAGE_KEY, 'false');
    expect(getDashboardVisibility('user-a').personalInsights).toBe(false);
    setDashboardBlockVisibility('user-a', 'personalInsights', true);
    expect(getDashboardVisibility('user-a').personalInsights).toBe(true);
  });

  it('falls back safely for malformed storage', () => {
    localStorage.setItem('chi-tieu-ntk-dashboard-blocks-v1:user-a', '{bad json');
    expect(getDashboardVisibility('user-a')).toEqual(DEFAULT_DASHBOARD_VISIBILITY);
  });

  it('restores every optional block', () => {
    setDashboardBlockVisibility('user-a', 'recentTransactions', false);
    expect(resetDashboardVisibility('user-a')).toEqual(DEFAULT_DASHBOARD_VISIBILITY);
  });
});
