import type { CategoryLike, ExpenseLike } from './analytics';
import { getWeekdayTotals, sumByCategory, sumExpenses } from './analytics';
import type { Locale } from 'date-fns';
import { detectSpendingAnomaly } from './spendingAnomaly';

export type PersonalInsight = {
  id: string;
  severity: 'positive' | 'info' | 'warning' | 'danger';
  icon: string;
  title: string;
  message: string;
};

export const INSIGHTS_ENABLED_STORAGE_KEY = 'chi-tieu-ntk-insights-enabled';

export function areInsightsEnabled() {
  if (typeof window === 'undefined') return true;
  return window.localStorage.getItem(INSIGHTS_ENABLED_STORAGE_KEY) !== 'false';
}

type BuildInsightsOptions = {
  currentMonthExpenses: ExpenseLike[];
  previousMonthExpenses: ExpenseLike[];
  historicalExpenses: ExpenseLike[];
  categories: CategoryLike[];
  budget: number;
  t: (path: string, params?: Record<string, string | number>) => string;
  formatCurrency: (amount: number) => string;
  locale: Locale;
};

const pushUnique = (items: PersonalInsight[], insight: PersonalInsight) => {
  if (!items.some(item => item.id === insight.id)) items.push(insight);
};

export function buildPersonalInsights({
  currentMonthExpenses,
  previousMonthExpenses,
  historicalExpenses,
  categories,
  budget,
  t,
  formatCurrency,
  locale,
}: BuildInsightsOptions) {
  const insights: PersonalInsight[] = [];
  const currentTotal = sumExpenses(currentMonthExpenses);
  const previousTotal = sumExpenses(previousMonthExpenses);
  const currentCategoryTotals = sumByCategory(currentMonthExpenses, categories, t('dashboard.unknownCategory'));
  const previousCategoryTotals = sumByCategory(previousMonthExpenses, categories, t('dashboard.unknownCategory'));

  if (budget > 0 && currentTotal > 0) {
    const ratio = currentTotal / budget;
    if (ratio >= 1) {
      pushUnique(insights, {
        id: 'budget-over',
        severity: 'danger',
        icon: 'AlertTriangle',
        title: t('insights.budgetOverTitle'),
        message: t('insights.budgetOverMessage', { amount: formatCurrency(currentTotal - budget) }),
      });
    } else if (ratio >= 0.85) {
      pushUnique(insights, {
        id: 'budget-near',
        severity: 'warning',
        icon: 'AlertTriangle',
        title: t('insights.budgetNearTitle'),
        message: t('insights.budgetNearMessage', { percent: Math.round(ratio * 100) }),
      });
    }
  }

  if (currentTotal > 0 && previousTotal > 0) {
    const delta = currentTotal - previousTotal;
    const percent = Math.round(Math.abs(delta / previousTotal) * 100);
    if (percent >= 10) {
      pushUnique(insights, {
        id: delta > 0 ? 'month-up' : 'month-down',
        severity: delta > 0 ? 'warning' : 'positive',
        icon: delta > 0 ? 'TrendingUp' : 'TrendingDown',
        title: delta > 0 ? t('insights.monthUpTitle') : t('insights.monthDownTitle'),
        message: delta > 0
          ? t('insights.monthUpMessage', { percent, amount: formatCurrency(Math.abs(delta)) })
          : t('insights.monthDownMessage', { percent, amount: formatCurrency(Math.abs(delta)) }),
      });
    }
  }

  const dominantCategory = currentCategoryTotals[0];
  if (dominantCategory && currentTotal > 0) {
    const share = dominantCategory.amount / currentTotal;
    if (share >= 0.45 && currentCategoryTotals.length > 1) {
      pushUnique(insights, {
        id: 'dominant-category',
        severity: share >= 0.6 ? 'warning' : 'info',
        icon: dominantCategory.icon,
        title: t('insights.dominantCategoryTitle'),
        message: t('insights.dominantCategoryMessage', {
          category: dominantCategory.name,
          percent: Math.round(share * 100),
        }),
      });
    }
  }

  const previousByCategory = new Map(previousCategoryTotals.map(category => [category.id, category]));
  const strongestIncrease = currentCategoryTotals
    .map(category => {
      const previous = previousByCategory.get(category.id);
      const previousAmount = previous?.amount || 0;
      return {
        ...category,
        previousAmount,
        delta: category.amount - previousAmount,
        ratio: previousAmount > 0 ? category.amount / previousAmount : null,
      };
    })
    .filter(category => category.previousAmount > 0 && category.delta > 0 && (category.ratio || 0) >= 1.5)
    .sort((a, b) => b.delta - a.delta)[0];

  if (strongestIncrease) {
    pushUnique(insights, {
      id: 'category-increase',
      severity: 'warning',
      icon: strongestIncrease.icon,
      title: t('insights.categoryIncreaseTitle'),
      message: t('insights.categoryIncreaseMessage', {
        category: strongestIncrease.name,
        amount: formatCurrency(strongestIncrease.delta),
      }),
    });
  }

  const unusualCurrent = currentMonthExpenses
    .map(expense => detectSpendingAnomaly(expense, historicalExpenses))
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((left, right) => right.multiple - left.multiple || right.amount - left.amount)[0];
  if (unusualCurrent) {
    const category = categories.find(item => item.id === unusualCurrent.categoryId);
    pushUnique(insights, {
      id: 'unusual-largest',
      severity: unusualCurrent.severity,
      icon: 'AlertTriangle',
      title: t('insights.unusualTitle'),
      message: t('insights.unusualMessage', {
        category: category?.name || t('dashboard.unknownCategory'),
        amount: formatCurrency(unusualCurrent.amount),
      }),
    });
  }

  const weekday = getWeekdayTotals(currentMonthExpenses, locale)[0];
  if (weekday && currentMonthExpenses.length >= 5) {
    pushUnique(insights, {
      id: 'weekday-top',
      severity: 'info',
      icon: 'CalendarDays',
      title: t('insights.weekdayTitle'),
      message: t('insights.weekdayMessage', {
        weekday: weekday.label,
        amount: formatCurrency(weekday.amount),
      }),
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: 'steady',
      severity: 'positive',
      icon: 'Check',
      title: t('insights.steadyTitle'),
      message: t('insights.steadyMessage'),
    });
  }

  return insights.slice(0, 5);
}
