import assert from 'node:assert/strict';
import test from 'node:test';
import type { Habit, PeriodDoc } from '../src/types';
import { LocalDataProvider } from '../src/providers/LocalDataProvider';
import {
  computePeriodStats, countForCompletion, getUncompletedHabitsFromPreviousPeriod,
  toggleGroupChecks, toggleHabitStep,
} from '../src/utils/habitLogic';

const habit = (id: string, extra: Partial<Habit> = {}): Habit => ({
  id, name: id, periodicity: 'daily', createdAt: new Date(2026, 0, 1), deletedFromPeriodKey: null, ...extra,
});
const period = (extra: Partial<PeriodDoc> = {}): PeriodDoc => ({
  isAbsent: false, done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: new Date(), ...extra,
});
const anti = habit('avoid', { isAntiTask: true, multiplicity: 3 });
const daily = (doc: PeriodDoc) => computePeriodStats('2026-12-18', 'daily', [anti], doc);

test('a filtered group toggles only the displayed habits and preserves weekly repetitions', () => {
  const habits = [
    habit('read', { periodicity: 'weekly', categoryId: 'culture' }),
    habit('run', { periodicity: 'weekly', categoryId: 'sport' }),
  ];
  const doc = period({ done: { run: true }, subDone: { run: 4 } });
  const stats = (data: PeriodDoc, category?: string) =>
    computePeriodStats('2026-W51', 'weekly', habits, data, category);
  const checked = { ...doc, ...toggleGroupChecks(stats(doc, 'culture').habits, doc) };
  assert.equal(stats(checked).done, 5);
  assert.deepEqual(checked.subDone, { read: 1, run: 4 });
  assert.deepEqual(toggleGroupChecks(stats(checked, 'culture').habits, checked).done, { read: false, run: true });
  assert.deepEqual(toggleGroupChecks(stats(doc).habits, doc).subDone, checked.subDone);
  assert.deepEqual(doc.done, { run: true });
  assert.deepEqual(doc.subDone, { run: 4 });
});

test('anti-task steps count slips in both directions and the main checkbox respects the threshold', () => {
  const [fresh] = daily(period()).habits;
  assert.equal(fresh.completed, true);
  assert.equal(fresh.subDone, 0);
  assert.equal(countForCompletion(fresh, false), 3);
  assert.equal(countForCompletion(fresh, true), 0);
  let current = fresh;
  for (const [index, count] of [[0, 1], [1, 2], [2, 3], [2, 2], [1, 1], [0, 0]]) {
    const change = toggleHabitStep(current, index);
    assert.deepEqual(change, { completed: count < 3, subDone: count });
    const doc = period({ done: { avoid: change.completed }, subDone: { avoid: change.subDone } });
    current = daily(doc).habits[0];
    assert.equal(current.completed, change.completed);
    assert.equal(current.subDone, count);
  }
});

test('scores and catch-up agree on legacy anti-task flags without rewriting prior data', async () => {
  for (const [count, flag, expected] of [[2, false, 1], [3, true, 0], [0, false, 0]] as const) {
    const doc = period({ done: { avoid: flag }, subDone: { avoid: count } });
    const provider = new LocalDataProvider();
    provider.getPeriodDoc = async () => doc;
    const missed = await getUncompletedHabitsFromPreviousPeriod(provider, 'user', 'daily', [anti], new Date(2026, 11, 19));
    assert.equal(daily(doc).done, expected);
    assert.equal(missed.has(anti.id), expected === 0);
    assert.equal(doc.done.avoid, flag);
    assert.equal(doc.subDone?.avoid, count);
  }
});

test('mixed groups preserve partial slips, complete ordinary steps and support one-off anti-tasks', () => {
  const doc = period({
    oneOffHabits: [{ id: 'one', name: 'One', isAntiTask: true, multiplicity: 3 }],
    done: { avoid: true, one: false }, subDone: { avoid: 2, one: 3 },
  });
  const habits = [anti, habit('walk', { multiplicity: 4 })];
  const stats = (data: PeriodDoc) => computePeriodStats('2026-12-18', 'daily', habits, data);
  const checked = { ...doc, ...toggleGroupChecks(stats(doc).habits, doc) };
  assert.deepEqual(checked.subDone, { avoid: 2, one: 0, walk: 4 });
  assert.equal(stats(checked).done, 3);
  const unchecked = { ...checked, ...toggleGroupChecks(stats(checked).habits, checked) };
  assert.deepEqual(unchecked.subDone, { avoid: 3, one: 3, walk: 0 });
  assert.equal(stats(unchecked).done, 0);
  assert.equal(stats({ ...checked, isAbsent: true }).done, 0);
});
