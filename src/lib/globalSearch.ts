import type { OfflineExpenseDraft } from './offlineQueue';
import type { CategoryRecord, ExpenseRecord } from './supabase';

export type SearchMatchReason = 'amount' | 'note' | 'category';

export type GlobalSearchItem = {
  kind: 'expense' | 'offlineDraft';
  expense: ExpenseRecord | OfflineExpenseDraft;
  category: Pick<CategoryRecord, 'id' | 'name' | 'icon' | 'color'> | null;
  matchReason: SearchMatchReason;
};

export type GlobalSearchPage = {
  items: GlobalSearchItem[];
  totalCount: number;
  nextOffset: number | null;
};

export const normalizeSearchText = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd')
  .replace(/Đ/g, 'D')
  .toLowerCase()
  .trim();

const getSearchMatch = (
  query: string,
  parsedAmount: number,
  expense: { amount: number; note?: string },
  categoryName = ''
): { reason: SearchMatchReason; rank: number } | null => {
  if (parsedAmount > 0 && expense.amount === parsedAmount) return { reason: 'amount', rank: 1 };
  const keyword = normalizeSearchText(query);
  if (!keyword) return null;
  const note = normalizeSearchText(expense.note || '');
  const category = normalizeSearchText(categoryName);
  if (note.startsWith(keyword)) return { reason: 'note', rank: 2 };
  if (category.startsWith(keyword)) return { reason: 'category', rank: 3 };
  if (note.includes(keyword)) return { reason: 'note', rank: 4 };
  if (category.includes(keyword)) return { reason: 'category', rank: 4 };
  return null;
};

export function getSearchMatchReason(
  query: string,
  parsedAmount: number,
  expense: { amount: number; note?: string },
  categoryName = ''
): SearchMatchReason | null {
  return getSearchMatch(query, parsedAmount, expense, categoryName)?.reason || null;
}

export function searchOfflineDrafts(
  drafts: OfflineExpenseDraft[],
  categories: CategoryRecord[],
  query: string,
  parsedAmount: number
): GlobalSearchItem[] {
  const categoryById = new Map(categories.map(category => [category.id, category]));
  return drafts
    .map(draft => {
      const category = categoryById.get(draft.categoryId) || null;
      const match = getSearchMatch(query, parsedAmount, draft, category?.name);
      return match ? { item: { kind: 'offlineDraft' as const, expense: draft, category, matchReason: match.reason }, rank: match.rank } : null;
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
    .sort((left, right) => left.rank - right.rank || right.item.expense.timestamp - left.item.expense.timestamp)
    .map(entry => entry.item);
}
