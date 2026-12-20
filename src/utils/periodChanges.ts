import type { Habit, HabitConversion, PeriodDoc, UserSettings } from '../types';
import { getDailyKey, getWeeklyKey } from './dateUtils';
import { assertHabitListRevision } from './habitLists';

function conflict(): never {
  throw new Error('This habit changed elsewhere. Reload before trying again.');
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// A check, its count and its skipped state form one change. Never apply a stale
// snapshot of every habit to a period another editor has just saved.
export function mergePeriod(current: PeriodDoc | null, base: PeriodDoc | null | undefined, changes: Partial<PeriodDoc>) {
  if (base === undefined) return changes;
  if (base && !current) conflict();
  const patch = { ...changes };
  const wanted = { ...base, ...changes };
  if (changes.done || changes.subDone || changes.skippedHabitIds) {
    const done = { ...current?.done };
    const counts = { ...current?.subDone };
    const skipped = new Set(current?.skippedHabitIds);
    const ids = new Set([...Object.keys(base?.done ?? {}), ...Object.keys(wanted.done ?? {}),
      ...Object.keys(base?.subDone ?? {}), ...Object.keys(wanted.subDone ?? {}),
      ...(base?.skippedHabitIds ?? []), ...(wanted.skippedHabitIds ?? [])]);
    for (const id of ids) {
      const state = (doc?: Partial<PeriodDoc> | null) =>
        [doc?.done?.[id], doc?.subDone?.[id], doc?.skippedHabitIds?.includes(id) ?? false];
      if (same(state(base), state(wanted))) continue;
      if (!same(state(current), state(base)) && !same(state(current), state(wanted))) conflict();
      if (base?.oneOffHabits?.some(h => h.id === id) && !current?.oneOffHabits?.some(h => h.id === id)) conflict();
      if (wanted.done?.[id] === undefined) delete done[id];
      else done[id] = wanted.done[id];
      if (wanted.subDone?.[id] === undefined) delete counts[id];
      else counts[id] = wanted.subDone[id];
      if (wanted.skippedHabitIds?.includes(id)) skipped.add(id);
      else skipped.delete(id);
    }
    patch.done = done;
    patch.subDone = counts;
    patch.skippedHabitIds = [...skipped];
  }
  for (const key of ['oneOffHabits', 'taskGroups', 'habitOrder', 'isAbsent'] as const) {
    if (!(key in changes)) continue;
    if (same(changes[key], base?.[key])) delete patch[key];
    else {
      // Missing layout fields inherit settings rather than a stored empty list.
      if ((key === 'habitOrder' || key === 'taskGroups') && current?.[key] === undefined) continue;
      const empty = key === 'isAbsent' ? false : [];
      const saved = current?.[key] ?? empty;
      if (!same(saved, base?.[key] ?? empty) && !same(saved, changes[key] ?? empty)) conflict();
    }
  }
  return patch;
}

export function prepareConversion(change: HabitConversion, habit: Habit | undefined, source: PeriodDoc | null,
  target: PeriodDoc | null, settings: Partial<UserSettings>, newId?: string) {
  const { original, sourceKey, targetKey, replacement } = change;
  assertHabitListRevision(source, change.sourceRevision);
  assertHabitListRevision(target, change.targetRevision);
  const todayKey = (kind: string) => kind === 'daily' ? getDailyKey() : getWeeklyKey();
  if (change.todayOnly && (sourceKey !== todayKey(original.periodicity) || targetKey !== todayKey(change.target))) {
    throw new Error('The day has changed. Reopen this habit.');
  }
  const moving = original.periodicity !== change.target;
  const fromTask = change.kind === 'toRecurring' || change.kind === 'moveOneOff';
  if (replacement.id !== original.id || (moving && target?.oneOffHabits?.some(h => h.id === original.id))) conflict();
  if (fromTask) {
    const item = source?.oneOffHabits?.find(h => h.id === original.id);
    if (!item || (change.kind === 'toRecurring' && !newId)) conflict();
    for (const key of ['name', 'categoryId', 'multiplicity', 'isAntiTask'] as const) {
      if (item[key] !== original[key]) conflict();
    }
  } else {
    if (!habit || target?.oneOffHabits?.some(h => h.id === original.id)
      || (habit.deletedFromPeriodKey && habit.deletedFromPeriodKey <= sourceKey)) conflict();
    for (const key of ['name', 'periodicity', 'categoryId', 'multiplicity', 'isAntiTask', 'habitListId', 'deletedFromPeriodKey'] as const) {
      if (habit[key] !== change.original[key]) conflict();
    }
  }

  const created: Habit | undefined = change.kind === 'toRecurring' ? {
    ...replacement, id: newId!, habitListId: change.habitListId, periodicity: change.target,
    createdAt: new Date(), deletedFromPeriodKey: null,
  } : undefined;
  const withoutTask = (doc: PeriodDoc | null) => (doc?.oneOffHabits ?? []).filter(h => h.id !== original.id);
  const destination: PeriodDoc = {
    skippedHabitIds: [], ...target,
    done: { ...target?.done }, subDone: { ...target?.subDone },
    oneOffHabits: created ? withoutTask(target) : [replacement, ...withoutTask(target)], updatedAt: new Date(),
  };
  const id = created?.id ?? replacement.id;
  // Read the latest check and counter inside the same transaction as the conversion.
  if (moving || created) {
    if (source?.done?.[original.id] !== undefined) destination.done[id] = source.done[original.id];
    if (source?.subDone?.[original.id] !== undefined) destination.subDone![id] = source.subDone[original.id];
  }
  if (!moving) {
    if (created) {
      delete destination.done[original.id];
      delete destination.subDone![original.id];
      if (destination.habitOrder) destination.habitOrder = destination.habitOrder.map(h => h === original.id ? id : h);
      if (destination.taskGroups) destination.taskGroups = destination.taskGroups.map(g => ({
        ...g, habitIds: g.habitIds.map(h => h === original.id ? id : h),
      }));
    }
    return { destination, created };
  }
  const daily = original.periodicity === 'daily';
  const groupKey = daily ? 'defaultDailyTaskGroups' : 'defaultWeeklyTaskGroups';
  const orderKey = daily ? 'defaultDailyHabitOrder' : 'defaultWeeklyHabitOrder';
  const removeFromGroups = (groups: NonNullable<UserSettings[typeof groupKey]>) => groups.map(group => ({
    ...group, habitIds: group.habitIds.filter(id => id !== original.id),
  })).filter(group => group.habitIds.length);
  const taskGroups = removeFromGroups(source?.taskGroups ?? settings[groupKey] ?? []);
  const habitOrder = (source?.habitOrder ?? settings[orderKey] ?? []).filter(id => id !== original.id);
  const previous: PeriodDoc = {
    skippedHabitIds: [], ...source, taskGroups, habitOrder, updatedAt: new Date(),
    done: { ...source?.done }, subDone: { ...source?.subDone }, oneOffHabits: withoutTask(source),
  };
  delete previous.done[original.id];
  delete previous.subDone![original.id];
  // The defaults can differ from this period, e.g. after another tab reordered them.
  const defaults = {
    [groupKey]: removeFromGroups(settings[groupKey] ?? []),
    [orderKey]: (settings[orderKey] ?? []).filter(id => id !== original.id),
  };
  return { destination, previous, defaults, created };
}
