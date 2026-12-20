import type { Habit, OneOffHabit, PeriodDoc, DataProvider, HabitListConfig } from '../types';
import { getDailyKey, getWeeklyKey, getPeriodStart } from './dateUtils';
import { startOfDay, startOfISOWeek, subDays, subWeeks } from 'date-fns';
import { DEFAULT_HABIT_LIST, getPeriodHabitListId } from './habitLists';

export interface ComputedHabit {
  id: string;
  name: string;
  isOneOff: boolean;
  categoryId?: string;
  multiplicity: number;
  subDone: number;
  isAntiTask: boolean;
  order: number;
  needsCatchUp?: boolean;
}

export interface PeriodStats {
  to_do: number;
  done: number;
  ratio: number;
  isAbsent: boolean;
  habits: (ComputedHabit & { completed: boolean })[];
}

export function getCompletionPoints(habit: PeriodStats['habits'][number], periodicity: 'daily' | 'weekly'): number {
  if (!habit.completed) return 0;
  if (periodicity === 'weekly' && habit.multiplicity <= 1 && !habit.isAntiTask) {
    return Math.max(1, habit.subDone);
  }
  return 1;
}

// For multi-step anti-tasks the boxes count slips, not successes.
function stepProgress(habit: Pick<Habit, 'multiplicity' | 'isAntiTask'>, subDone: number) {
  const threshold = habit.multiplicity || 1;
  return { subDone, completed: habit.isAntiTask ? subDone < threshold : subDone >= threshold };
}

export function toggleHabitStep(habit: ComputedHabit, index: number) {
  return stepProgress(habit, index < habit.subDone ? index : index + 1);
}

export function countForCompletion(habit: ComputedHabit, completed: boolean): number {
  if (habit.isAntiTask && habit.multiplicity > 1) return completed ? 0 : habit.multiplicity;
  return completed ? habit.multiplicity : 0;
}

export function toggleGroupChecks(visible: PeriodStats['habits'], doc: PeriodDoc | null) {
  const completed = !visible.every(h => h.completed);
  const done = { ...doc?.done };
  const subDone = { ...doc?.subDone };
  for (const habit of visible) {
    // Completing a mixed group must preserve existing repetitions and partial slip counts.
    if (habit.completed === completed) continue;
    done[habit.id] = completed;
    subDone[habit.id] = countForCompletion(habit, completed);
  }
  return { done, subDone };
}

function readProgress(habit: Pick<Habit, 'id' | 'multiplicity' | 'isAntiTask'>, doc: PeriodDoc | null) {
  const marked = doc?.done?.[habit.id];
  const count = doc?.subDone?.[habit.id];
  const multiplicity = habit.multiplicity || 1;
  if (multiplicity > 1) {
    if (habit.isAntiTask) {
      // Older master checkboxes recorded a failure without a positive count.
      // A positive count is authoritative even if Today saved an inverted flag.
      if (marked === false && !count) return { completed: false, subDone: 0 };
      return stepProgress(habit, count ?? 0);
    }
    const subDone = count ?? (marked ? multiplicity : 0);
    return { subDone, completed: marked === true || subDone >= multiplicity };
  }
  const completed = habit.isAntiTask ? marked !== false : marked === true;
  return { completed, subDone: completed ? Math.max(1, count ?? 1) : 0 };
}

/**
 * Checks if a period doc has any entered data by the user.
 */
export function hasEnteredData(periodDoc: PeriodDoc | null | undefined): boolean {
  if (!periodDoc) return false;
  if (periodDoc.habitListRevision) return true;
  if (periodDoc.done && Object.keys(periodDoc.done).length > 0) return true;
  if (periodDoc.subDone && Object.values(periodDoc.subDone).some(v => typeof v === 'number' && v > 0)) return true;
  if (periodDoc.oneOffHabits && periodDoc.oneOffHabits.length > 0) return true;
  if (periodDoc.skippedHabitIds && periodDoc.skippedHabitIds.length > 0) return true;
  return false;
}

/**
 * Checks if a period should be considered absent.
 * - If explicitly marked by user (isAbsent === true / false), honors it.
 * - If past period with no data entered, automatically marks as absent.
 */
export function isPeriodAbsent(
  periodDoc: PeriodDoc | null | undefined,
  periodKey: string,
  periodicity: 'daily' | 'weekly',
  currentDate: Date = new Date()
): boolean {
  if (periodDoc?.isAbsent === true) return true;
  if (periodDoc?.isAbsent === false) return false;

  const currentKey = periodicity === 'daily' ? getDailyKey(currentDate) : getWeeklyKey(currentDate);
  const isPast = periodKey < currentKey;

  if (isPast && !hasEnteredData(periodDoc)) {
    return true;
  }

  return false;
}

function habitExistedInPeriod(habit: Habit, key: string, periodStart: Date): boolean {
  if (habit.deletedFromPeriodKey && key >= habit.deletedFromPeriodKey) return false;

  const value = habit.createdAt;
  const created = value instanceof Date ? value
    : typeof value?.toDate === 'function' ? value.toDate()
    : new Date(value as unknown as string);
  const createdPeriod = habit.periodicity === 'daily' ? startOfDay(created) : startOfISOWeek(created);
  return Number.isNaN(createdPeriod.getTime()) || createdPeriod <= periodStart;
}

