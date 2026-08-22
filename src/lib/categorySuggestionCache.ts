import { CATEGORY_SUGGESTION_CATALOG_VERSION, type CategorySuggestionAlias, type CategorySuggestionEvidence } from './categorySuggestionV2';

type CachedEvidence = CategorySuggestionEvidence & { cachedAt: string };
type SuggestionCache = {
  catalogVersion: typeof CATEGORY_SUGGESTION_CATALOG_VERSION;
  aliases: CategorySuggestionAlias[];
  evidence: Record<string, CachedEvidence>;
};

const CACHE_PREFIX = 'chi-tieu-ntk-category-suggestions-v2';
const EVIDENCE_TTL_MS = 5 * 60 * 1000;

const cacheKey = (userId: string) => `${CACHE_PREFIX}:${userId}:${CATEGORY_SUGGESTION_CATALOG_VERSION}`;

const emptyCache = (): SuggestionCache => ({
  catalogVersion: CATEGORY_SUGGESTION_CATALOG_VERSION,
  aliases: [],
  evidence: {},
});

export function readCategorySuggestionCache(userId: string): SuggestionCache {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    if (!raw) return emptyCache();
    const parsed = JSON.parse(raw) as Partial<SuggestionCache>;
    if (parsed.catalogVersion !== CATEGORY_SUGGESTION_CATALOG_VERSION) return emptyCache();
    return {
      catalogVersion: CATEGORY_SUGGESTION_CATALOG_VERSION,
      aliases: Array.isArray(parsed.aliases) ? parsed.aliases : [],
      evidence: parsed.evidence && typeof parsed.evidence === 'object' ? parsed.evidence : {},
    };
  } catch {
    return emptyCache();
  }
}

function writeCache(userId: string, cache: SuggestionCache) {
  try {
    localStorage.setItem(cacheKey(userId), JSON.stringify(cache));
  } catch {
    // Storage can be unavailable or full. Suggestions still work online.
  }
}

export function cacheCategorySuggestionAliases(userId: string, aliases: CategorySuggestionAlias[]) {
  const cache = readCategorySuggestionCache(userId);
  cache.aliases = aliases;
  writeCache(userId, cache);
}

export function cacheCategorySuggestionEvidence(userId: string, evidence: CategorySuggestionEvidence[]) {
  const cache = readCategorySuggestionCache(userId);
  const cachedAt = new Date().toISOString();
  evidence.forEach((item) => {
    cache.evidence[item.signalKey] = { ...item, cachedAt };
  });
  writeCache(userId, cache);
}

export function readFreshCategorySuggestionEvidence(userId: string, signalKeys: string[]) {
  const now = Date.now();
  const cache = readCategorySuggestionCache(userId);
  return signalKeys.flatMap((key) => {
    const item = cache.evidence[key];
    return item && now - new Date(item.cachedAt).getTime() <= EVIDENCE_TTL_MS ? [item] : [];
  });
}

export function clearCategorySuggestionCache(userId: string) {
  try {
    localStorage.removeItem(cacheKey(userId));
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}

export function clearCategorySuggestionEvidence(userId: string) {
  const cache = readCategorySuggestionCache(userId);
  cache.evidence = {};
  writeCache(userId, cache);
}
