import assert from 'node:assert/strict';
import test from 'node:test';
import type { Habit, PeriodDoc } from '../src/types';
import { LocalDataProvider } from '../src/providers/LocalDataProvider';
import { mergePeriod, prepareConversion } from '../src/utils/periodChanges';

const start: PeriodDoc = { done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: new Date() };
const original: Habit = {
  id: 'walk', name: 'Walk', periodicity: 'daily', createdAt: new Date(), deletedFromPeriodKey: null,
};
const conversion = {
  original, replacement: { id: 'walk', name: 'Long walk' }, target: 'weekly',
  sourceKey: '2026-12-31', sourceRevision: 0, targetKey: '2026-W53', targetRevision: 0,
} as const;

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
