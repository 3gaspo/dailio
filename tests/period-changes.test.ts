import assert from 'node:assert/strict';
import test from 'node:test';
import type { Habit, PeriodDoc, TaskGroup, TodayChange } from '../src/types';
import { LocalDataProvider } from '../src/providers/LocalDataProvider';
import { mergePeriod, prepareConversion, prepareTodayChange } from '../src/utils/periodChanges';
import { getDailyKey, getWeeklyKey } from '../src/utils/dateUtils';

const start: PeriodDoc = { done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: new Date() };
const original: Habit = {
  id: 'walk', name: 'Walk', periodicity: 'daily', createdAt: new Date(), deletedFromPeriodKey: null,
};
const conversion = {
  original, replacement: { id: 'walk', name: 'Long walk' }, target: 'weekly',
  sourceKey: '2026-12-31', sourceRevision: 0, targetKey: '2026-W53', targetRevision: 0,
} as const;

const group: TaskGroup = { id: 'g', name: 'Morning', periodicity: 'daily', habitIds: ['walk', 'read'] };
const today = { periodicity: 'daily', periodKey: getDailyKey(), revision: 0 } as const;
const ungroup: TodayChange = { ...today, kind: 'group', item: group };
const reordered = { habitIds: group.habitIds, periodicity: group.periodicity, id: group.id, name: group.name };

test('group comparison ignores map field order but rejects concurrent membership or order edits', () => {
  const base = { ...start, taskGroups: [group] };
  const current = { ...start, taskGroups: [reordered] };
  assert.deepEqual(mergePeriod(current, base, { taskGroups: [] }), { taskGroups: [] });
  assert.deepEqual(mergePeriod(current, base, { taskGroups: [reordered] }), {});
  for (const habitIds of [['walk'], ['read', 'walk']]) {
    const changed = { ...current, taskGroups: [{ ...group, habitIds }] };
    assert.throws(() => mergePeriod(changed, base, { taskGroups: [] }));
    assert.throws(() => prepareTodayChange(ungroup, changed, {}));
  }
  assert.throws(() => prepareTodayChange(ungroup, { ...current, habitListRevision: 1 }, {}));
});

test('ungroup preserves checks, other templates and independent default order', () => {
  const other = { ...group, id: 'other', habitListId: 'trip', habitIds: ['swim'] };
  const doc = { ...start, done: { read: true }, subDone: { read: 3 }, taskGroups: [reordered, other],
    habitOrder: ['other', 'g', 'walk', 'run'] };
  const { period, defaults } = prepareTodayChange(ungroup, doc, {
    defaultDailyTaskGroups: [other, group], defaultDailyHabitOrder: ['g', 'other'],
  });
  assert.deepEqual(period.taskGroups, [other]);
  assert.deepEqual(period.habitOrder, ['other', 'walk', 'read', 'run']);
  assert.deepEqual(period.done, doc.done);
  assert.deepEqual(period.subDone, doc.subDone);
  assert.deepEqual(defaults, { defaultDailyTaskGroups: [other], defaultDailyHabitOrder: ['walk', 'read', 'other'] });
});

test('ungroup works before the first check on a new day with inherited groups', () => {
  const { period, defaults } = prepareTodayChange(ungroup, null, { defaultDailyTaskGroups: [group] });
  assert.deepEqual(period.habitOrder, group.habitIds);
  assert.deepEqual(period.taskGroups, []);
  assert.deepEqual(defaults, { defaultDailyTaskGroups: [], defaultDailyHabitOrder: group.habitIds });
});

test('deleting the last weekly task removes the group and its slot, retaining unrelated progress', () => {
  const item = { id: 'post', name: 'Post letter' };
  const request = { kind: 'task', item, periodicity: 'weekly', periodKey: getWeeklyKey(), revision: 0 } as const;
  const groups = [{ ...group, periodicity: 'weekly' as const, habitIds: ['post'] }];
  const doc = { ...start, done: { post: true, read: true }, subDone: { post: 1, read: 2 },
    oneOffHabits: [{ name: item.name, id: item.id }], taskGroups: groups, habitOrder: ['g', 'read'] };
  const { period, defaults } = prepareTodayChange(request, doc, {
    defaultWeeklyTaskGroups: groups, defaultWeeklyHabitOrder: ['g', 'read'],
  });
  assert.deepEqual(period.oneOffHabits, []);
  assert.deepEqual(period.taskGroups, []);
  assert.deepEqual(period.habitOrder, ['read']);
  assert.deepEqual(defaults, { defaultWeeklyTaskGroups: [], defaultWeeklyHabitOrder: ['read'] });
  assert.deepEqual(period.done, { read: true });
  assert.deepEqual(period.subDone, { read: 2 });
  assert.equal(doc.done.post, true);
  assert.throws(() => prepareTodayChange(request, { ...doc, oneOffHabits: [{ ...item, name: 'Edit' }] }, {}));
});

