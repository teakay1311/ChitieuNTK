const STORAGE_PREFIX = 'chi-tieu-ntk-default-expense-category:v1';

type CachedDefaultExpenseCategory = {
  categoryId: string;
  updatedAt: string;
};

const storageKey = (userId: string) => `${STORAGE_PREFIX}:${userId}`;

const isCachedPreference = (value: unknown): value is CachedDefaultExpenseCategory => (
  Boolean(value)
  && typeof value === 'object'
  && typeof (value as CachedDefaultExpenseCategory).categoryId === 'string'
  && typeof (value as CachedDefaultExpenseCategory).updatedAt === 'string'
);

export function readDefaultExpenseCategoryPreference(userId: string | undefined): CachedDefaultExpenseCategory | null {
  if (typeof window === 'undefined' || !userId) return null;

  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isCachedPreference(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeDefaultExpenseCategoryPreference(
  userId: string | undefined,
  categoryId: string | null | undefined,
  updatedAt: string | null | undefined,
) {
  if (typeof window === 'undefined' || !userId) return;

  try {
    if (!categoryId) {
      window.localStorage.removeItem(storageKey(userId));
      return;
    }
    window.localStorage.setItem(storageKey(userId), JSON.stringify({
      categoryId,
      updatedAt: updatedAt || new Date().toISOString(),
    } satisfies CachedDefaultExpenseCategory));
  } catch {
    // The Dashboard remains usable when storage is unavailable.
  }
}

export function clearDefaultExpenseCategoryPreference(userId: string | undefined) {
  if (typeof window === 'undefined' || !userId) return;

  try {
    window.localStorage.removeItem(storageKey(userId));
  } catch {
    // Logout and account switching must still succeed without storage access.
  }
}
