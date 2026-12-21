import {
  syncOfflineExpenseDraft,
  fetchExpensesByIds,
  syncOfflineExpenseDraftV2,
  syncOfflineExpenseDraftV3,
  type ExpenseInput,
  type OfflineDraftSyncStatus,
  type SuggestionContext,
} from './backend';
import { expenseSaveKey } from './utils';

export type OfflineExpenseDraft = ExpenseInput & {
  id: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  lastError?: string;
  hasConfirmedConflict?: boolean;
  neverSubmitted?: boolean;
  suggestionContext?: SuggestionContext | null;
  suggestionProposalId?: string | null;
};

export type OfflineDraftInput = ExpenseInput & Pick<OfflineExpenseDraft, 'id' | 'neverSubmitted' | 'suggestionContext' | 'suggestionProposalId'>;

export type OfflineSyncResult = {
  synced: number;
  failed: number;
  remaining: OfflineExpenseDraft[];
};

export type OfflineSyncOptions = {
  ids?: string[];
  validateDraft?: (draft: OfflineExpenseDraft) => string | null | Promise<string | null>;
  isCurrentUser?: () => boolean;
};

const STORAGE_KEY = 'chi-tieu-ntk-offline-expenses-v1';
const DISCARD_STORAGE_KEY = 'chi-tieu-ntk-offline-expense-discards-v1';
const DISMISSAL_STORAGE_KEY = 'chi-tieu-ntk-offline-expense-dismissals-v1';
const DISMISSAL_EVENT = 'chi-tieu-ntk-offline-expense-dismissal-change';
export const OFFLINE_QUEUE_EVENT = 'chi-tieu-ntk-offline-queue-change';
export const OFFLINE_DRAFT_CONFLICT = 'OFFLINE_DRAFT_CONFLICT';

export type OfflineExpenseDiscard = {
  id: string;
  userId: string;
  createdAt: string;
  date?: string;
  categoryId?: string;
  neverSubmitted?: boolean;
};

export type OfflineDraftDismissal = Pick<OfflineExpenseDraft, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & { revision: string };

export const hasOfflineDraftConflict = (draft: OfflineExpenseDraft) =>
  draft.hasConfirmedConflict === true || draft.lastError === OFFLINE_DRAFT_CONFLICT;

export const offlineDraftRevision = (draft: OfflineExpenseDraft) =>
  JSON.stringify([draft.createdAt, draft.updatedAt, draft.timestamp, expenseSaveKey(draft.userId, draft)]);

const canUseStorage = () => typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object';
const isValidDate = (value: unknown) => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(new Date(`${value}T00:00:00`).getTime());
const isValidIsoDate = (value: unknown) => typeof value === 'string'
  && Number.isFinite(new Date(value).getTime());

const isOfflineExpenseDraft = (value: unknown): value is OfflineExpenseDraft => {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && value.id.length > 0
    && typeof value.userId === 'string' && value.userId.length > 0
    && typeof value.categoryId === 'string' && value.categoryId.length > 0
    && typeof value.amount === 'number' && Number.isFinite(value.amount) && value.amount > 0
    && isValidDate(value.date)
    && typeof value.timestamp === 'number' && Number.isFinite(value.timestamp)
    && typeof value.note === 'string'
    && isValidIsoDate(value.createdAt)
    && isValidIsoDate(value.updatedAt)
    && typeof value.attempts === 'number' && Number.isFinite(value.attempts) && value.attempts >= 0
    && (value.lastError === undefined || typeof value.lastError === 'string')
    && (value.hasConfirmedConflict === undefined || typeof value.hasConfirmedConflict === 'boolean')
    && (value.neverSubmitted === undefined || typeof value.neverSubmitted === 'boolean')
    && (value.suggestionContext === undefined || value.suggestionContext === null || (
      isRecord(value.suggestionContext)
      && typeof value.suggestionContext.suggestedCategoryId === 'string'
      && (value.suggestionContext.confidence === 'high' || value.suggestionContext.confidence === 'medium')
      && typeof value.suggestionContext.source === 'string'
    ))
    && (value.suggestionProposalId === undefined || value.suggestionProposalId === null || typeof value.suggestionProposalId === 'string');
};

