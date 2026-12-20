import assert from 'node:assert/strict';
import test from 'node:test';
import { subDays } from 'date-fns';
import { LocalDataProvider } from '../src/providers/LocalDataProvider';
import type { Habit, PeriodDoc } from '../src/types';
import { getDailyKey, getWeeklyKey } from '../src/utils/dateUtils';
import { DEFAULT_HABIT_LIST, getActiveHabitList, getPeriodHabitListId, prepareHabitListSelection } from '../src/utils/habitLists';
import { computePeriodStats, getUncompletedHabitsFromPreviousPeriod } from '../src/utils/habitLogic';

const period = (extra: Partial<PeriodDoc> = {}): PeriodDoc => ({
  done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: new Date(), ...extra,
});

test('switches reset daily checks and preserve the list used for previous days', async () => {
  const date = new Date();
  const yesterday = getDailyKey(subDays(date, 1));
  const today = getDailyKey(date);
  const createdAt = subDays(date, 10);
  const priorDoc = period({ done: { walk: true } });
  const oneOffHabits = [{ id: 'mail', name: 'Mail a letter' }];
  const initial = period({ done: { walk: true, mail: true }, subDone: { walk: 1 }, oneOffHabits });
  const { config, dayDoc } = prepareHabitListSelection(today, { name: '  Revision  ' }, initial, null);
  const [{ id: revision, name }] = config.lists;
  assert.equal(name, 'Revision');
  assert.equal(getActiveHabitList(yesterday, config), DEFAULT_HABIT_LIST.id);
  assert.equal(getActiveHabitList(getDailyKey(subDays(date, -2)), config), revision);
  assert.deepEqual(dayDoc.done, {});
  assert.deepEqual(dayDoc.subDone, {});
  assert.deepEqual(dayDoc.oneOffHabits, oneOffHabits);
  assert.equal(dayDoc.habitListRevision, 1);
  assert.throws(() => prepareHabitListSelection(today, { name: 'revision' }, dayDoc, null, config), /already uses/);

  const habit = (id: string, habitListId?: string): Habit => ({
    id, name: id, habitListId, periodicity: 'daily', createdAt, deletedFromPeriodKey: null,
  });
  const habits = [habit('walk'), habit('read'), habit('study', revision)];
  assert.equal(computePeriodStats(yesterday, 'daily', habits, priorDoc, undefined, config).ratio, 0.5);
  assert.equal(computePeriodStats(today, 'daily', habits, dayDoc, undefined, config).ratio, 0);
  assert.deepEqual(computePeriodStats(today, 'daily', habits, dayDoc, undefined, config).habits.map(h => h.id), ['study', 'mail']);

  const provider = new LocalDataProvider();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: () => JSON.stringify(priorDoc) },
  });
  assert.deepEqual([...await getUncompletedHabitsFromPreviousPeriod(provider, 'user', 'daily', habits, date, config)], ['read']);

  const reverted = prepareHabitListSelection(today, { listId: DEFAULT_HABIT_LIST.id }, {
    ...dayDoc, done: { study: true }, subDone: { study: 1 },
  }, null, config);
  assert.deepEqual(reverted.config.changes, []);
  assert.deepEqual(reverted.dayDoc.done, {});
  assert.equal(reverted.dayDoc.habitListRevision, 2);
});

test('resets both checklists together and rejects a write from before the switch', async () => {
  const uid = 'lists';
  const date = new Date();
  const today = getDailyKey(date);
  const week = getWeeklyKey(date);
  const settingsKey = `dailio_${uid}_settings`;
  const values = new Map<string, string>();
  let rejectSettingsWrite = false;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (key === settingsKey && rejectSettingsWrite) throw new Error('Storage full');
        values.set(key, value);
      },
    },
  });
  const provider = new LocalDataProvider();
  await provider.updatePeriodDoc(uid, 'daily', today, { done: { walk: true } });
  const oneOffHabits = [{ id: 'mail', name: 'Mail a letter' }];
  const oldWeek = { done: { shop: true, mail: true }, subDone: { shop: 2 }, skippedHabitIds: ['shop'], oneOffHabits };
  await provider.updatePeriodDoc(uid, 'weekly', week, oldWeek);
  rejectSettingsWrite = true;
  const oldRevisions = { daily: 0, weekly: 0 };
  await assert.rejects(provider.selectHabitList(uid, today, { name: 'Holiday' }, oldRevisions), /Storage full/);
  assert.deepEqual((await provider.getPeriodDoc(uid, 'daily', today))?.done, { walk: true });
  const savedWeek = await provider.getPeriodDoc(uid, 'weekly', week);
  assert.deepEqual(savedWeek?.done, oldWeek.done);
  assert.deepEqual(savedWeek?.subDone, oldWeek.subDone);
  assert.deepEqual(savedWeek?.skippedHabitIds, oldWeek.skippedHabitIds);

  rejectSettingsWrite = false;
  const { config, weekDoc } = await provider.selectHabitList(uid, today, { name: 'Holiday' }, oldRevisions);
  const holiday = config.lists[0].id;
  assert.equal(getActiveHabitList(today, (await new LocalDataProvider().getSettings(uid)).habitLists), holiday);
  await assert.rejects(provider.updatePeriodDoc(uid, 'daily', today, { done: { walk: true } }, 0), /active list changed/);
  await assert.rejects(provider.updatePeriodDoc(uid, 'weekly', week, { done: { shop: true } }, 0), /active list changed/);
  assert.deepEqual(weekDoc.done, {});
  assert.deepEqual(weekDoc.subDone, {});
  assert.deepEqual(weekDoc.skippedHabitIds, []);
  assert.deepEqual(weekDoc.oneOffHabits, oneOffHabits);
  const habit = (id: string, habitListId?: string): Habit => ({
    id, name: id, habitListId, periodicity: 'weekly', createdAt: subDays(date, 10), deletedFromPeriodKey: null,
  });
  const habits = [habit('shop'), habit('hike', holiday)];
  await provider.updatePeriodDoc(uid, 'weekly', week, { done: { hike: true } }, 1);
  const stats = computePeriodStats(week, 'weekly', habits, await provider.getPeriodDoc(uid, 'weekly', week), undefined, config);
  assert.equal(stats.ratio, 0.5);
  assert.deepEqual(stats.habits.map(item => item.id).sort(), ['hike', 'mail']);

  const { weekDoc: switchedBack } = await provider.selectHabitList(uid, today, { listId: DEFAULT_HABIT_LIST.id }, { daily: 1, weekly: 1 });
  assert.deepEqual(switchedBack.done, {});
  assert.equal(switchedBack.habitListRevision, 2);
});

test('weekly history without an explicit list uses the final list of that week', () => {
  const config = {
    lists: [{ id: 'holiday', name: 'Holiday' }],
    changes: [{ day: '2025-03-06', listId: 'holiday' }, { day: '2025-03-10', listId: DEFAULT_HABIT_LIST.id }],
  };
  assert.equal(getPeriodHabitListId('2025-W09', 'weekly', null, config), DEFAULT_HABIT_LIST.id);
  assert.equal(getPeriodHabitListId('2025-W10', 'weekly', null, config), 'holiday');
  assert.equal(getPeriodHabitListId('2025-W11', 'weekly', null, config), DEFAULT_HABIT_LIST.id);
  assert.equal(getPeriodHabitListId('2025-03-05', 'daily', null, config), DEFAULT_HABIT_LIST.id);
  assert.equal(getPeriodHabitListId('2025-03-07', 'daily', null, config), 'holiday');
});
