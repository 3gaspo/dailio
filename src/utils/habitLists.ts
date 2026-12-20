import { endOfISOWeek } from 'date-fns';
import type { HabitListChangeResult, HabitListConfig, HabitListSelection, PeriodDoc, Periodicity } from '../types';
import { getDailyKey, getPeriodStart } from './dateUtils';

export const DEFAULT_HABIT_LIST = { id: 'default', name: 'Default' };
export const MAX_HABIT_LIST_NAME = 60;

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

export function prepareHabitListSelection(
  day: string,
  selection: HabitListSelection,
  dayDoc: PeriodDoc | null,
  weekDoc: PeriodDoc | null,
  config: HabitListConfig = { lists: [], changes: [] },
): HabitListChangeResult & { changed: boolean } {
  let lists = config.lists;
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
    if (listId !== DEFAULT_HABIT_LIST.id && !lists.some(list => list.id === listId)) {
      throw new Error('This list is unavailable. Reload the page and try again.');
    }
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
  return {
    config: { lists, changes },
    dayDoc: resetChecks(dayDoc),
    weekDoc: { ...resetChecks(weekDoc), skippedHabitIds: [] },
    changed: true,
  };
}
