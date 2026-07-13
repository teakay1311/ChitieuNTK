import { getCategoryMemoryScores, getNoteMemoryTokens } from './categoryMemory';

export type CategoryScoreCategory = {
  id: string;
  name: string;
  color: string;
  icon: string;
};

export type CategoryScoreExpense = {
  categoryId?: string | null;
  note?: string;
  amount?: number;
  timestamp?: number;
  createdAt?: string;
};

export type CategoryScoreResult<T extends CategoryScoreCategory> = {
  category: T;
  score: number;
  reasons: string[];
  matchedTokens: string[];
  originalIndex: number;
};

type ScoreCategoriesOptions<T extends CategoryScoreCategory> = {
  userId?: string;
  categories: T[];
  note: string;
  selectedCategory?: string;
  recentExpenses: CategoryScoreExpense[];
  currentMonthExpenses: CategoryScoreExpense[];
  historicalExpenses: CategoryScoreExpense[];
};

const addScore = <T extends CategoryScoreCategory>(
  result: CategoryScoreResult<T>,
  score: number,
  reason: string,
  tokens: string[] = []
) => {
  if (score <= 0) return;
  result.score += score;
  if (!result.reasons.includes(reason)) result.reasons.push(reason);
  tokens.forEach(token => {
    if (!result.matchedTokens.includes(token)) result.matchedTokens.push(token);
  });
};

export function scoreCategories<T extends CategoryScoreCategory>({
  userId,
  categories,
  note,
  selectedCategory,
  recentExpenses,
  currentMonthExpenses,
  historicalExpenses,
}: ScoreCategoriesOptions<T>) {
  const results = new Map<string, CategoryScoreResult<T>>();
  categories.forEach((category, index) => {
    results.set(category.id, {
      category,
      score: 0,
      reasons: [],
      matchedTokens: [],
      originalIndex: index,
    });
  });

  if (selectedCategory && results.has(selectedCategory)) {
    addScore(results.get(selectedCategory) as CategoryScoreResult<T>, 3, 'selected');
  }

  if (userId && note.trim()) {
    const memoryScores = getCategoryMemoryScores(userId, note);
    memoryScores.forEach((memory, categoryId) => {
      const result = results.get(categoryId);
      if (result) addScore(result, memory.score, 'memory', memory.tokens);
    });
  }

  const noteTokens = getNoteMemoryTokens(note);
  if (noteTokens.length > 0) {
    const tokenSet = new Set(noteTokens);
    historicalExpenses.forEach(expense => {
      if (!expense.categoryId) return;
      const result = results.get(expense.categoryId);
      if (!result || !expense.note) return;
      const matchedTokens = getNoteMemoryTokens(expense.note).filter(token => tokenSet.has(token));
      if (matchedTokens.length > 0) addScore(result, matchedTokens.length * 16, 'history', matchedTokens);
    });
  }

  recentExpenses.slice(0, 10).forEach((expense, index) => {
    if (!expense.categoryId) return;
    const result = results.get(expense.categoryId);
    if (result) addScore(result, Math.max(2, 18 - index * 2), 'recent');
  });

  const monthCounts = new Map<string, number>();
  currentMonthExpenses.forEach(expense => {
    if (!expense.categoryId) return;
    monthCounts.set(expense.categoryId, (monthCounts.get(expense.categoryId) || 0) + 1);
  });
  monthCounts.forEach((count, categoryId) => {
    const result = results.get(categoryId);
    if (result) addScore(result, Math.min(count * 4, 28), 'month');
  });

  return Array.from(results.values()).sort((left, right) =>
    right.score - left.score || left.originalIndex - right.originalIndex
  );
}

export function getBestCategoryScore<T extends CategoryScoreCategory>(scores: CategoryScoreResult<T>[], minimumScore = 40) {
  const best = scores[0];
  if (!best || best.score < minimumScore) return null;
  const second = scores[1];
  if (second && second.score === best.score) return null;
  return best;
}

export function getMostFrequentCategory<T extends CategoryScoreCategory>(
  categories: T[],
  expenses: CategoryScoreExpense[]
) {
  if (categories.length === 0) return null;

  const stats = new Map(categories.map((category, index) => [category.id, { category, count: 0, latest: 0, index }]));
  expenses.forEach(expense => {
    if (!expense.categoryId) return;
    const current = stats.get(expense.categoryId);
    if (!current) return;
    current.count += 1;
    current.latest = Math.max(
      current.latest,
      expense.timestamp || (expense.createdAt ? new Date(expense.createdAt).getTime() : 0)
    );
  });

  return Array.from(stats.values())
    .sort((left, right) => right.count - left.count || right.latest - left.latest || left.index - right.index)[0]
    .category;
}
