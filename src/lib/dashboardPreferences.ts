import { areInsightsEnabled } from './insights';

export type DashboardBlockId =
  | 'monthlySummary'
  | 'recentTransactions'
  | 'personalInsights'
  | 'categoryAnalysis';

export type DashboardVisibility = Record<DashboardBlockId, boolean>;

export const DASHBOARD_VISIBILITY_EVENT = 'chi-tieu-ntk-dashboard-visibility-change';
const STORAGE_PREFIX = 'chi-tieu-ntk-dashboard-blocks-v1';

export const DEFAULT_DASHBOARD_VISIBILITY: DashboardVisibility = {
  monthlySummary: true,
  recentTransactions: true,
  personalInsights: true,
  categoryAnalysis: true,
};

const storageKey = (userId: string) => `${STORAGE_PREFIX}:${userId}`;

export function getDashboardVisibility(userId: string): DashboardVisibility {
  if (typeof window === 'undefined' || !userId) return { ...DEFAULT_DASHBOARD_VISIBILITY };

  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) {
      return { ...DEFAULT_DASHBOARD_VISIBILITY, personalInsights: areInsightsEnabled() };
    }
    const saved = JSON.parse(raw) as Partial<DashboardVisibility>;
    return {
      monthlySummary: saved.monthlySummary !== false,
      recentTransactions: saved.recentTransactions !== false,
      personalInsights: saved.personalInsights !== false,
      categoryAnalysis: saved.categoryAnalysis !== false,
    };
  } catch {
    return { ...DEFAULT_DASHBOARD_VISIBILITY, personalInsights: areInsightsEnabled() };
  }
}

export function setDashboardVisibility(userId: string, visibility: DashboardVisibility) {
  if (typeof window === 'undefined' || !userId) return;
  window.localStorage.setItem(storageKey(userId), JSON.stringify(visibility));
  window.dispatchEvent(new CustomEvent(DASHBOARD_VISIBILITY_EVENT, { detail: { userId } }));
}

export function setDashboardBlockVisibility(userId: string, blockId: DashboardBlockId, visible: boolean) {
  const next = { ...getDashboardVisibility(userId), [blockId]: visible };
  setDashboardVisibility(userId, next);
  return next;
}

export function resetDashboardVisibility(userId: string) {
  const next = { ...DEFAULT_DASHBOARD_VISIBILITY };
  setDashboardVisibility(userId, next);
  return next;
}
