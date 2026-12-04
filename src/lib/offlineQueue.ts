import {
  syncOfflineExpenseDraft,
  fetchExpensesByIds,
  syncOfflineExpenseDraftV2,
  syncOfflineExpenseDraftV3,
  type ExpenseInput,
  type SuggestionContext,
} from './supabase';

export type OfflineExpenseDraft = ExpenseInput & {
  id: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  lastError?: string;
  suggestionContext?: SuggestionContext | null;
  suggestionProposalId?: string | null;
};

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
export const OFFLINE_QUEUE_EVENT = 'chi-tieu-ntk-offline-queue-change';

type OfflineExpenseDiscard = {
  id: string;
  userId: string;
  createdAt: string;
};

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
    && isValidIsoDate(value.createdAt);
};

const readAllDrafts = (): OfflineExpenseDraft[] => {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isOfflineExpenseDraft) : [];
  } catch {
    return [];
  }
};

const writeAllDrafts = (drafts: OfflineExpenseDraft[]) => {
  if (!canUseStorage()) return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
};

const readAllDiscards = (): OfflineExpenseDiscard[] => {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(DISCARD_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isOfflineExpenseDiscard) : [];
  } catch {
    return [];
  }
};

const writeAllDiscards = (discards: OfflineExpenseDiscard[]) => {
  if (!canUseStorage()) return;
  window.localStorage.setItem(DISCARD_STORAGE_KEY, JSON.stringify(discards));
  window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
};

const normalizeDraft = (userId: string, draft: ExpenseInput & { id: string; suggestionContext?: SuggestionContext | null; suggestionProposalId?: string | null }): OfflineExpenseDraft => {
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
  return readAllDrafts()
    .filter(draft => draft.userId === userId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export function getOfflineExpenseDiscards(userId: string) {
  return readAllDiscards().filter(discard => discard.userId === userId);
}

export function addOfflineExpenseDiscard(userId: string, id: string) {
  const discards = readAllDiscards();
  if (!discards.some(discard => discard.userId === userId && discard.id === id)) {
    discards.push({ id, userId, createdAt: new Date().toISOString() });
    writeAllDiscards(discards);
  }
  return getOfflineExpenseDiscards(userId);
}

export function removeOfflineExpenseDiscards(userId: string, ids: string[]) {
  const idSet = new Set(ids);
  writeAllDiscards(readAllDiscards().filter(discard => discard.userId !== userId || !idSet.has(discard.id)));
  return getOfflineExpenseDiscards(userId);
}

export function enqueueOfflineDrafts(userId: string, drafts: Array<ExpenseInput & { id: string; suggestionContext?: SuggestionContext | null; suggestionProposalId?: string | null }>) {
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
      if (validationError) {
        failed += 1;
        const latest = readAllDrafts();
        writeAllDrafts(latest.map(item => item.id === draft.id ? {
          ...item,
          attempts: item.attempts + 1,
          updatedAt: new Date().toISOString(),
          lastError: validationError,
        } : item));
        continue;
      }
      if (options.isCurrentUser?.() === false) break;
      if (!getOfflineDrafts(userId).some(item => item.id === draft.id)
        || getOfflineExpenseDiscards(userId).some(discard => discard.id === draft.id)) {
        continue;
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
      const status = draft.suggestionProposalId
        ? await syncOfflineExpenseDraftV3(syncInput)
        : draft.suggestionContext
          ? await syncOfflineExpenseDraftV2(syncInput)
          : await syncOfflineExpenseDraft(userId, syncInput);
      if (status === 'saved') synced += 1;
      removeOfflineDrafts(userId, [draft.id]);
    } catch (error) {
      if (isDuplicateIdError(error)) {
        const [existing] = await fetchExpensesByIds(userId, [draft.id]).catch(() => []);
        if (existing) {
          if (!existing.deletedAt) synced += 1;
          removeOfflineDrafts(userId, [draft.id]);
          continue;
        }
      }

      failed += 1;
      const latest = readAllDrafts();
      if (options.isCurrentUser?.() === false) break;
      const networkFailure = isNetworkLikeError(error);
      const message = networkFailure ? 'NETWORK_ERROR'
        : isRecord(error) && typeof error.message === 'string' ? error.message : String(error);
      writeAllDrafts(latest.map(item => item.id === draft.id ? {
        ...item,
        attempts: item.attempts + 1,
        updatedAt: new Date().toISOString(),
        lastError: message,
      } : item));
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
  for (const discard of discards) addOfflineExpenseDiscard(userId, discard.id);
  const cancelled = new Set(getOfflineExpenseDiscards(userId).map(item => item.id));
  const merged = new Map(readAllDrafts().map(draft => [draft.userId + ':' + draft.id, draft]));
  for (const draft of drafts) {
    const key = userId + ':' + draft.id;
    const existing = merged.get(key);
    if (!cancelled.has(draft.id) && (!existing || Date.parse(existing.updatedAt) < Date.parse(draft.updatedAt))) {
      merged.set(key, draft);
    }
  }
  writeAllDrafts([...merged.values()].filter(draft => draft.userId !== userId || !cancelled.has(draft.id)));
  return { imported: drafts.filter(draft => !cancelled.has(draft.id)).length, discards: discards.length };
}
