import { useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  subscribeToOfflineDraftDismissals, subscribeToOfflineExpenseDiscards,
  type OfflineDraftDismissal, type OfflineExpenseDiscard, type OfflineExpenseDraft,
} from '../lib/offlineQueue';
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

const noDiscards: { markers: OfflineExpenseDiscard[]; pending: string[] } = { markers: [], pending: [] };
const noDismissals: OfflineDraftDismissal[] = [];

export function useReportDismissals(userId?: string) {
  const [seen, setSeen] = useState<{ userId: string; markers: OfflineDraftDismissal[] }>();
  useEffect(() => {
    setSeen(undefined);
    if (!userId) return;
    return subscribeToOfflineDraftDismissals(userId, markers => {
      if (!markers.length) return;
      setSeen(current => {
        const previous = current?.userId === userId ? current.markers : [];
        const added = markers.filter(marker => !previous.some(item => item.id === marker.id && item.revision === marker.revision));
        return added.length ? { userId, markers: [...previous, ...added] } : current;
      });
    });
  }, [userId]);
  return seen?.userId === userId ? seen?.markers ?? noDismissals : noDismissals;
}

export function useReportDiscards(userId?: string) {
  const [seen, setSeen] = useState<typeof noDiscards & { userId: string }>();
  useEffect(() => {
    if (!userId) {
      setSeen(undefined);
      return;
    }
    // Keep the markers for this mount so an older response cannot restore a draft.
    return subscribeToOfflineExpenseDiscards(userId, markers => {
      const pending = markers.map(marker => marker.id);
      setSeen(current => {
        if (!current && !pending.length) return current;
        if (current?.userId !== userId) return { userId, markers, pending };
        const remembered = new Map(current.markers.map(marker => [marker.id, marker]));
        let changed = pending.length !== current.pending.length
          || pending.some((id, index) => id !== current.pending[index]);
        for (const marker of markers) {
          const previous = remembered.get(marker.id);
          if (previous?.createdAt === marker.createdAt && previous.neverSubmitted === marker.neverSubmitted) continue;
          remembered.set(marker.id, marker);
          changed = true;
        }
        return changed ? { userId, markers: [...remembered.values()], pending } : current;
      });
    });
  }, [userId]);
  const discards = seen?.userId === userId ? seen ?? noDiscards : noDiscards;
  return useMemo(() => ({ ...discards, ids: discards.markers.map(marker => marker.id) }), [discards]);
}

export function useReportReady(ready: boolean) {
  const context = useOutletContext<{ reportReady: () => void } | null>();
  useEffect(() => {
    if (ready) context?.reportReady();
  }, [context, ready]);
}
