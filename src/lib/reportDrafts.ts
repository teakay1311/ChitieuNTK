import { isOfflineDraftDismissed, type OfflineDraftDismissal, type OfflineExpenseDiscard, type OfflineExpenseDraft } from './offlineQueue';
import type { CategoryRecord, ExpenseReportFilter, ExpenseReportSummary } from './backend';

export function reportContainsUnreconciledDiscards(
  summaries: readonly (ExpenseReportSummary | undefined)[],
  discards: readonly OfflineExpenseDiscard[],
  acknowledgedAtRequest: readonly string[],
  requestedIds: readonly string[],
  pageIds: readonly string[] = [],
) {
  return discards.some(({ id, neverSubmitted }) => {
    if (acknowledgedAtRequest.includes(id)) return false;
    if (pageIds.includes(id) || summaries.some(summary => summary?.includedPendingIds?.includes(id))) return true;
    if (neverSubmitted) return false;
    if (!requestedIds.includes(id)) return true;
    return summaries.some(summary => summary?.includedPendingIds === undefined
      && (summary?.savedPendingIds === undefined || summary.savedPendingIds.includes(id)));
  });
}

export function getReportDrafts(
  snapshot: OfflineExpenseDraft[] | undefined,
  current: OfflineExpenseDraft[],
  showNewDrafts: boolean,
  dismissals: readonly OfflineDraftDismissal[] = [],
) {
  const active = current.filter(draft => !isOfflineDraftDismissed(draft, dismissals));
  if (!snapshot) return active;
  // Retain a removed draft until the replacement snapshot can include its synced row.
  const latest = new Map(active.map(draft => [draft.id, draft]));
  const rows = snapshot.filter(draft => latest.has(draft.id) || !isOfflineDraftDismissed(draft, dismissals, true))
    .map(draft => latest.get(draft.id) ?? draft);
  if (!showNewDrafts) return rows;
  const known = new Set(snapshot.map(draft => draft.id));
  return [...rows, ...active.filter(draft => !known.has(draft.id))];
}

export function filterReportDrafts(
  drafts: OfflineExpenseDraft[],
  userId: string | undefined,
  filter: ExpenseReportFilter,
  categories: CategoryRecord[],
  excludedIds: readonly string[] = [],
) {
  if (!userId) return [];
  const excluded = new Set(excludedIds);
  const keyword = filter.search?.trim().toLowerCase().slice(0, 100) || '';
  const categoryNames = new Map(categories.map(category => [category.id, category.name.toLowerCase()]));
  return drafts.filter(draft =>
    draft.userId === userId && !excluded.has(draft.id)
    && draft.date >= filter.startDate && draft.date <= filter.endDate
    && (!filter.categoryId || draft.categoryId === filter.categoryId)
    && (filter.minAmount === undefined || draft.amount >= filter.minAmount)
    && (filter.maxAmount === undefined || draft.amount <= filter.maxAmount)
    && (!keyword || draft.note.toLowerCase().includes(keyword) || categoryNames.get(draft.categoryId)?.includes(keyword))
  );
}

export function addDraftsToReport(
  summary: ExpenseReportSummary | undefined,
  drafts: OfflineExpenseDraft[],
  bucket: 'day' | 'month',
): ExpenseReportSummary {
  const categories = new Map((summary?.categoryTotals || []).map(row => [row.categoryId, row.amount]));
  const periods = new Map((summary?.timeTotals || []).map(row => [row.bucket, row.amount]));
  let totalAmount = summary?.totalAmount ?? 0;
  let largestAmount = summary?.largestAmount ?? 0;
  for (const draft of drafts) {
    categories.set(draft.categoryId, (categories.get(draft.categoryId) || 0) + draft.amount);
    const period = bucket === 'month' ? draft.date.slice(0, 7) : draft.date;
    periods.set(period, (periods.get(period) || 0) + draft.amount);
    totalAmount += draft.amount;
    largestAmount = Math.max(largestAmount, draft.amount);
  }
  return {
    ...summary,
    totalAmount,
    largestAmount,
    transactionCount: (summary?.transactionCount ?? 0) + drafts.length,
    categoryTotals: [...categories].map(([categoryId, amount]) => ({ categoryId, amount })),
    timeTotals: [...periods].sort(([a], [b]) => a.localeCompare(b)).map(([bucket, amount]) => ({ bucket, amount })),
    populatedBucketCount: periods.size,
    inclusivePeriodDays: summary?.inclusivePeriodDays ?? 0,
  };
}