test('failed grouped habit deletion rolls back the layout and defaults, then retries once', async () => {
  const before = new Map([
    ['dailio_u_habits', JSON.stringify([original])],
    ['dailio_u_settings', JSON.stringify({ defaultDailyTaskGroups: [group], defaultDailyHabitOrder: ['g'] })],
    ['dailio_u_period_daily_2020-01-01', JSON.stringify({ ...start, taskGroups: [group] })],
  ]);
  const store = new Map(before);
  let fail = true;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem(key: string, value: string) {
      if (fail && key === 'dailio_u_habits') throw Error('quota');
      store.set(key, value);
    },
    removeItem: (key: string) => store.delete(key),
  } });
  const provider = new LocalDataProvider();
  const request = { ...today, kind: 'habit', item: original } as const;
  await assert.rejects(provider.applyTodayChange('u', request), /quota/);
  assert.deepEqual(store, before);
  fail = false;
  await provider.applyTodayChange('u', request);
  assert.deepEqual((await provider.getPeriodDoc('u', 'daily', today.periodKey))?.taskGroups?.[0].habitIds, ['read']);
  assert.deepEqual((await provider.getSettings('u')).defaultDailyTaskGroups?.[0].habitIds, ['read']);
  assert.equal((await provider.getHabits('u'))[0].deletedFromPeriodKey, today.periodKey);
  assert.equal(store.get('dailio_u_period_daily_2020-01-01'), before.get('dailio_u_period_daily_2020-01-01'));
});

test('clearing one habit’s group keeps the latest checks, other members and unrelated edits', () => {
  const edit = { previousGroupId: 'g', groupId: '', fields: {} };
  const change = { ...today, kind: 'editHabit', item: original, edit } as const;
  const other = { ...group, id: 'later', habitIds: ['cook'] };
  const current = { ...start, taskGroups: [other, reordered], habitOrder: ['later', 'g'],
    done: { walk: true }, subDone: { walk: 3 } };
  const result = prepareTodayChange(change, current, {
    defaultDailyTaskGroups: [group, other], defaultDailyHabitOrder: ['g', 'later'],
  }, original);
  assert.equal(result.habitUpdate, undefined);
  assert.deepEqual(result.period.habitOrder, ['walk', 'later', 'g']);
  assert.deepEqual(result.period.taskGroups, [other, { ...group, habitIds: ['read'] }]);
  assert.deepEqual(result.period.done, current.done);
  assert.deepEqual(result.period.subDone, current.subDone);
  assert.deepEqual(result.defaults.defaultDailyHabitOrder, ['walk', 'g', 'later']);
  assert.throws(() => prepareTodayChange(change, { ...current, taskGroups: [other] }, {}, original));
  assert.throws(() => prepareTodayChange(change, current, {}, { ...original, deletedFromPeriodKey: today.periodKey }));
});

