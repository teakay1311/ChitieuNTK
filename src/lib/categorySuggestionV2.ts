export const CATEGORY_SUGGESTION_CATALOG_VERSION = 'v1' as const;

export const SUGGESTION_INTENTS = [
  'food_drink',
  'groceries',
  'transport',
  'utilities',
  'housing',
  'healthcare',
] as const;

export type SuggestionIntent = typeof SUGGESTION_INTENTS[number];
export type SuggestionSource = 'personal_alias' | 'catalog' | 'learned_phrase' | 'learned_pattern';
export type SuggestionConfidence = 'high' | 'medium' | 'none';
export type SuggestionSignalKind = 'whole' | 'bigram' | 'token';

export type SuggestionCategory = {
  id: string;
  name: string;
  icon: string;
  color: string;
  suggestionIntent?: SuggestionIntent | null;
  hiddenAt?: string | null;
  archivedAt?: string | null;
  mergedIntoCategoryId?: string | null;
};

export type CategorySuggestionAlias = {
  id: string;
  categoryId: string;
  phrase: string;
  normalizedPhrase: string;
  deletedAt?: string | null;
};

export type CategorySuggestionEvidence = {
  categoryId: string;
  signalKind: SuggestionSignalKind;
  signalKey: string;
  observationCount: number;
  weightedCount: number;
  asOf: string;
  lastExpenseDate: string;
};

export type CategorySuggestionCandidate = {
  categoryId: string;
  score: number;
  source: SuggestionSource;
  reasonKey: string;
};

export type CategorySuggestionResult = {
  confidence: SuggestionConfidence;
  candidates: CategorySuggestionCandidate[];
  modelVersion: 2;
};

export type DerivedSuggestionSignal = {
  kind: SuggestionSignalKind;
  value: string;
  key: string;
};

const STOP_WORDS = new Set([
  'chi', 'thu', 'tien', 'thanh', 'toan', 'hoa', 'don', 'ngay', 'thang', 'nam',
  'hom', 'nay', 'qua', 'mai', 'cho', 'cua', 'voi', 'va', 'the', 'and', 'for', 'from',
  'mua', 'phi', 'lan', 'vnd',
]);

const CATALOG: Array<{ intent: SuggestionIntent; phrase: string }> = [
  { intent: 'food_drink', phrase: 'highlands coffee' },
  { intent: 'food_drink', phrase: 'starbucks' },
  { intent: 'food_drink', phrase: 'phuc long' },
  { intent: 'food_drink', phrase: 'the coffee house' },
  { intent: 'food_drink', phrase: 'kfc' },
  { intent: 'food_drink', phrase: 'jollibee' },
  { intent: 'food_drink', phrase: 'gong cha' },
  { intent: 'groceries', phrase: 'bach hoa xanh' },
  { intent: 'groceries', phrase: 'winmart' },
  { intent: 'groceries', phrase: 'winmart plus' },
  { intent: 'groceries', phrase: 'coop food' },
  { intent: 'transport', phrase: 'xanh sm' },
  { intent: 'transport', phrase: 'be bike' },
  { intent: 'transport', phrase: 'be car' },
  { intent: 'transport', phrase: 'mai linh' },
  { intent: 'transport', phrase: 'vinasun' },
  { intent: 'utilities', phrase: 'dien luc' },
  { intent: 'utilities', phrase: 'evn' },
  { intent: 'utilities', phrase: 'cap nuoc' },
  { intent: 'utilities', phrase: 'viettel telecom' },
  { intent: 'utilities', phrase: 'vnpt' },
  { intent: 'utilities', phrase: 'fpt telecom' },
  { intent: 'utilities', phrase: 'mobifone' },
  { intent: 'housing', phrase: 'tien thue nha' },
  { intent: 'housing', phrase: 'tien nha' },
  { intent: 'housing', phrase: 'tien tro' },
  { intent: 'healthcare', phrase: 'benh vien' },
  { intent: 'healthcare', phrase: 'phong kham' },
  { intent: 'healthcare', phrase: 'nha thuoc long chau' },
  { intent: 'healthcare', phrase: 'pharmacity' },
  { intent: 'healthcare', phrase: 'an khang pharmacy' },
];

const typeCaps: Record<SuggestionSignalKind, number> = {
  whole: 50,
  bigram: 25,
  token: 12,
};

export function isSuggestionCategorySelectable(category: SuggestionCategory) {
  return !category.hiddenAt && !category.archivedAt && !category.mergedIntoCategoryId;
}

