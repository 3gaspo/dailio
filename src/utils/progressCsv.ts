import { eachDayOfInterval, startOfYear } from 'date-fns';
import type { DataProvider, HabitListConfig } from '../types';
import { getDailyKey, getWeeklyKey } from './dateUtils';
import { computePeriodStats, type PeriodStats } from './habitLogic';

export async function buildProgressCsv(
  data: Pick<DataProvider, 'getHabits' | 'getPeriodDocs'>,
  uid: string,
  end: Date,
  lists?: HabitListConfig,
): Promise<string> {
  const start = startOfYear(end);
  const [habits, days, weeks] = await Promise.all([
    data.getHabits(uid),
    data.getPeriodDocs(uid, 'daily', getDailyKey(start), getDailyKey(end)),
    // The first and last days of a calendar year can belong to adjacent ISO years.
    data.getPeriodDocs(uid, 'weekly', getWeeklyKey(start), getWeeklyKey(end)),
  ]);

  const rows = ['date,to_do_dailies,to_do_weeklies,done_dailies,done_weeklies'];
  let week: { key: string; stats: PeriodStats } | undefined;
  for (const date of eachDayOfInterval({ start, end })) {
    const dayKey = getDailyKey(date);
    const weekKey = getWeeklyKey(date);
    const day = computePeriodStats(dayKey, 'daily', habits, days[dayKey] ?? null, undefined, lists);
    if (week?.key !== weekKey) {
      week = {
        key: weekKey,
        stats: computePeriodStats(weekKey, 'weekly', habits, weeks[weekKey] ?? null, undefined, lists),
      };
    }
    rows.push([dayKey, day.to_do, week.stats.to_do, day.done, week.stats.done].join(','));
  }
  return rows.join('\n');
}