test('a one-off can leave its last group, join an existing group or create one without losing progress', () => {
  const item = { id: 'walk', name: 'Walk' };
  const current = { ...start, oneOffHabits: [item], done: { walk: true },
    taskGroups: [{ ...group, habitIds: ['walk'] }, { ...group, id: 'other', habitIds: ['read'] }],
    habitOrder: ['g', 'other'] };
  const edit = { previousGroupId: 'g', groupId: '', fields: { name: 'Morning walk' } };
  const change = { ...today, kind: 'editTask', item, edit } as const;
  const { period } = prepareTodayChange(change, current, {});
  assert.deepEqual(period.habitOrder, ['walk', 'other']);
  assert.deepEqual(period.taskGroups, [current.taskGroups[1]]);
  assert.deepEqual(period.oneOffHabits, [{ ...item, name: edit.fields.name }]);
  assert.deepEqual(period.done, current.done);
  const move = prepareTodayChange({ ...change, edit: { ...edit, groupId: 'other' } }, current, {});
  assert.deepEqual(move.period.habitOrder, ['other']);
  assert.deepEqual(move.period.taskGroups?.[0].habitIds, ['read', 'walk']);
  const newGroup = { ...group, id: 'fresh', habitIds: ['walk'] };
  const fresh = prepareTodayChange({ ...change, edit: { ...edit, groupId: 'fresh', newGroup } }, current, {});
  assert.deepEqual(fresh.period.habitOrder, ['fresh', 'other']);
  assert.deepEqual(fresh.defaults.defaultDailyTaskGroups, [newGroup]);
});

test('editing fields without changing the group preserves member order and rejects stale edits', () => {
  const edit = { previousGroupId: 'g', groupId: 'g', fields: { multiplicity: 3 } };
  const change = { ...today, kind: 'editHabit', item: original, edit } as const;
  const current = { ...start, taskGroups: [group] };
  const result = prepareTodayChange(change, current, {}, original);
  assert.deepEqual(result.period.taskGroups, [group]);
  assert.deepEqual(result.habitUpdate, { multiplicity: 3 });
  assert.throws(() => prepareTodayChange(change, current, {}, { ...original, multiplicity: 2 }));
});

test('two checks, counts and skipped states merge by habit in either order', () => {
  const a = { done: { walk: true }, subDone: { walk: 3 } };
  const b = { skippedHabitIds: ['read'] };
  for (const [first, second] of [[a, b], [b, a]]) {
    const current = { ...start, ...first };
    const saved = { ...current, ...mergePeriod(current, start, second) };
    assert.deepEqual(saved.done, a.done);
    assert.deepEqual(saved.subDone, a.subDone);
    assert.deepEqual(saved.skippedHabitIds, b.skippedHabitIds);
  }
  assert.throws(() => mergePeriod({ ...start, ...a }, start, { skippedHabitIds: ['walk'] }));
  assert.throws(() => mergePeriod(null, start, a));
});

test('conversion leaves independent period and default ordering intact', () => {
  const source = { ...start, habitOrder: ['walk', 'read'] };
  const result = prepareConversion(conversion, original, source, null, { defaultDailyHabitOrder: ['new', 'walk'] });
  assert.deepEqual(result.previous?.habitOrder, ['read']);
  assert.deepEqual(result.defaults?.defaultDailyHabitOrder, ['new']);
  assert.throws(() => prepareConversion(conversion, { ...original, name: 'Run' }, source, null, {}));
});

test('failed final local write restores both periods and the original settings', async () => {
  const before = new Map([
    ['dailio_u_habits', JSON.stringify([original])],
    ['dailio_u_period_daily_2026-12-31', JSON.stringify(start)],
    ['dailio_u_settings', JSON.stringify({ defaultDailyHabitOrder: ['walk', 'read'] })],
  ]);
  const store = new Map(before);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem(key: string, value: string) {
      if (key === 'dailio_u_habits') throw Error('quota');
      store.set(key, value);
    },
    removeItem: (key: string) => store.delete(key),
  } });
  await assert.rejects(new LocalDataProvider().convertHabit('u', conversion), /quota/);
  assert.deepEqual(store, before);
});

test('promoting a task moves the latest count once and leaves earlier history alone', () => {
  const task = { id: 'walk', name: 'Walk' };
  const doc = { ...start, oneOffHabits: [task], done: { walk: true }, subDone: { walk: 3 } };
  const request = {
    ...conversion, kind: 'toRecurring', original: { ...task, periodicity: 'daily' },
    target: 'daily', targetKey: conversion.sourceKey, habitListId: 'main',
  } as const;
  const { created, destination } = prepareConversion(request, original, doc, doc, {}, 'new');
  assert.equal(created?.id, 'new');
  assert.deepEqual(destination.done, { new: true });
  assert.deepEqual(destination.subDone, { new: 3 });
  assert.deepEqual(destination.oneOffHabits, []);
  assert.deepEqual(doc.done, { walk: true });
  assert.throws(() => prepareConversion(request, original, destination, destination, {}, 'second'));
});
