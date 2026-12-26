import assert from 'node:assert/strict';
import test from 'node:test';
import { subDays } from 'date-fns';
import { LocalDataProvider } from '../src/providers/LocalDataProvider';
import type { Habit, PeriodDoc } from '../src/types';
import { getDailyKey, getWeeklyKey } from '../src/utils/dateUtils';
import { DEFAULT_HABIT_LIST, getActiveHabitList, getPeriodHabitListId, MAX_HABIT_LIST_NAME, prepareHabitListSelection, suggestCopyName } from '../src/utils/habitLists';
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
  assert.throws(() => prepareHabitListSelection(today, { name: 'revision' }, dayDoc, null, { habitLists: config }), /already uses/);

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
  }, null, { habitLists: config });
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

test('copy names fit the field and avoid existing names regardless of case', () => {
  const source = { id: 'long', name: 'A'.repeat(MAX_HABIT_LIST_NAME) };
  const first = suggestCopyName(source, [source]);
  assert.equal(first.length, MAX_HABIT_LIST_NAME);
  assert.match(first, / \(copy\)$/);
  const second = suggestCopyName(source, [source, { id: 'first', name: first.toUpperCase() }]);
  assert.equal(second.length, MAX_HABIT_LIST_NAME);
  assert.match(second, / \(copy 2\)$/);
  const prefix = 'A'.repeat(52);
  assert.equal(suggestCopyName({ ...source, name: prefix + '🌙' }, []), prefix + ' (copy)');
});

test('copies active definitions from an inactive Default list and remaps both layouts', () => {
  const now = new Date();
  const today = getDailyKey(now);
  const habit = (id: string, extra: Partial<Habit> = {}): Habit => ({
    id, name: id, periodicity: 'daily', createdAt: subDays(now, 10), deletedFromPeriodKey: null, ...extra,
  });
  const habits = [
    habit('walk', { categoryId: 'sport', multiplicity: 3, order: 2 }),
    habit('stretch', { habitListId: 'default' }), habit('read'),
    habit('sugar', { periodicity: 'weekly', isAntiTask: true, multiplicity: 2 }),
    habit('removed', { deletedFromPeriodKey: today }), habit('later', { createdAt: subDays(now, -1) }),
    habit('elsewhere', { habitListId: 'other' }),
  ];
  const group = { id: 'g', name: 'Morning', periodicity: 'daily' as const, habitIds: ['stretch', 'task', 'removed', 'walk'] };
  const other = { ...group, id: 'o', habitListId: 'other', habitIds: ['elsewhere'] };
  const weekly = { ...group, id: 'w', periodicity: 'weekly' as const, habitIds: ['sugar'] };
  const config = { lists: [{ id: 'other', name: 'Other' }], changes: [{ day: today, listId: 'other' }] };
  const settings = { habitLists: config, defaultDailyTaskGroups: [group, other], defaultDailyHabitOrder: ['o', 'read', 'g'],
    defaultWeeklyTaskGroups: [weekly], defaultWeeklyHabitOrder: ['w'] };
  const originalDay = period({
    habitListId: 'other', done: { elsewhere: true }, oneOffHabits: [{ id: 'task', name: 'Post letter' }],
    taskGroups: [other, group, { ...group, id: 'empty', habitIds: ['task'] }], habitOrder: ['g', 'task', 'read', 'o'],
  });
  const before = structuredClone({ originalDay, settings, habits });
  const { config: next, addedHabits, dayDoc, weekDoc, defaults } = prepareHabitListSelection(
    today, { name: 'New', copyFromId: 'default' }, originalDay, null, settings, habits);
  assert.deepEqual({ originalDay, settings, habits }, before);
  const listId = getActiveHabitList(today, next);
  assert.equal(next.lists[1].id, listId);
  assert.deepEqual(addedHabits.map(h => h.name), ['walk', 'stretch', 'read', 'sugar']);
  const [walk, stretch, read, sugar] = addedHabits;
  for (const [index, clone] of addedHabits.entries()) {
    assert.ok(!habits.some(h => h.id === clone.id));
    assert.equal(getDailyKey(clone.createdAt as Date), today);
    assert.deepEqual(clone, { ...habits[index], id: clone.id, habitListId: listId, createdAt: dayDoc.updatedAt });
  }
  const morning = dayDoc.taskGroups.at(-1);
  assert.notEqual(morning.id, group.id);
  assert.equal(dayDoc.taskGroups.length, 4);
  assert.deepEqual(morning, { ...group, id: morning.id, habitListId: listId, habitIds: [stretch.id, walk.id] });
  assert.deepEqual(dayDoc.habitOrder, [...originalDay.habitOrder, morning.id, read.id]);
  assert.deepEqual(defaults.defaultDailyHabitOrder, [...settings.defaultDailyHabitOrder, morning.id, read.id]);
  assert.deepEqual(defaults.defaultDailyTaskGroups, [group, other, morning]);
  assert.deepEqual(weekDoc.taskGroups[1].habitIds, [sugar.id]);
  assert.deepEqual(defaults.defaultWeeklyTaskGroups, weekDoc.taskGroups);
  assert.deepEqual(defaults.defaultWeeklyHabitOrder, ['w', weekDoc.taskGroups[1].id]);
  assert.deepEqual(dayDoc.done, {});
  assert.deepEqual(dayDoc.oneOffHabits, originalDay.oneOffHabits);
  assert.throws(() => prepareHabitListSelection(today, { name: 'Missing', copyFromId: 'gone' },
    originalDay, null, settings, habits), /unavailable/);
});

test('a failed copy rolls back all writes and retry creates an independent list once', async () => {
  const today = getDailyKey();
  const uid = 'copy';
  const values = new Map<string, string>();
  let full = false;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (full && key === 'dailio_copy_habits') throw new Error('Storage full');
        values.set(key, value);
      },
      removeItem: (key: string) => values.delete(key),
    },
  });
  const provider = new LocalDataProvider();
  const revisions = { daily: 0, weekly: 0 };
  await provider.completeStarterHabits(uid, [{ name: 'Read', periodicity: 'weekly' }]);
  await provider.updatePeriodDoc(uid, 'daily', today, { done: { task: true } });
  const before = new Map(values);
  const selection = { name: 'Holiday', copyFromId: 'default' };
  full = true;
  await assert.rejects(provider.selectHabitList(uid, today, selection, revisions), /Storage full/);
  assert.deepEqual(values, before);
  full = false;
  const copy = await provider.selectHabitList(uid, today, selection, revisions);
  await assert.rejects(provider.selectHabitList(uid, today, selection, revisions), /active list changed/);
  const reload = new LocalDataProvider();
  const settings = await reload.getSettings(uid);
  assert.equal(settings.starterHabitsHandled, true);
  assert.deepEqual(settings.habitLists, copy.config);
  assert.equal((await reload.getHabits(uid)).length, 2);
  await reload.updateHabit(uid, copy.addedHabits[0].id, { name: 'Swim' });
  assert.deepEqual((await reload.getHabits(uid)).map(h => h.name), ['Read', 'Swim']);
  const second = await reload.selectHabitList(uid, today, { name: 'Summer', copyFromId: copy.dayDoc.habitListId },
    { daily: 1, weekly: 1 });
  assert.deepEqual(second.addedHabits.map(h => h.name), ['Swim']);
});
