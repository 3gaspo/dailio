import { endOfISOWeek } from 'date-fns';
import type {
  Habit, HabitList, HabitListChangeResult, HabitListConfig, HabitListSelection,
  PeriodDoc, Periodicity, TaskGroup, UserSettings,
} from '../types';
import { getDailyKey, getPeriodStart, getWeeklyKey, habitExistedInPeriod } from './dateUtils';

export const DEFAULT_HABIT_LIST = { id: 'default', name: 'Default' };
export const MAX_HABIT_LIST_NAME = 60;

export function suggestCopyName(source: HabitList, lists: HabitList[]) {
  const taken = new Set(lists.map(list => list.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' (copy)' : ` (copy ${n})`;
    const prefix = source.name.slice(0, MAX_HABIT_LIST_NAME - suffix.length).replace(/[\uD800-\uDBFF]$/, '');
    const name = prefix.trimEnd() + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export function getActiveHabitList(day: string, config?: HabitListConfig): string {
  const changes = config?.changes ?? [];
  for (let index = changes.length - 1; index >= 0; index--) {
    if (changes[index].day <= day) return changes[index].listId;
  }
  return DEFAULT_HABIT_LIST.id;
}

export function getPeriodHabitListId(
  key: string, periodicity: Periodicity, doc: PeriodDoc | null, config?: HabitListConfig,
): string {
  if (doc?.habitListId) return doc.habitListId;
  if (periodicity === 'daily') return getActiveHabitList(key, config);
  if (!config?.changes.length) return DEFAULT_HABIT_LIST.id;
  const lastDay = getDailyKey(endOfISOWeek(getPeriodStart(key, 'weekly')));
  const today = getDailyKey();
  return getActiveHabitList(lastDay > today ? today : lastDay, config);
}

export function resetHabitListHistory(config: HabitListConfig, day: string): HabitListConfig {
  const listId = getActiveHabitList(day, config);
  return { ...config, changes: listId === DEFAULT_HABIT_LIST.id ? [] : [{ day, listId }] };
}

export function assertHabitListRevision(doc: PeriodDoc | null, expectedRevision?: number) {
  if (expectedRevision !== undefined && (doc?.habitListRevision ?? 0) !== expectedRevision) {
    throw new Error('The active list changed. Reload the page and try again.');
  }
}

interface ListCopy {
  day: string;
  createdAt: Date;
  sourceId: string;
  listId: string;
  habits: readonly Habit[];
  settings: Partial<UserSettings>;
}

// Each period stores the groups and order for all lists together.
function copyPeriod(copy: ListCopy, periodicity: Periodicity, doc: PeriodDoc) {
  const { day, createdAt, sourceId, listId, habits, settings } = copy;
  const daily = periodicity === 'daily';
  const key = daily ? day : getWeeklyKey(getPeriodStart(day, 'daily'));
  const start = getPeriodStart(key, periodicity);
  const ids = new Map<string, string>();
  const addedHabits: Habit[] = [];
  for (const habit of habits) {
    if (habit.periodicity !== periodicity || (habit.habitListId ?? DEFAULT_HABIT_LIST.id) !== sourceId
      || !habitExistedInPeriod(habit, key, start)) continue;
    const id = crypto.randomUUID();
    ids.set(habit.id, id);
    addedHabits.push({ ...habit, id, habitListId: listId, createdAt, deletedFromPeriodKey: null });
  }

  const defaultGroups = (daily ? settings.defaultDailyTaskGroups : settings.defaultWeeklyTaskGroups) ?? [];
  const defaultOrder = (daily ? settings.defaultDailyHabitOrder : settings.defaultWeeklyHabitOrder) ?? [];
  const groups = doc.taskGroups ?? defaultGroups;
  const order = doc.habitOrder ?? defaultOrder;
  const remap = (original: string[]) => original.flatMap(id => ids.get(id) ?? []);
  const addedGroups: TaskGroup[] = [];
  for (const group of groups) {
    if ((group.habitListId ?? DEFAULT_HABIT_LIST.id) !== sourceId) continue;
    const habitIds = remap(group.habitIds);
    if (!habitIds.length) continue;
    const id = 'group_' + crypto.randomUUID();
    ids.set(group.id, id);
    addedGroups.push({ ...group, id, habitListId: listId, habitIds });
  }
  const addedOrder = remap(order);
  return {
    addedHabits,
    doc: { ...doc, taskGroups: [...groups, ...addedGroups], habitOrder: [...order, ...addedOrder] },
    defaultGroups: [...defaultGroups, ...addedGroups],
    defaultOrder: [...defaultOrder, ...addedOrder],
  };
}

export function prepareHabitListSelection(
  day: string,
  selection: HabitListSelection,
  dayDoc: PeriodDoc | null,
  weekDoc: PeriodDoc | null,
  settings: Partial<UserSettings> = {},
  habits?: readonly Habit[],
): HabitListChangeResult & { changed: boolean } {
  const config = settings.habitLists ?? { lists: [], changes: [] };
  let lists = config.lists;
  const sourceId = 'name' in selection ? selection.copyFromId : undefined;
  const existingId = 'listId' in selection ? selection.listId : sourceId;
  if (existingId !== undefined && existingId !== DEFAULT_HABIT_LIST.id && !lists.some(list => list.id === existingId)) {
    throw new Error('This list is unavailable. Reload the page and try again.');
  }
  let listId: string;
  if ('name' in selection) {
    const name = selection.name.trim();
    if (!name || name.length > MAX_HABIT_LIST_NAME) throw new Error('Enter a valid list name.');
    if ([DEFAULT_HABIT_LIST, ...lists].some(list => list.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('A list already uses that name.');
    }
    listId = crypto.randomUUID();
    lists = [...lists, { id: listId, name }];
  } else {
    listId = selection.listId;
  }

  const now = new Date();
  const emptyPeriod: PeriodDoc = { done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: now };
  if (listId === getActiveHabitList(day, config)) {
    return { config, dayDoc: dayDoc ?? emptyPeriod, weekDoc: weekDoc ?? emptyPeriod, changed: false };
  }

  const changes = config.changes.filter(change => change.day !== day);
  if (listId !== getActiveHabitList(day, { lists, changes })) {
    changes.push({ day, listId });
    changes.sort((a, b) => a.day.localeCompare(b.day));
  }
  const resetChecks = (doc: PeriodDoc | null): PeriodDoc => ({
    ...(doc ?? emptyPeriod),
    done: {},
    subDone: {},
    habitListId: listId,
    habitListRevision: (doc?.habitListRevision ?? 0) + 1,
    updatedAt: now,
  });
  const daily = resetChecks(dayDoc);
  const weekly = { ...resetChecks(weekDoc), skippedHabitIds: [] };
  const result = { config: { lists, changes }, dayDoc: daily, weekDoc: weekly, changed: true };
  if (!sourceId) return result;
  if (!habits) throw new Error('Could not load habits. Try again.');

  const copy = { day, createdAt: now, sourceId, listId, habits, settings };
  const dayCopy = copyPeriod(copy, 'daily', daily);
  const weekCopy = copyPeriod(copy, 'weekly', weekly);
  return {
    ...result,
    dayDoc: dayCopy.doc,
    weekDoc: weekCopy.doc,
    addedHabits: [...dayCopy.addedHabits, ...weekCopy.addedHabits],
    defaults: {
      defaultDailyTaskGroups: dayCopy.defaultGroups,
      defaultDailyHabitOrder: dayCopy.defaultOrder,
      defaultWeeklyTaskGroups: weekCopy.defaultGroups,
      defaultWeeklyHabitOrder: weekCopy.defaultOrder,
    },
  };
}
