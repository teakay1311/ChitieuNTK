export type CategoryMemoryEntry = {
  categoryId: string;
  count: number;
  lastUsedAt: string;
};

type CategoryMemoryStore = Record<string, Record<string, CategoryMemoryEntry>>;

const STORAGE_KEY = 'chi-tieu-ntk-category-memory-v1';
export const CATEGORY_MEMORY_EVENT = 'chi-tieu-ntk-category-memory-change';

const STOP_WORDS = new Set([
  'hom', 'nay', 'qua', 'today', 'yesterday', 'cho', 'cua', 'voi', 'the',
  'and', 'for', 'from', 'this', 'that', 'mua', 'tien', 'phi', 'lan',
  'ngay', 'ngaymai', 'mai', 'vnd',
]);

export const normalizeNoteText = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase();

export const getNoteMemoryTokens = (value: string) => normalizeNoteText(value)
  .replace(/[^a-z0-9\s]/g, ' ')
  .split(/\s+/)
  .map(token => token.trim())
  .filter(token => token.length >= 3 && !STOP_WORDS.has(token) && !/^\d+$/.test(token));

const canUseStorage = () => typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

const readStore = (): CategoryMemoryStore => {
  if (!canUseStorage()) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const writeStore = (store: CategoryMemoryStore) => {
  if (!canUseStorage()) return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  window.dispatchEvent(new CustomEvent(CATEGORY_MEMORY_EVENT));
};

export function recordCategoryMemory(userId: string, note: string, categoryId: string) {
  const tokens = getNoteMemoryTokens(note);
  if (!userId || !categoryId || tokens.length === 0) return;

  const store = readStore();
  const userStore = store[userId] || {};
  const now = new Date().toISOString();

  tokens.forEach(token => {
    const current = userStore[token];
    if (!current || current.categoryId !== categoryId) {
      userStore[token] = {
        categoryId,
        count: (current?.count || 0) + 1,
        lastUsedAt: now,
      };
    } else {
      userStore[token] = {
        ...current,
        count: current.count + 1,
        lastUsedAt: now,
      };
    }
  });

  store[userId] = userStore;
  writeStore(store);
}

export function getCategoryMemoryScores(userId: string, note: string) {
  const tokens = getNoteMemoryTokens(note);
  const store = readStore()[userId] || {};
  const scores = new Map<string, { score: number; tokens: string[] }>();

  tokens.forEach(token => {
    const entry = store[token];
    if (!entry) return;
    const current = scores.get(entry.categoryId) || { score: 0, tokens: [] };
    current.score += 50 + Math.min(entry.count, 10) * 5;
    current.tokens.push(token);
    scores.set(entry.categoryId, current);
  });

  return scores;
}

export function clearCategoryMemory(userId: string) {
  const store = readStore();
  delete store[userId];
  writeStore(store);
}
