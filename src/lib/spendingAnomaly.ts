import type { ExpenseLike } from './analytics';

export type SpendingAnomaly = {
  expenseId: string;
  fingerprint: string;
  severity: 'warning' | 'danger';
  amount: number;
  baseline: number;
  multiple: number;
  categoryId: string;
  date: string;
  timestamp: number;
  pending: boolean;
};

export type SpendingAlertPreferences = {
  seen: string[];
  dismissed: string[];
};

type AnomalyExpense = ExpenseLike & { id?: string; pending?: boolean };

const STORAGE_PREFIX = 'chi-tieu-ntk-spending-alerts-v1';
const MAX_PREFERENCES = 200;

const median = (values: number[]) => {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
};

export const getAnomalyFingerprint = (expense: AnomalyExpense) => [
  expense.id || 'draft',
  expense.categoryId || '',
  expense.amount,
  expense.date,
].join(':');

export function detectSpendingAnomaly(
  candidate: AnomalyExpense,
  history: ExpenseLike[]
): SpendingAnomaly | null {
  if (!candidate.categoryId || candidate.amount <= 0) return null;
  const referenceAmounts = history
    .filter(expense => expense.categoryId === candidate.categoryId
      && expense.amount > 0
      && (!candidate.id || expense.id !== candidate.id))
    .map(expense => expense.amount);
  if (referenceAmounts.length < 5) return null;

  const baseline = median(referenceAmounts);
  const multiple = baseline > 0 ? candidate.amount / baseline : 0;
  if (multiple < 2) return null;

  return {
    expenseId: candidate.id || '',
    fingerprint: getAnomalyFingerprint(candidate),
    severity: multiple >= 3 ? 'danger' : 'warning',
    amount: candidate.amount,
    baseline,
    multiple,
    categoryId: candidate.categoryId,
    date: candidate.date,
    timestamp: candidate.timestamp || 0,
    pending: Boolean(candidate.pending),
  };
}

export function buildSpendingAnomalies(candidates: AnomalyExpense[], history: ExpenseLike[]) {
  return candidates
    .map(expense => detectSpendingAnomaly(expense, history))
    .filter((item): item is SpendingAnomaly => Boolean(item))
    .sort((left, right) => right.date.localeCompare(left.date) || right.timestamp - left.timestamp || right.amount - left.amount);
}

const emptyPreferences = (): SpendingAlertPreferences => ({ seen: [], dismissed: [] });
const storageKey = (userId: string) => `${STORAGE_PREFIX}:${userId}`;

export function getSpendingAlertPreferences(userId: string): SpendingAlertPreferences {
  if (typeof window === 'undefined') return emptyPreferences();
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey(userId)) || 'null');
    return {
      seen: Array.isArray(parsed?.seen) ? parsed.seen.filter((item: unknown) => typeof item === 'string').slice(-MAX_PREFERENCES) : [],
      dismissed: Array.isArray(parsed?.dismissed) ? parsed.dismissed.filter((item: unknown) => typeof item === 'string').slice(-MAX_PREFERENCES) : [],
    };
  } catch {
    return emptyPreferences();
  }
}

export function setSpendingAlertPreferences(userId: string, preferences: SpendingAlertPreferences) {
  const next = {
    seen: Array.from(new Set(preferences.seen)).slice(-MAX_PREFERENCES),
    dismissed: Array.from(new Set(preferences.dismissed)).slice(-MAX_PREFERENCES),
  };
  if (typeof window !== 'undefined') window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
  return next;
}
