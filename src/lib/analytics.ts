import { addDays, differenceInCalendarDays, endOfMonth, format, isValid, parseISO, startOfMonth, subDays, subMonths, subYears, type Locale } from 'date-fns';

export type ExpenseLike = {
  id?: string;
  amount: number;
  categoryId?: string | null;
  date: string;
  timestamp?: number;
  note?: string;
  pending?: boolean;
};

export type CategoryLike = {
  id: string;
  name: string;
  color: string;
  icon: string;
};

export type ComparisonMode = 'previous_period' | 'previous_month' | 'previous_year';

export type DateRange = {
  startDate: string;
  endDate: string;
};

export type CategoryTotal = {
  id: string;
  name: string;
  color: string;
  icon: string;
  amount: number;
  count: number;
};

export type CategoryComparison = CategoryTotal & {
  previousAmount: number;
  previousCount: number;
  delta: number;
  deltaPercent: number | null;
};

export const UNKNOWN_CATEGORY_ID = 'unknown';

const toDate = (value: string) => {
  const parsed = parseISO(value);
  return isValid(parsed) ? parsed : null;
};

export function getInclusiveDays(range: DateRange) {
  const start = toDate(range.startDate);
  const end = toDate(range.endDate);
  if (!start || !end) return 0;
  return Math.max(1, differenceInCalendarDays(end, start) + 1);
}

export function isValidDateRange(range: DateRange) {
  const start = toDate(range.startDate);
  const end = toDate(range.endDate);
  return Boolean(start && end && end >= start);
}

export function rangeToDateQuery(range: DateRange) {
  return isValidDateRange(range)
    ? { startDate: range.startDate, endDate: range.endDate }
    : null;
}

export function mergeExpensesWithPendingDrafts(
  savedExpenses: ExpenseLike[],
  drafts: ExpenseLike[],
  range: DateRange
) {
  if (!isValidDateRange(range)) return [];
  const savedIds = new Set(savedExpenses.map(expense => expense.id).filter(Boolean));
  const pending = drafts
    .filter(draft => draft.date >= range.startDate && draft.date <= range.endDate && !savedIds.has(draft.id))
    .map(draft => ({ ...draft, pending: true }));
  return [...savedExpenses, ...pending];
}

export function getComparisonRange(range: DateRange, mode: ComparisonMode): DateRange | null {
  const start = toDate(range.startDate);
  const end = toDate(range.endDate);
  if (!start || !end || end < start) return null;

  if (mode === 'previous_month') {
    const month = subMonths(start, 1);
    return {
      startDate: format(startOfMonth(month), 'yyyy-MM-dd'),
      endDate: format(endOfMonth(month), 'yyyy-MM-dd'),
    };
  }

  if (mode === 'previous_year') {
    return {
      startDate: format(subYears(start, 1), 'yyyy-MM-dd'),
      endDate: format(subYears(end, 1), 'yyyy-MM-dd'),
    };
  }

  const days = differenceInCalendarDays(end, start) + 1;
  const previousEnd = subDays(start, 1);
  return {
    startDate: format(subDays(previousEnd, days - 1), 'yyyy-MM-dd'),
    endDate: format(previousEnd, 'yyyy-MM-dd'),
  };
}

export function rangeToTimestamps(range: DateRange) {
  const startTimestamp = new Date(`${range.startDate}T00:00:00`).getTime();
  const endTimestamp = new Date(`${range.endDate}T23:59:59.999`).getTime();
  if (Number.isNaN(startTimestamp) || Number.isNaN(endTimestamp)) return null;
  return { startTimestamp, endTimestamp };
}

export function sumExpenses(expenses: ExpenseLike[]) {
  return expenses.reduce((sum, expense) => sum + expense.amount, 0);
}

export function largestExpense(expenses: ExpenseLike[]) {
  return expenses.reduce((largest, expense) => Math.max(largest, expense.amount), 0);
}

export function calculateDeltaPercent(current: number, previous: number) {
  if (previous <= 0) return current > 0 ? null : 0;
  return ((current - previous) / previous) * 100;
}

export function sumByCategory(expenses: ExpenseLike[], categories: CategoryLike[], unknownName: string): CategoryTotal[] {
  const categoryMap = new Map(categories.map(category => [category.id, category]));
  const totals = new Map<string, CategoryTotal>();

  expenses.forEach(expense => {
    const id = expense.categoryId || UNKNOWN_CATEGORY_ID;
    const category = categoryMap.get(id);
    const current = totals.get(id) || {
      id,
      name: category?.name || unknownName,
      color: category?.color || '#94a3b8',
      icon: category?.icon || 'HelpCircle',
      amount: 0,
      count: 0,
    };
    current.amount += expense.amount;
    current.count += 1;
    totals.set(id, current);
  });

  return Array.from(totals.values()).sort((a, b) => b.amount - a.amount);
}

export function compareCategoryTotals(current: CategoryTotal[], previous: CategoryTotal[]) {
  const previousMap = new Map(previous.map(category => [category.id, category]));
  const currentMap = new Map(current.map(category => [category.id, category]));
  const ids = new Set([...currentMap.keys(), ...previousMap.keys()]);

  return Array.from(ids).map(id => {
    const currentCategory = currentMap.get(id);
    const previousCategory = previousMap.get(id);
    const base = currentCategory || previousCategory;
    const currentAmount = currentCategory?.amount || 0;
    const previousAmount = previousCategory?.amount || 0;

    return {
      id,
      name: base?.name || id,
      color: base?.color || '#94a3b8',
      icon: base?.icon || 'HelpCircle',
      amount: currentAmount,
      count: currentCategory?.count || 0,
      previousAmount,
      previousCount: previousCategory?.count || 0,
      delta: currentAmount - previousAmount,
      deltaPercent: calculateDeltaPercent(currentAmount, previousAmount),
    } satisfies CategoryComparison;
  }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

export function getWeekdayTotals(expenses: ExpenseLike[], locale: Locale) {
  const totals = new Map<number, { label: string; amount: number; count: number }>();
  expenses.forEach(expense => {
    const parsed = toDate(expense.date);
    if (!parsed) return;
    const day = parsed.getDay();
    const current = totals.get(day) || {
      label: format(parsed, 'EEEE', { locale }),
      amount: 0,
      count: 0,
    };
    current.amount += expense.amount;
    current.count += 1;
    totals.set(day, current);
  });
  return Array.from(totals.values()).sort((a, b) => b.amount - a.amount);
}

export function eachDateInRange(range: DateRange) {
  const start = toDate(range.startDate);
  const end = toDate(range.endDate);
  if (!start || !end || end < start) return [];
  const days = differenceInCalendarDays(end, start);
  return Array.from({ length: days + 1 }, (_, index) => format(addDays(start, index), 'yyyy-MM-dd'));
}
