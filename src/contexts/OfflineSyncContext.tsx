import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { discardOfflineExpenseDraft } from '../lib/backend';
import {
  addOfflineExpenseDiscard,
  enqueueOfflineDrafts,
  finishOfflineDraftDismissals,
  getOfflineExpenseDiscards,
  getOfflineDrafts,
  isNetworkLikeError,
  OFFLINE_QUEUE_EVENT,
  removeOfflineDrafts,
  removeOfflineExpenseDiscards,
  syncOfflineDrafts,
  updateOfflineDraft,
  type OfflineDraftInput,
  type OfflineExpenseDraft,
} from '../lib/offlineQueue';
import type { ExpenseInput } from '../lib/backend';

export type SyncStatus = 'synced' | 'saving' | 'error' | 'offline' | 'queued';

type OfflineSyncContextValue = {
  status: SyncStatus;
  drafts: OfflineExpenseDraft[];
  isSyncing: boolean;
  knownOffline: boolean;
  queueDrafts: (drafts: OfflineDraftInput[]) => void;
  syncNow: (ids?: string[]) => Promise<void>;
  retryDraft: (id: string) => Promise<void>;
  discardDraft: (id: string) => Promise<void>;
  updateDraft: (id: string, updates: Partial<ExpenseInput>) => void;
  refreshDrafts: () => void;
  waitForIdle: () => Promise<void>;
};

const OfflineSyncContext = createContext<OfflineSyncContextValue | undefined>(undefined);

const getInitialStatus = (draftCount: number): SyncStatus => {
  return draftCount > 0 ? 'queued' : 'synced';
};

