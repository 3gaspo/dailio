import { Habit, PeriodDoc, DataProvider } from '../types';
import { getDailyKey, getWeeklyKey, getPeriodStart } from './dateUtils';
import { startOfDay, startOfISOWeek, subDays, subWeeks } from 'date-fns';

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

/**
 * Checks if a period doc has any entered data by the user.
 */
export function hasEnteredData(periodDoc: PeriodDoc | null | undefined): boolean {
  if (!periodDoc) return false;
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
  categoryId?: string
): PeriodStats => {
  const isAbsent = isPeriodAbsent(periodDoc, periodKey, periodicity);
  const habits: (ComputedHabit & { completed: boolean })[] = [];
  const filterCat = categoryId && categoryId !== 'all' ? categoryId : null;
  
  // 1. Recurring habits
  const periodStart = getPeriodStart(periodKey, periodicity);
  const skipped = new Set(periodDoc?.skippedHabitIds);
  const recurring = allHabits.filter(h =>
    h.periodicity === periodicity && (!filterCat || h.categoryId === filterCat)
    && !skipped.has(h.id) && habitExistedInPeriod(h, periodKey, periodStart));

  recurring.forEach(h => {
    const multiplicity = h.multiplicity || 1;
    const isAntiTask = !!h.isAntiTask;
    const isDoneExplicitly = periodDoc?.done?.[h.id];
    const rawCount = periodDoc?.subDone?.[h.id];

    let completed: boolean;
    let subDone: number;

    if (isAbsent) {
      // On an absent day, habits (including anti-tasks) are not active/completed
      completed = false;
      subDone = 0;
    } else if (multiplicity > 1) {
      if (rawCount !== undefined) {
        subDone = rawCount;
        completed = isAntiTask 
          ? (isDoneExplicitly !== false && subDone < multiplicity) 
          : (isDoneExplicitly === true || subDone >= multiplicity);
      } else {
        completed = isAntiTask 
          ? (isDoneExplicitly !== false) 
          : (isDoneExplicitly === true);
        subDone = completed ? multiplicity : 0;
      }
    } else {
      completed = isAntiTask 
        ? (isDoneExplicitly !== false) 
        : (isDoneExplicitly === true);
      subDone = completed
        ? (rawCount !== undefined && rawCount > 0 ? rawCount : 1)
        : 0;
    }

    habits.push({
      id: h.id,
      name: h.name,
      isOneOff: false,
      categoryId: h.categoryId,
      multiplicity,
      subDone,
      completed,
      isAntiTask,
      order: h.order || 0
    });
  });

  // 2. One-off habits
  if (periodDoc?.oneOffHabits) {
    periodDoc.oneOffHabits.forEach(h => {
      if (filterCat && h.categoryId !== filterCat) return;
      const multiplicity = h.multiplicity || 1;
      const isAntiTask = !!h.isAntiTask;
      const isDoneExplicitly = periodDoc?.done?.[h.id];
      const rawCount = periodDoc?.subDone?.[h.id];

      let completed: boolean;
      let subDone: number;

      if (isAbsent) {
        completed = false;
        subDone = 0;
      } else if (multiplicity > 1) {
        if (rawCount !== undefined) {
          subDone = rawCount;
          completed = isAntiTask 
            ? (isDoneExplicitly !== false && subDone < multiplicity) 
            : (isDoneExplicitly === true || subDone >= multiplicity);
        } else {
          completed = isAntiTask 
            ? (isDoneExplicitly !== false) 
            : (isDoneExplicitly === true);
          subDone = completed ? multiplicity : 0;
        }
      } else {
        completed = isAntiTask 
          ? (isDoneExplicitly !== false) 
          : (isDoneExplicitly === true);
        subDone = completed
          ? (rawCount !== undefined && rawCount > 0 ? rawCount : 1)
          : 0;
      }

      habits.push({
        id: h.id,
        name: h.name,
        isOneOff: true,
        categoryId: h.categoryId,
        multiplicity,
        subDone,
        completed,
        isAntiTask,
        order: 999 // One-offs always at the end by default if no habitOrder
      });
    });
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
  let doneCount = 0;
  if (!isAbsent) {
    habits.forEach(h => {
      if (!h.completed) return;
      if (periodicity === 'weekly' && h.multiplicity <= 1 && !h.isAntiTask) {
        // Weekly tasks without multiplicity can be done multiple times, counting as multiple points
        doneCount += Math.max(1, h.subDone);
      } else {
        // Regular tasks and tasks that require multiplicity count only as 1 once fully completed
        doneCount += 1;
      }
    });
  }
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
  currentDate: Date = new Date()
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
  for (const habit of relevantHabits) {
    if (!habitExistedInPeriod(habit, key, periodStart)) continue;

    const multiplicity = habit.multiplicity || 1;
    const markedDone = doc?.done?.[habit.id];
    const count = doc?.subDone?.[habit.id];
    const completed = habit.isAntiTask
      ? markedDone !== false && (multiplicity <= 1 || count === undefined || count < multiplicity)
      : markedDone === true || (multiplicity > 1 && count !== undefined && count >= multiplicity);
    if (skipped.has(habit.id) || !completed) uncompletedIds.add(habit.id);
  }
  return uncompletedIds;
}