export const computePeriodStats = (
  periodKey: string,
  periodicity: 'daily' | 'weekly',
  allHabits: Habit[],
  periodDoc: PeriodDoc | null,
  categoryId?: string,
  listScope?: HabitListConfig | { activeListId: string }
): PeriodStats => {
  const isAbsent = isPeriodAbsent(periodDoc, periodKey, periodicity);
  const habits: (ComputedHabit & { completed: boolean })[] = [];
  const filterCat = categoryId && categoryId !== 'all' ? categoryId : null;
  
  // 1. Recurring habits
  const periodStart = getPeriodStart(periodKey, periodicity);
  const skipped = new Set(periodDoc?.skippedHabitIds);
  const listConfig = listScope && 'changes' in listScope ? listScope : undefined;
  const activeListId = listScope && 'activeListId' in listScope
    ? listScope.activeListId
    : getPeriodHabitListId(periodKey, periodicity, periodDoc, listConfig);
  const recurring = allHabits.filter(h =>
    h.periodicity === periodicity && (!filterCat || h.categoryId === filterCat)
    && (h.habitListId ?? DEFAULT_HABIT_LIST.id) === activeListId
    && !skipped.has(h.id) && habitExistedInPeriod(h, periodKey, periodStart));

  function addHabit(habit: OneOffHabit, isOneOff: boolean, order: number) {
    const progress = isAbsent ? { completed: false, subDone: 0 } : readProgress(habit, periodDoc);
    habits.push({
      id: habit.id,
      name: habit.name,
      isOneOff,
      categoryId: habit.categoryId,
      multiplicity: habit.multiplicity || 1,
      isAntiTask: !!habit.isAntiTask,
      order,
      ...progress,
    });
  }

  recurring.forEach(h => addHabit(h, false, h.order || 0));

  // 2. One-off habits
  for (const habit of periodDoc?.oneOffHabits ?? []) {
    if (!filterCat || habit.categoryId === filterCat) addHabit(habit, true, 999);
  }

  // 3. Sort
  habits.sort((a, b) => {
    // Primary: completion status (unchecked first)
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1;
    }

    // Secondary: habitOrder if available
    if (periodDoc?.habitOrder) {
      const orderMap = new Map(periodDoc.habitOrder.map((id, index) => [id, index]));
      const orderA = orderMap.has(a.id) ? orderMap.get(a.id)! : 999;
      const orderB = orderMap.has(b.id) ? orderMap.get(b.id)! : 999;
      if (orderA !== orderB) return orderA - orderB;
    }

    // Tertiary: fallback to Habit.order
    if (a.order !== b.order) return a.order - b.order;

    // Fallback to name for stability
    return a.name.localeCompare(b.name);
  });

  const to_do = habits.length;
  const doneCount = isAbsent ? 0 : habits.reduce((total, habit) => total + getCompletionPoints(habit, periodicity), 0);
  const ratio = (to_do === 0 || isAbsent) ? 0 : doneCount / to_do;

  return {
    to_do,
    done: doneCount,
    ratio,
    isAbsent,
    habits
  };
};

/** Returns unfinished habits from yesterday or from the most recent active week. */
export async function getUncompletedHabitsFromPreviousPeriod(
  data: DataProvider,
  uid: string,
  periodicity: 'daily' | 'weekly',
  habits: Habit[],
  currentDate: Date = new Date(),
  listConfig?: HabitListConfig
): Promise<Set<string>> {
  const relevantHabits = habits.filter(h => h.periodicity === periodicity);
  const uncompletedIds = new Set<string>();
  if (!relevantHabits.length) return uncompletedIds;

  let key: string;
  let doc: PeriodDoc | null;
  if (periodicity === 'daily') {
    key = getDailyKey(subDays(currentDate, 1));
    doc = await data.getPeriodDoc(uid, periodicity, key);
    if (isPeriodAbsent(doc, key, periodicity, currentDate)) return uncompletedIds;
  } else {
    const keys = Array.from({ length: 52 }, (_, index) => getWeeklyKey(subWeeks(currentDate, index + 1)));
    const docs = await data.getPeriodDocs(uid, periodicity, keys[keys.length - 1], keys[0]);
    const active = keys.find(candidate => !isPeriodAbsent(docs[candidate], candidate, periodicity, currentDate));
    if (!active) return uncompletedIds;
    key = active;
    doc = docs[key] ?? null;
  }

  const periodStart = getPeriodStart(key, periodicity);
  const skipped = new Set(doc?.skippedHabitIds);
  const listId = getPeriodHabitListId(key, periodicity, doc, listConfig);
  for (const habit of relevantHabits) {
    if ((habit.habitListId ?? DEFAULT_HABIT_LIST.id) !== listId) continue;
    if (!habitExistedInPeriod(habit, key, periodStart)) continue;

    if (skipped.has(habit.id) || !readProgress(habit, doc).completed) uncompletedIds.add(habit.id);
  }
  return uncompletedIds;
}