export function OfflineSyncProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [drafts, setDrafts] = useState<OfflineExpenseDraft[]>([]);
  const [status, setStatus] = useState<SyncStatus>('synced');
  const [isSyncing, setIsSyncing] = useState(false);
  const syncingRef = useRef(false);
  const offlineRef = useRef(false);
  const currentUserId = useRef(user?.id);
  currentUserId.current = user?.id;
  const retryTimer = useRef<number | undefined>(undefined);
  const retriedNetwork = useRef(false);
  const [knownOffline, setKnownOffline] = useState(false);
  const ownedDrafts = useMemo(() => drafts.filter(draft => draft.userId === user?.id), [drafts, user?.id]);

  const refreshDrafts = useCallback(() => {
    if (user) finishOfflineDraftDismissals(user.id);
    const next = user ? getOfflineDrafts(user.id) : [];
    setDrafts(next);
    if (!syncingRef.current) {
      setStatus(current => {
        if (next.length === 0) return 'synced';
        return next.some(draft => draft.lastError) && current === 'error' ? 'error' : 'queued';
      });
    }
  }, [user]);

  const syncNow = useCallback(async (ids?: string[]): Promise<void> => {
    if (!user || syncingRef.current) return;
    if (offlineRef.current) {
      setStatus('offline');
      return;
    }

    const isCurrentUser = () => currentUserId.current === user.id;
    syncingRef.current = true;
    setIsSyncing(true);
    setStatus('saving');
    try {
      const discards = getOfflineExpenseDiscards(user.id);
      for (const discard of discards) {
        if (!isCurrentUser()) return;
        await discardOfflineExpenseDraft(user.id, discard.id);
        removeOfflineExpenseDiscards(user.id, [discard.id]);
      }

      const currentDrafts = getOfflineDrafts(user.id);
      const requested = ids ? currentDrafts.filter(draft => ids.includes(draft.id)) : currentDrafts;
      if (requested.length === 0) {
        refreshDrafts();
        return;
      }
      const result = await syncOfflineDrafts(user.id, { ids, isCurrentUser });
      if (!isCurrentUser()) return;
      setDrafts(result.remaining);
      if (result.remaining.some(draft => draft.lastError === 'NETWORK_ERROR')) {
        setStatus('offline');
        if (!retriedNetwork.current) {
          retriedNetwork.current = true;
          retryTimer.current = window.setTimeout(() => { if (isCurrentUser()) void syncNow(); }, 900);
        }
      } else {
        retriedNetwork.current = false;
        setStatus(result.remaining.length === 0 ? 'synced' : result.failed > 0 ? 'error' : 'queued');
      }
    } catch (error) {
      if (!isCurrentUser()) return;
      const latestDrafts = getOfflineDrafts(user.id);
      setDrafts(current => current.length === latestDrafts.length
        && current.every((draft, index) => draft.id === latestDrafts[index]?.id && draft.updatedAt === latestDrafts[index]?.updatedAt)
        ? current
        : latestDrafts);
      setStatus(isNetworkLikeError(error) ? 'offline' : 'error');
    } finally {
      syncingRef.current = false;
      setIsSyncing(false);
    }
  }, [refreshDrafts, user]);

  const queueDrafts = useCallback((newDrafts: OfflineDraftInput[]) => {
    if (!user || newDrafts.length === 0) return;
    const next = enqueueOfflineDrafts(user.id, newDrafts);
    setDrafts(next);
    setStatus(getInitialStatus(next.length));
    void syncNow(newDrafts.map(draft => draft.id));
  }, [syncNow, user]);

  const waitForIdle = useCallback(async () => {
    while (syncingRef.current) {
      await new Promise(resolve => window.setTimeout(resolve, 25));
    }
  }, []);

  const discardDraft = useCallback(async (id: string) => {
    if (!user) return;
    addOfflineExpenseDiscard(user.id, id);
    const next = removeOfflineDrafts(user.id, [id]);
    setDrafts(next);
    setStatus(getInitialStatus(next.length));
    try {
      await discardOfflineExpenseDraft(user.id, id);
      removeOfflineExpenseDiscards(user.id, [id]);
    } catch (error) {
      console.error('Failed to discard offline draft:', error);
    }
  }, [user]);

  const updateDraft = useCallback((id: string, updates: Partial<ExpenseInput>) => {
    if (!user) return;
    const next = updateOfflineDraft(user.id, id, updates);
    setDrafts(next);
    setStatus(getInitialStatus(next.length));
  }, [user]);

  const retryDraft = useCallback(async (id: string) => {
    await syncNow([id]);
  }, [syncNow, user]);

  useEffect(() => {
    refreshDrafts();
    window.addEventListener(OFFLINE_QUEUE_EVENT, refreshDrafts);
    window.addEventListener('storage', refreshDrafts);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refreshDrafts);
      window.removeEventListener('storage', refreshDrafts);
    };
  }, [refreshDrafts]);

  useEffect(() => {
    const handleOffline = () => {
      offlineRef.current = true;
      setKnownOffline(true);
    };
    retriedNetwork.current = false;
    if (user && getOfflineDrafts(user.id).some(draft => isNetworkLikeError(draft.lastError))) void syncNow();
    const handleOnline = () => {
      offlineRef.current = false;
      retriedNetwork.current = false;
      setKnownOffline(false);
      void syncNow();
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.clearTimeout(retryTimer.current);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [syncNow, user]);

  useEffect(() => {
    if (!user || syncingRef.current) return;
    if (offlineRef.current) {
      setStatus('offline');
      return;
    }
    const readyDraftIds = ownedDrafts.filter(draft => !draft.lastError).map(draft => draft.id);
    if (readyDraftIds.length > 0 || getOfflineExpenseDiscards(user.id).length > 0) void syncNow(readyDraftIds);
  }, [ownedDrafts, syncNow, user]);

  return (
    <OfflineSyncContext.Provider value={{
      status,
      drafts: ownedDrafts,
      isSyncing,
      knownOffline,
      queueDrafts,
      syncNow,
      retryDraft,
      discardDraft,
      updateDraft,
      refreshDrafts,
      waitForIdle,
    }}>
      {children}
    </OfflineSyncContext.Provider>
  );
}

export function useOfflineSync() {
  const context = useContext(OfflineSyncContext);
  if (!context) throw new Error('useOfflineSync must be used within an OfflineSyncProvider');
  return context;
}
