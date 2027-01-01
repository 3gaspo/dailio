import type { Habit, HabitConversion, PeriodDoc, TaskGroup, TodayChange, UserSettings } from '../types';
import { getDailyKey, getWeeklyKey } from './dateUtils';
import { assertHabitListRevision } from './habitLists';

function conflict(): never {
  throw new Error('This habit changed elsewhere. Reload before trying again.');
}

// Firestore maps can come back with different field ordering. Array order matters.
const serialize = (value: unknown) => JSON.stringify(value, (_, entry) =>
  entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]))
    : entry);
const same = (a: unknown, b: unknown) => a === b || serialize(a) === serialize(b);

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

function updateLayout(change: TodayChange, groups: TaskGroup[], order: string[]) {
  const { id } = change.item;
  if (change.kind === 'group') {
    const group = groups.find(g => g.id === id);
    if (!group) return { taskGroups: groups, habitOrder: order };
    // Older layouts can still list a member separately from its group.
    const members = new Set(group.habitIds);
    const habitOrder = order.filter(key => !members.has(key));
    const index = habitOrder.indexOf(id);
    if (index < 0) habitOrder.push(...members);
    else habitOrder.splice(index, 1, ...members);
    return { taskGroups: groups.filter(g => g.id !== id), habitOrder };
  }

  if ('edit' in change && change.edit.groupId === change.edit.previousGroupId) {
    return { taskGroups: groups, habitOrder: order };
  }
  const placement = 'edit' in change ? change.edit : 'placement' in change ? change.placement : undefined;
  const removed = new Set([id]);
  const taskGroups = groups.flatMap(group => {
    if (placement?.groupId === group.id) {
      return [{ ...group, habitIds: [...group.habitIds.filter(key => key !== id), id] }];
    }
    if (!group.habitIds.includes(id)) return [group];
    const habitIds = group.habitIds.filter(key => key !== id);
    if (habitIds.length) return [{ ...group, habitIds }];
    removed.add(group.id);
    return [];
  });
  const habitOrder = order.filter(key => !removed.has(key));
  if (placement?.newGroup) {
    taskGroups.unshift(placement.newGroup);
    habitOrder.unshift(placement.newGroup.id);
  } else if (placement && !placement.groupId) {
    habitOrder.unshift(id);
  }
  return { taskGroups, habitOrder };
}

export function prepareTodayChange(change: TodayChange, current: PeriodDoc | null, settings: Partial<UserSettings>, habit?: Habit) {
  const { periodicity, periodKey, item } = change;
  const daily = periodicity === 'daily';
  if (periodKey !== (daily ? getDailyKey() : getWeeklyKey())) conflict();
  assertHabitListRevision(current, change.revision);
  const groupKey = daily ? 'defaultDailyTaskGroups' : 'defaultWeeklyTaskGroups';
  const orderKey = daily ? 'defaultDailyHabitOrder' : 'defaultWeeklyHabitOrder';
  const groups = current?.taskGroups ?? settings[groupKey] ?? [];
  const order = current?.habitOrder ?? settings[orderKey] ?? [];
  if ('placement' in change) {
    const { groupId, newGroup } = change.placement;
    if (habit || current?.oneOffHabits?.some(h => h.id === item.id)) conflict();
    if (groupId && !newGroup && !groups.some(g => g.id === groupId)) conflict();
  } else if ('edit' in change) {
    const { previousGroupId, groupId, newGroup } = change.edit;
    const source = groups.find(g => g.habitIds.includes(item.id));
    if (previousGroupId !== groupId && (source?.id ?? '') !== previousGroupId) conflict();
    if (groupId && groupId !== previousGroupId && !newGroup && !groups.some(g => g.id === groupId)) conflict();
  }
  const period: PeriodDoc = {
    done: {}, skippedHabitIds: [], oneOffHabits: [], ...current,
    ...updateLayout(change, groups, order), updatedAt: new Date(),
  };
  let habitUpdate: Partial<Habit> | undefined;
  if (change.kind === 'addTask') {
    period.oneOffHabits = [change.item, ...period.oneOffHabits];
  } else if (change.kind === 'group') {
    if (!same(groups.find(g => g.id === item.id), item)) conflict();
  } else if (change.kind === 'editTask') {
    if (!same(period.oneOffHabits.find(h => h.id === item.id), item)) conflict();
    period.oneOffHabits = period.oneOffHabits.map(h => {
      if (h.id !== item.id) return h;
      const updated = { ...h, ...change.edit.fields };
      if (!updated.categoryId) delete updated.categoryId;
      return updated;
    });
  } else if (change.kind === 'task') {
    if (!same(period.oneOffHabits.find(h => h.id === item.id), item)) conflict();
    period.oneOffHabits = period.oneOffHabits.filter(h => h.id !== item.id);
    period.done = { ...period.done };
    period.subDone = { ...period.subDone };
    delete period.done[item.id];
    delete period.subDone[item.id];
    period.skippedHabitIds = period.skippedHabitIds.filter(id => id !== item.id);
  } else if (change.kind === 'habit' || change.kind === 'editHabit') {
    if (!habit || habit.periodicity !== periodicity || habit.name !== item.name
      || habit.habitListId !== change.item.habitListId
      || habit.deletedFromPeriodKey !== change.item.deletedFromPeriodKey) conflict();
    if (change.kind === 'habit') habitUpdate = { deletedFromPeriodKey: periodKey };
    else {
      const { fields } = change.edit;
      for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
        if (habit[key] !== change.item[key]) conflict();
      }
      if (Object.keys(fields).length) habitUpdate = fields;
    }
  }

  // Apply the same operation to the latest defaults without replacing unrelated edits.
  const layout = updateLayout(change, settings[groupKey] ?? [], settings[orderKey] ?? []);
  return { period, habitUpdate, defaults: { [groupKey]: layout.taskGroups, [orderKey]: layout.habitOrder } };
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
