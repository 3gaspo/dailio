import assert from 'node:assert/strict';
import test from 'node:test';
import { getUncompletedHabitsFromPreviousPeriod } from '../src/utils/habitLogic';
import { getDailyKey, getWeeklyKey } from '../src/utils/dateUtils';
import type { DataProvider, Habit, PeriodDoc, Periodicity } from '../src/types';
import { subDays, subWeeks } from 'date-fns';

const today = new Date(2026, 9, 31, 12);
const habit = (id: string, periodicity: Periodicity = 'daily', extra: Partial<Habit> = {}): Habit => ({
  id, name: id, periodicity, createdAt: new Date(2024, 0, 1), deletedFromPeriodKey: null, ...extra,
});
const period = (extra: Partial<PeriodDoc> = {}): PeriodDoc => ({ done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: today, ...extra });
function provider(docs: Record<string, PeriodDoc>) {
  const calls = { single: 0, bulk: 0 };
  const data = {
    getPeriodDoc: async (_uid: string, _periodicity: Periodicity, key: string) => { calls.single++; return docs[key] ?? null; },
    getPeriodDocs: async (_uid: string, _periodicity: Periodicity, start: string, end: string) => {
      calls.bulk++;
      return Object.fromEntries(Object.entries(docs).filter(([key]) => key >= start && key <= end));
    },
  } as DataProvider;
  return { data, calls };
}

test('keeps completion, skipped, deleted, anti-task and multiplicity rules after an active day', async () => {
  const activeKey = getDailyKey(subDays(today, 1));
  const habits = [
    habit('pending'), habit('done'), habit('anti-failed', 'daily', { isAntiTask: true }),
    habit('partial', 'daily', { multiplicity: 2 }), habit('deleted', 'daily', { deletedFromPeriodKey: activeKey }),
    habit('skipped'), habit('anti-count', 'daily', { isAntiTask: true, multiplicity: 2 }),
    habit('anti-default', 'daily', { isAntiTask: true }), habit('weekly', 'weekly'),
    habit('new', 'daily', { createdAt: today }),
  ];
  const docs = {
    [activeKey]: period({ done: { done: true, 'anti-failed': false }, subDone: { partial: 1, 'anti-count': 2 }, skippedHabitIds: ['skipped'] }),
  };
  const { data } = provider(docs);
  assert.deepEqual([...await getUncompletedHabitsFromPreviousPeriod(data, 'user', 'daily', habits, today)].sort(), ['anti-count', 'anti-failed', 'partial', 'pending', 'skipped']);
});

test('an explicit non-absent empty day still flags unfinished habits', async () => {
  const docs = { [getDailyKey(subDays(today, 1))]: period({ isAbsent: false }) };
  const { data } = provider(docs);
  assert.deepEqual([...await getUncompletedHabitsFromPreviousPeriod(data, 'user', 'daily', [habit('pending')], today)], ['pending']);
});

test('uses one read for yesterday and one range for weekly history', async () => {
  const habits = [habit('daily'), habit('weekly', 'weekly')];
  const { data, calls } = provider({});
  const result = await Promise.all((['daily', 'weekly'] as const).map(kind => getUncompletedHabitsFromPreviousPeriod(data, 'user', kind, habits, today)));
  assert.ok(result.every(ids => ids.size === 0));
  assert.deepEqual(calls, { single: 1, bulk: 1 });
});

test('an explicit or automatic absence stops daily catch-up', async () => {
  const olderDay = getDailyKey(subDays(today, 2));
  const yesterday = getDailyKey(subDays(today, 1));
  for (const docs of [
    { [olderDay]: period({ isAbsent: false }) },
    { [olderDay]: period({ isAbsent: false }), [yesterday]: period({ isAbsent: true, done: { pending: false } }) },
  ]) {
    const { data, calls } = provider(docs);
    assert.equal((await getUncompletedHabitsFromPreviousPeriod(data, 'user', 'daily', [habit('pending')], today)).size, 0);
    assert.deepEqual(calls, { single: 1, bulk: 0 });
  }
});

test('weekly catch-up still uses the most recent active week across ISO year boundaries', async () => {
  for (const date of [new Date(2020, 0, 3, 12), new Date(2021, 0, 6, 12), new Date(2026, 0, 2, 12)]) {
    const docs = { [getWeeklyKey(subWeeks(date, 2))]: period({ isAbsent: false }) };
    const habits = [
      habit('weekly', 'weekly', { createdAt: new Date(2018, 0, 1) }),
      habit('new', 'weekly', { createdAt: date }),
    ];
    const actual = await getUncompletedHabitsFromPreviousPeriod(provider(docs).data, 'user', 'weekly', habits, date);
    assert.deepEqual([...actual], ['weekly']);
  }
});

test('does not fetch history when no habit uses the selected period', async () => {
  const { data, calls } = provider({});
  assert.equal((await getUncompletedHabitsFromPreviousPeriod(data, 'user', 'daily', [habit('weekly', 'weekly')], today)).size, 0);
  assert.deepEqual(calls, { single: 0, bulk: 0 });
});
