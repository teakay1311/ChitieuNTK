export type TabStateName = 'dashboard' | 'reports' | 'comparison' | 'settings';

const STORAGE_PREFIX = 'chi-tieu-ntk-tab-state-v1';

const storageKey = (userId: string, tab: TabStateName) => `${STORAGE_PREFIX}:${userId}:${tab}`;

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

export function readTabState<T extends Record<string, unknown>>(
  userId: string | undefined,
  tab: TabStateName,
  fallback: T,
): T {
  if (typeof window === 'undefined' || !userId) return fallback;

  try {
    const raw = window.sessionStorage.getItem(storageKey(userId, tab));
    if (!raw) return fallback;
    const saved = JSON.parse(raw);
    return isRecord(saved) ? { ...fallback, ...saved } : fallback;
  } catch {
    return fallback;
  }
}

export function writeTabState<T extends Record<string, unknown>>(
  userId: string | undefined,
  tab: TabStateName,
  value: T,
) {
  if (typeof window === 'undefined' || !userId) return;

  try {
    window.sessionStorage.setItem(storageKey(userId, tab), JSON.stringify(value));
  } catch {
    // Storage can be unavailable in private/restricted browser contexts.
  }
}

export function clearUserTabStates(userId: string | undefined) {
  if (typeof window === 'undefined' || !userId) return;
  const prefix = `${STORAGE_PREFIX}:${userId}:`;

  try {
    Object.keys(window.sessionStorage)
      .filter(key => key.startsWith(prefix))
      .forEach(key => window.sessionStorage.removeItem(key));
  } catch {
    // Logging out must still succeed when storage is unavailable.
  }
}