const isOfflineExpenseDiscard = (value: unknown): value is OfflineExpenseDiscard => {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && value.id.length > 0
    && typeof value.userId === 'string' && value.userId.length > 0
    && isValidIsoDate(value.createdAt)
    && (value.neverSubmitted === undefined || typeof value.neverSubmitted === 'boolean')
    && (value.date === undefined || isValidDate(value.date))
    && (value.categoryId === undefined || (typeof value.categoryId === 'string' && value.categoryId.length > 0));
};

const readAllDrafts = (strict = false): OfflineExpenseDraft[] => {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isOfflineExpenseDraft) : [];
  } catch (error) {
    if (strict) throw error;
    return [];
  }
};

const writeAllDrafts = (drafts: OfflineExpenseDraft[]) => {
  if (!canUseStorage()) throw new Error('OFFLINE_STORAGE_UNAVAILABLE');
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
};

const parseDiscards = (raw: string | null): OfflineExpenseDiscard[] => {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isOfflineExpenseDiscard) : [];
  } catch {
    return [];
  }
};

const readAllDiscards = (): OfflineExpenseDiscard[] => {
  try {
    return canUseStorage() ? parseDiscards(window.localStorage.getItem(DISCARD_STORAGE_KEY)) : [];
  } catch {
    return [];
  }
};

const writeAllDiscards = (discards: OfflineExpenseDiscard[]) => {
  if (!canUseStorage()) return;
  window.localStorage.setItem(DISCARD_STORAGE_KEY, JSON.stringify(discards));
  window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
};

function parseDismissals(raw: string | null): OfflineDraftDismissal[] {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(item => isRecord(item) &&
      typeof item.id === 'string' && typeof item.userId === 'string' && typeof item.revision === 'string'
      && isValidIsoDate(item.createdAt) && isValidIsoDate(item.updatedAt)) : [];
  } catch {
    return [];
  }
}

function readDismissals() {
  try {
    return canUseStorage() ? parseDismissals(window.localStorage.getItem(DISMISSAL_STORAGE_KEY)) : [];
  } catch {
    return [];
  }
}

function writeDismissals(markers: OfflineDraftDismissal[]) {
  window.localStorage.setItem(DISMISSAL_STORAGE_KEY, JSON.stringify(markers));
  window.dispatchEvent(new CustomEvent(DISMISSAL_EVENT, { detail: markers }));
  window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
}

export function isOfflineDraftDismissed(draft: OfflineExpenseDraft, markers: readonly OfflineDraftDismissal[], includesOlder = false) {
  return markers.some(marker => marker.userId === draft.userId && marker.id === draft.id
    && (marker.revision === offlineDraftRevision(draft) || (includesOlder && marker.createdAt === draft.createdAt
      && Date.parse(draft.updatedAt) < Date.parse(marker.updatedAt))));
}

export function finishOfflineDraftDismissals(userId: string) {
  const markers = readDismissals().filter(marker => marker.userId === userId);
  if (!markers.length) return;
  try {
    const drafts = readAllDrafts(true);
    const remaining = drafts.filter(draft => !isOfflineDraftDismissed(draft, markers));
    if (remaining.length !== drafts.length) writeAllDrafts(remaining);
    const latest = readAllDrafts(true);
    const pending = readDismissals();
    const stillNeeded = pending.filter(marker => marker.userId !== userId
      || latest.some(draft => isOfflineDraftDismissed(draft, [marker])));
    if (stillNeeded.length !== pending.length) writeDismissals(stillNeeded);
  } catch {
    // The persisted marker keeps this revision out of the queue until cleanup can retry.
  }
}

export function dismissConflictingOfflineDraft(draft: OfflineExpenseDraft) {
  const latest = getOfflineDrafts(draft.userId).find(item => item.id === draft.id);
  const revision = offlineDraftRevision(draft);
  if (!latest || offlineDraftRevision(latest) !== revision || !hasOfflineDraftConflict(latest)) return false;
  const { id, userId, createdAt, updatedAt } = latest;
  writeDismissals([...readDismissals(), { id, userId, createdAt, updatedAt, revision }]);
  finishOfflineDraftDismissals(draft.userId);
  return true;
}

export function subscribeToOfflineDraftDismissals(userId: string, onDismissals: (markers: OfflineDraftDismissal[]) => void) {
  const publish = (markers: OfflineDraftDismissal[]) => onDismissals(
    markers.filter(marker => marker.userId === userId),
  );
  const onLocal = (event: Event) => publish((event as CustomEvent<OfflineDraftDismissal[]>).detail);
  const onStorage = (event: StorageEvent) => {
    if (event.key === DISMISSAL_STORAGE_KEY) publish(parseDismissals(event.newValue));
  };
  window.addEventListener(DISMISSAL_EVENT, onLocal);
  window.addEventListener('storage', onStorage);
  publish(readDismissals());
  return () => {
    window.removeEventListener(DISMISSAL_EVENT, onLocal);
    window.removeEventListener('storage', onStorage);
  };
}