export function normalizeCategorySuggestionText(value: string) {
  return value
    .trim()
    .toLocaleLowerCase('vi')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function getCategorySuggestionTokens(value: string) {
  return normalizeCategorySuggestionText(value)
    .split(' ')
    .filter(token => token.length >= 3 && !STOP_WORDS.has(token));
}

const matchesPhrase = (normalizedNote: string, normalizedPhrase: string) => {
  if (!normalizedNote || !normalizedPhrase) return false;
  return ` ${normalizedNote} `.includes(` ${normalizedPhrase} `);
};

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function deriveCategorySuggestionSignals(userId: string, note: string): Promise<DerivedSuggestionSignal[]> {
  const tokens = getCategorySuggestionTokens(note).slice(0, 12);
  const values: Array<{ kind: SuggestionSignalKind; value: string }> = tokens.map(value => ({ kind: 'token', value }));

  for (let index = 0; index < Math.min(tokens.length - 1, 10); index += 1) {
    values.push({ kind: 'bigram', value: `${tokens[index]} ${tokens[index + 1]}` });
  }

  const whole = tokens.join(' ');
  if (tokens.length >= 2 && tokens.length <= 6 && whole.length >= 5 && whole.length <= 60) {
    values.push({ kind: 'whole', value: whole });
  }

  return Promise.all(values.map(async signal => ({
    ...signal,
    key: await sha256(`${userId}|${signal.kind}|${signal.value}`),
  })));
}

function effectiveWeight(evidence: CategorySuggestionEvidence, now: Date) {
  const asOf = new Date(evidence.asOf).getTime();
  if (!Number.isFinite(asOf)) return 0;
  const ageDays = Math.max(0, (now.getTime() - asOf) / 86_400_000);
  return Math.max(0, evidence.weightedCount) * Math.exp((-Math.LN2 / 180) * ageDays);
}

function confidenceFor(candidates: CategorySuggestionCandidate[], learnedWholeCategories: Set<string>) {
  const best = candidates[0];
  if (!best) return 'none' as const;
  const runnerUp = candidates[1];
  const margin = best.score - (runnerUp?.score || 0);
  if (best.source === 'personal_alias') return 'high' as const;
  if (
    best.score >= 65
    && margin >= 20
    && (best.source === 'catalog' || learnedWholeCategories.has(best.categoryId))
  ) return 'high' as const;
  if (best.score >= 35 && margin >= 10 - 1e-9) return 'medium' as const;
  return 'none' as const;
}

export async function getCategorySuggestions({
  userId,
  note,
  categories,
  aliases,
  evidence,
  now = new Date(),
}: {
  userId: string;
  note: string;
  categories: SuggestionCategory[];
  aliases: CategorySuggestionAlias[];
  evidence: CategorySuggestionEvidence[];
  now?: Date;
}): Promise<CategorySuggestionResult> {
  const normalizedNote = normalizeCategorySuggestionText(note);
  const selectableCategories = categories.filter(isSuggestionCategorySelectable);
  if (!normalizedNote || selectableCategories.length === 0) {
    return { confidence: 'none', candidates: [], modelVersion: 2 };
  }

  const selectableIds = new Set(selectableCategories.map(category => category.id));
  const alias = aliases.find(item => !item.deletedAt
    && selectableIds.has(item.categoryId)
    && matchesPhrase(normalizedNote, item.normalizedPhrase));
  if (alias) {
    return {
      confidence: 'high',
      candidates: [{ categoryId: alias.categoryId, score: 100, source: 'personal_alias', reasonKey: 'alias' }],
      modelVersion: 2,
    };
  }

  const scores = new Map<string, { score: number; source: SuggestionSource; reasonKey: string }>();
  const setScore = (categoryId: string, score: number, source: SuggestionSource, reasonKey: string) => {
    if (!selectableIds.has(categoryId)) return;
    const current = scores.get(categoryId);
    if (!current || score > current.score) scores.set(categoryId, { score, source, reasonKey });
  };

  CATALOG.forEach(rule => {
    if (!matchesPhrase(normalizedNote, rule.phrase)) return;
    const category = selectableCategories.find(item => item.suggestionIntent === rule.intent);
    if (category) setScore(category.id, 65, 'catalog', 'catalog');
  });

  const signals = await deriveCategorySuggestionSignals(userId, note);
  const signalKinds = new Map(signals.map(signal => [signal.key, signal.kind]));
  const learnedTotals = new Map<string, number>();
  const learnedWholeCategories = new Set<string>();

  evidence.forEach(item => {
    const kind = signalKinds.get(item.signalKey);
    if (!kind || kind !== item.signalKind || !selectableIds.has(item.categoryId)) return;
    const reliability = Math.min(1, Math.log(1 + Math.max(0, item.observationCount)) / Math.log(4));
    const frequency = Math.min(1, effectiveWeight(item, now) / 3);
    const contribution = typeCaps[kind] * reliability * frequency;
    learnedTotals.set(item.categoryId, (learnedTotals.get(item.categoryId) || 0) + contribution);
    if (kind === 'whole' && item.observationCount >= 3 && effectiveWeight(item, now) >= 2) {
      learnedWholeCategories.add(item.categoryId);
    }
  });

  learnedTotals.forEach((total, categoryId) => {
    const learned = Math.min(85, total + (learnedWholeCategories.has(categoryId) ? 25 : 0));
    setScore(
      categoryId,
      learned,
      learnedWholeCategories.has(categoryId) ? 'learned_phrase' : 'learned_pattern',
      learnedWholeCategories.has(categoryId) ? 'learnedPhrase' : 'learning',
    );
  });

  const ranked = Array.from(scores.entries())
    .map(([categoryId, score]) => ({ categoryId, ...score }))
    .sort((left, right) => right.score - left.score || left.categoryId.localeCompare(right.categoryId));
  const candidates = ranked.slice(0, 3);
  const confidence = confidenceFor(candidates, learnedWholeCategories);

  return {
    confidence,
    candidates: confidence === 'none' ? [] : candidates,
    modelVersion: 2,
  };
}

export const getSuggestionCatalogRules = () => CATALOG.map(rule => ({ ...rule }));
