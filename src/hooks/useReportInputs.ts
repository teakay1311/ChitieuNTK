import { useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import type { OfflineExpenseDraft } from '../lib/offlineQueue';
import { parseAmount } from '../lib/utils';

export function useReportInputs(search: string, minAmount: string, maxAmount: string) {
  const values = useMemo(() => ({
    search: search.trim(),
    minAmount: parseAmount(minAmount) || undefined,
    maxAmount: parseAmount(maxAmount) || undefined,
  }), [search, minAmount, maxAmount]);
  const [applied, setApplied] = useState(values);
  const waiting = values.search !== applied.search
    || values.minAmount !== applied.minAmount || values.maxAmount !== applied.maxAmount;
  const valid = values.minAmount === undefined || values.maxAmount === undefined
    || values.minAmount <= values.maxAmount;
  useEffect(() => {
    if (!waiting || !valid) return;
    const timer = window.setTimeout(() => setApplied(values), 300);
    return () => window.clearTimeout(timer);
  }, [values, waiting, valid]);
  return { applied, waiting, valid };
}

export function usePendingReportIds(drafts: OfflineExpenseDraft[], userId?: string) {
  const key = [...new Set(drafts.filter(draft => draft.userId === userId).map(draft => draft.id))].sort().join(',');
  return useMemo(() => key ? key.split(',') : [], [key]);
}

export function useReportReady(ready: boolean) {
  const context = useOutletContext<{ reportReady: () => void } | null>();
  useEffect(() => {
    if (ready) context?.reportReady();
  }, [context, ready]);
}