const normalizeDraft = (userId: string, draft: OfflineDraftInput): OfflineExpenseDraft => {
  const now = new Date().toISOString();
  return {
    ...draft,
    userId,
    createdAt: now,
    updatedAt: now,
    attempts: 0,
  };
};

export function getOfflineDrafts(userId: string) {
  const dismissals = readDismissals();
  return readAllDrafts()
    .filter(draft => draft.userId === userId && !isOfflineDraftDismissed(draft, dismissals))
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export function getOfflineExpenseDiscards(userId: string) {
  return readAllDiscards().filter(discard => discard.userId === userId);
}

export function subscribeToOfflineExpenseDiscards(userId: string, onDiscards: (discards: OfflineExpenseDiscard[]) => void) {
  const readLocalDiscards = () => onDiscards(getOfflineExpenseDiscards(userId));
  const readStorageEvent = (event: StorageEvent) => {
    if (event.key !== DISCARD_STORAGE_KEY) return;
    // The writer may acknowledge and clear the marker before this tab reads localStorage.
    onDiscards(parseDiscards(event.newValue).filter(discard => discard.userId === userId));
  };
  window.addEventListener(OFFLINE_QUEUE_EVENT, readLocalDiscards);
  window.addEventListener('storage', readStorageEvent);
  readLocalDiscards();
  return () => {
    window.removeEventListener(OFFLINE_QUEUE_EVENT, readLocalDiscards);
    window.removeEventListener('storage', readStorageEvent);
  };
}

export function addOfflineExpenseDiscard(userId: string, id: string, metadata?: Pick<OfflineExpenseDiscard, 'date' | 'categoryId'>) {
  const discards = readAllDiscards();
  if (!discards.some(discard => discard.userId === userId && discard.id === id)) {
    const draft = getOfflineDrafts(userId).find(item => item.id === id);
    const marker: OfflineExpenseDiscard = {
      id, userId, createdAt: new Date().toISOString(),
      date: metadata?.date ?? draft?.date,
      categoryId: metadata?.categoryId ?? draft?.categoryId,
    };
    discards.push(marker);
    writeAllDiscards(discards);
    // Publish the cancellation first so sync can no longer start a write for this ID.
    if (!metadata && getOfflineDrafts(userId).some(item => item.id === id && item.neverSubmitted === true)) {
      try {
        writeAllDiscards(readAllDiscards().map(item => item.userId === userId && item.id === id
          && item.createdAt === marker.createdAt ? { ...item, neverSubmitted: true } : item));
      } catch {
        // A cancellation without this proof is still valid and will refresh the report.
      }
    }
  }
  return getOfflineExpenseDiscards(userId);
}

export function removeOfflineExpenseDiscards(userId: string, ids: string[]) {
  const idSet = new Set(ids);
  writeAllDiscards(readAllDiscards().filter(discard => discard.userId !== userId || !idSet.has(discard.id)));
  return getOfflineExpenseDiscards(userId);
}

export function enqueueOfflineDrafts(userId: string, drafts: OfflineDraftInput[]) {
  const current = readAllDrafts();
  const byId = new Map(current.map(draft => [draft.id, draft]));
  drafts.forEach(draft => {
    const previous = byId.get(draft.id);
    byId.set(draft.id, {
      ...(previous || normalizeDraft(userId, draft)),
      ...draft,
      userId,
      updatedAt: new Date().toISOString(),
      lastError: previous?.lastError,
      neverSubmitted: draft.neverSubmitted === true && (!previous || previous.neverSubmitted === true) ? true : undefined,
      attempts: previous?.attempts || 0,
    });
  });
  writeAllDrafts(Array.from(byId.values()));
  return getOfflineDrafts(userId);
}

export function removeOfflineDrafts(userId: string, ids: string[]) {
  const idSet = new Set(ids);
  writeAllDrafts(readAllDrafts().filter(draft => draft.userId !== userId || !idSet.has(draft.id)));
  return getOfflineDrafts(userId);
}

export function updateOfflineDraft(userId: string, id: string, updates: Partial<ExpenseInput>) {
  const now = new Date().toISOString();
  let changed = false;
  const drafts = readAllDrafts().map(draft => {
    if (draft.userId !== userId || draft.id !== id) return draft;
    changed = true;
    return {
      ...draft,
      ...updates,
      updatedAt: now,
      lastError: undefined,
      hasConfirmedConflict: hasOfflineDraftConflict(draft) || undefined,
    };
  });
  if (changed) writeAllDrafts(drafts);
  return getOfflineDrafts(userId);
}

export function replaceOfflineDraftCategory(userId: string, sourceCategoryId: string, targetCategoryId: string) {
  const now = new Date().toISOString();
  let changed = false;
  const drafts = readAllDrafts().map(draft => {
    if (draft.userId !== userId || draft.categoryId !== sourceCategoryId) return draft;
    changed = true;
    return {
      ...draft,
      categoryId: targetCategoryId,
      updatedAt: now,
      lastError: undefined,
      hasConfirmedConflict: hasOfflineDraftConflict(draft) || undefined,
    };
  });

  if (changed) writeAllDrafts(drafts);
  return getOfflineDrafts(userId);
}

export function isNetworkLikeError(error: unknown) {
  const details = isRecord(error)
    ? [error.message, error.details, error.hint].filter(value => typeof value === 'string').join(' ')
    : String(error);
  const message = error instanceof Error ? `${error.message} ${details}` : details;
  return /failed to fetch|fetch failed|network.?error|network request|timed? ?out|\boffline\b|(?:^|:\s*)load failed\b/i.test(message);
}

function isDuplicateIdError(error: unknown) {
  const err = error as { code?: string; message?: string; details?: string };
  const message = error instanceof Error ? error.message : `${err?.message || ''} ${err?.details || ''}`;
  return err?.code === '23505' || /duplicate key|already exists/i.test(message);
}

function recordDraftFailure(draft: OfflineExpenseDraft, message: string) {
  const drafts = readAllDrafts();
  const index = drafts.findIndex(item => item.userId === draft.userId && item.id === draft.id);
  const current = drafts[index];
  if (!current || isOfflineDraftDismissed(current, readDismissals())
    || getOfflineExpenseDiscards(draft.userId).some(discard => discard.id === draft.id)) return false;

  const sameRevision = offlineDraftRevision(current) === offlineDraftRevision(draft);
  if (!sameRevision && (message !== 'NETWORK_ERROR' || current.lastError)) {
    // A confirmed conflict concerns the saved UUID, even if the draft was edited during the request.
    if (message === OFFLINE_DRAFT_CONFLICT && !hasOfflineDraftConflict(current)) {
      drafts[index] = { ...current, hasConfirmedConflict: true };
      writeAllDrafts(drafts);
    }
    return false;
  }
  drafts[index] = {
    ...current,
    attempts: current.attempts + 1,
    updatedAt: new Date().toISOString(),
    lastError: message,
    hasConfirmedConflict: hasOfflineDraftConflict(current) || message === OFFLINE_DRAFT_CONFLICT || undefined,
  };
  writeAllDrafts(drafts);
  return true;
}

export async function syncOfflineDrafts(userId: string, options: OfflineSyncOptions = {}): Promise<OfflineSyncResult> {
  const requestedIds = options.ids ? new Set(options.ids) : null;
  const drafts = getOfflineDrafts(userId).filter(draft => !requestedIds || requestedIds.has(draft.id));
  let synced = 0;
  let failed = 0;

  for (const draft of drafts) {
    if (options.isCurrentUser?.() === false) break;
    try {
      if (getOfflineExpenseDiscards(userId).some(discard => discard.id === draft.id)) {
        removeOfflineDrafts(userId, [draft.id]);
        continue;
      }
      const validationError = await options.validateDraft?.(draft);
      if (options.isCurrentUser?.() === false) break;
      if (validationError) {
        if (recordDraftFailure(draft, validationError)) failed += 1;
        continue;
      }
      const beforeSend = getOfflineDrafts(userId).find(item => item.id === draft.id);
      if (!beforeSend || offlineDraftRevision(beforeSend) !== offlineDraftRevision(draft)
        || getOfflineExpenseDiscards(userId).some(discard => discard.id === draft.id)) {
        continue;
      }
      if (beforeSend.neverSubmitted === true) {
        writeAllDrafts(readAllDrafts().map(item => item.userId === userId && item.id === draft.id
          && offlineDraftRevision(item) === offlineDraftRevision(draft) ? { ...item, neverSubmitted: undefined } : item));
        if (!getOfflineDrafts(userId).some(item => item.id === draft.id
          && offlineDraftRevision(item) === offlineDraftRevision(draft) && item.neverSubmitted !== true)
          || getOfflineExpenseDiscards(userId).some(discard => discard.id === draft.id)) continue;
      }
      const syncInput = {
        id: draft.id,
        amount: draft.amount,
        categoryId: draft.categoryId,
        date: draft.date,
        timestamp: draft.timestamp,
        note: draft.note,
        suggestionContext: draft.suggestionContext,
        suggestionProposalId: draft.suggestionProposalId,
      };
      const submittedKey = expenseSaveKey(userId, draft);
      let status: OfflineDraftSyncStatus;
      try {
        status = draft.suggestionProposalId
          ? await syncOfflineExpenseDraftV3(syncInput)
          : draft.suggestionContext
            ? await syncOfflineExpenseDraftV2(syncInput)
            : await syncOfflineExpenseDraft(userId, syncInput);
      } catch (error) {
        if (!isDuplicateIdError(error) || options.isCurrentUser?.() === false) throw error;
        const [existing] = await fetchExpensesByIds(userId, [draft.id]).catch(() => []);
        if (!existing) throw error;
        if (!existing.deletedAt && expenseSaveKey(userId, existing) !== submittedKey) {
          throw new Error(OFFLINE_DRAFT_CONFLICT);
        }
        status = existing.deletedAt ? 'cancelled' : 'saved';
      }

      if (options.isCurrentUser?.() === false) break;
      const latest = getOfflineDrafts(userId).find(item => item.id === draft.id);
      if (!latest || getOfflineExpenseDiscards(userId).some(discard => discard.id === draft.id)) continue;
      if (status === 'cancelled' && offlineDraftRevision(latest) !== offlineDraftRevision(draft)) {
        if (recordDraftFailure(latest, 'EXPENSE_CANCELLED')) failed += 1;
        continue;
      }
      if (status === 'saved' && (expenseSaveKey(userId, latest) !== submittedKey
        || offlineDraftRevision(latest) !== offlineDraftRevision(draft))) {
        if (recordDraftFailure(latest, OFFLINE_DRAFT_CONFLICT)) failed += 1;
        continue;
      }
      removeOfflineDrafts(userId, [draft.id]);
      if (status === 'saved') synced += 1;
    } catch (error) {
      if (options.isCurrentUser?.() === false) break;
      const networkFailure = isNetworkLikeError(error);
      const message = networkFailure ? 'NETWORK_ERROR'
        : isRecord(error) && typeof error.message === 'string' ? error.message : String(error);
      if (!recordDraftFailure(draft, message)) continue;
      failed += 1;
      if (networkFailure) break;
    }
  }

  return {
    synced,
    failed,
    remaining: getOfflineDrafts(userId),
  };
}

export function mergeRecoveredDrafts(userId: string, bundle: { userId: string; drafts: unknown[]; discards: unknown[] }) {
  if (bundle.userId !== userId || !bundle.drafts.every(item => isOfflineExpenseDraft(item) && item.userId === userId)
    || !bundle.discards.every(item => isOfflineExpenseDiscard(item) && item.userId === userId)) {
    throw new Error('Invalid backup or account mismatch.');
  }
  const drafts = bundle.drafts as OfflineExpenseDraft[];
  const discards = bundle.discards as OfflineExpenseDiscard[];
  for (const discard of discards) addOfflineExpenseDiscard(userId, discard.id, discard);
  const cancelled = new Set(getOfflineExpenseDiscards(userId).map(item => item.id));
  const merged = new Map(readAllDrafts().map(draft => [draft.userId + ':' + draft.id, draft]));
  for (const draft of drafts) {
    const key = userId + ':' + draft.id;
    const existing = merged.get(key);
    if (!cancelled.has(draft.id) && (!existing || Date.parse(existing.updatedAt) < Date.parse(draft.updatedAt))) {
      merged.set(key, { ...draft, neverSubmitted: undefined });
    }
  }
  writeAllDrafts([...merged.values()].filter(draft => draft.userId !== userId || !cancelled.has(draft.id)));
  return { imported: drafts.filter(draft => !cancelled.has(draft.id)).length, discards: discards.length };
}
