import assert from 'node:assert/strict';
import test from 'node:test';
import type { Habit, HabitListConfig } from '../src/types';
import { computePeriodStats } from '../src/utils/habitLogic';
import { getAveragePeriodRate, getCategoryRates, getDailyRatesByWeek } from '../src/utils/statistics';

test('daily, weekly rollup and annual category averages weight days equally across lists', () => {
  const createdAt = new Date(2025, 2, 1, 12);
  const habit = (id: string, habitListId: string): Habit => ({
    id, name: id, habitListId, categoryId: 'sport', periodicity: 'daily', createdAt, deletedFromPeriodKey: null,
  });
  const normal = Array.from({ length: 10 }, (_, index) => habit(`normal-${index}`, 'default'));
  const habits = [...normal, habit('walk', 'holiday'), habit('swim', 'holiday')];
  const config: HabitListConfig = {
    lists: [{ id: 'holiday', name: 'Holiday' }],
    changes: [{ day: '2025-03-04', listId: 'holiday' }],
  };
  const base = { updatedAt: createdAt, oneOffHabits: [], skippedHabitIds: [] };
  const monday = computePeriodStats('2025-03-03', 'daily', habits, {
    ...base, done: Object.fromEntries(normal.slice(0, 9).map(item => [item.id, true])),
  }, undefined, config);
  const tuesday = computePeriodStats('2025-03-04', 'daily', habits, {
    ...base, done: { walk: true },
  }, undefined, config);
  const absentDay = computePeriodStats('2025-03-05', 'daily', habits, null, undefined, config);
  const noSport = { to_do: 0, done: 0, ratio: 0, isAbsent: false, habits: [] };
  const periods = [monday, tuesday, absentDay, noSport];
  assert.equal(monday.ratio, 0.9);
  assert.equal(tuesday.ratio, 0.5);
  assert.equal(getAveragePeriodRate(periods), 0.7);
  assert.deepEqual(getDailyRatesByWeek(periods.map((stats, index) => ({ stats, date: new Date(2025, 2, 3 + index) }))), [
    { key: '2025-W10', rate: 0.7, isAbsent: false },
  ]);
  const sport = getCategoryRates(periods, 'daily', new Set(['sport'])).get('sport');
  assert.deepEqual(sport, { done: 10, due: 12, ratioSum: 1.4, periodCount: 2 });
  assert.equal(sport!.ratioSum / sport!.periodCount, 0.7);
});
