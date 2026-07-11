import { parseSmartAmount } from './amountParser';
import { isCategorySelectable, type CategoryRecord } from './supabase';

export function resolveQueuedExpenseCategoryId(categories: CategoryRecord[], categoryId: string) {
  const category = categories.find(item => item.id === categoryId);
  if (category && isCategorySelectable(category)) return category.id;
  const target = category?.mergedIntoCategoryId
    ? categories.find(item => item.id === category.mergedIntoCategoryId)
    : null;
  return target && isCategorySelectable(target) ? target.id : null;
}

export function parseQueuedExpenseAmount(amount: number, amountInput?: string) {
  return parseSmartAmount(amountInput ?? String(amount || ''));
}
