import type { Periodicity } from '../types';
import { getWeeklyKey } from './dateUtils';
import { getCompletionPoints, type PeriodStats } from './habitLogic';

type PeriodRate = Pick<PeriodStats, 'isAbsent' | 'ratio' | 'to_do'>;
type DatedRate = { date: Date; stats: PeriodRate };

export const UNCATEGORIZED = 'uncategorized';

export function getAveragePeriodRate(periods: Iterable<PeriodRate>): number | null {
  let total = 0;
  let count = 0;
  for (const period of periods) {
    if (period.isAbsent || period.to_do === 0) continue;
    total += period.ratio;
    count++;
  }
  return count ? total / count : null;
}

export function getDailyRatesByWeek(days: readonly DatedRate[]) {
  const weeks = new Map<string, PeriodRate[]>();
  for (const { date, stats } of days) {
    const key = getWeeklyKey(date);
    if (!weeks.has(key)) weeks.set(key, []);
    weeks.get(key)!.push(stats);
  }
  return Array.from(weeks, ([key, periods]) => ({
    key,
    rate: getAveragePeriodRate(periods),
    isAbsent: periods.every(period => period.isAbsent),
  }));
}

export function getCategoryRates(periods: readonly PeriodStats[], periodicity: Periodicity, categoryIds: ReadonlySet<string>) {
  const totals = new Map<string, { due: number; done: number; ratioSum: number; periodCount: number }>();
  for (const stats of periods) {
    if (stats.isAbsent) continue;
    const counts = new Map<string, { due: number; done: number }>();
    for (const habit of stats.habits) {
      const id = habit.categoryId && categoryIds.has(habit.categoryId) ? habit.categoryId : UNCATEGORIZED;
      const count = counts.get(id) ?? { due: 0, done: 0 };
      count.due++;
      count.done += getCompletionPoints(habit, periodicity);
      counts.set(id, count);
    }

    for (const [id, count] of counts) {
      const total = totals.get(id) ?? { due: 0, done: 0, ratioSum: 0, periodCount: 0 };
      total.due += count.due;
      total.done += count.done;
      total.ratioSum += count.done / count.due;
      total.periodCount++;
      totals.set(id, total);
    }
  }
  return totals;
}
