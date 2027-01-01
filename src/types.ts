import { Timestamp } from 'firebase/firestore';

export type Periodicity = 'daily' | 'weekly';

export interface HabitList {
  id: string;
  name: string;
}

export interface HabitListConfig {
  // Legacy habits without a list ID belong to Default, even after its removal.
  defaultName?: string | null;
  lists: HabitList[];
  changes: { day: string; listId: string }[];
}

export type HabitListSelection =
  | { listId: string }
  | { name: string; copyFromId?: string }
  | { rename: HabitList; newName: string }
  | { remove: HabitList; replacement?: HabitList | null };

export interface HabitListChangeResult {
  config: HabitListConfig;
  settingsOnly?: boolean;
  dayDoc: PeriodDoc;
  weekDoc: PeriodDoc;
  addedHabits?: Habit[];
  defaults?: Pick<UserSettings, 'defaultDailyHabitOrder' | 'defaultDailyTaskGroups' | 'defaultWeeklyHabitOrder' | 'defaultWeeklyTaskGroups'>;
}

export interface Category {
  id: string;
  name: string;
  color?: string;
}

export interface Habit {
  id: string;
  habitListId?: string;
  name: string;
  periodicity: Periodicity;
  createdAt: Date | Timestamp;
  deletedFromPeriodKey: string | null;
  order?: number;
  categoryId?: string;
  multiplicity?: number;
  isAntiTask?: boolean;
}

export type StarterHabit = Pick<Habit, 'name' | 'periodicity' | 'categoryId'>;

export interface OneOffHabit {
  id: string;
  name: string;
  categoryId?: string;
  multiplicity?: number;
  isAntiTask?: boolean;
}

export interface TaskGroup {
  id: string;
  habitListId?: string;
  name: string;
  habitIds: string[];
  periodicity: Periodicity;
}

export interface PeriodDoc {
  done: Record<string, boolean>;
  habitListId?: string;
  habitListRevision?: number;
  subDone?: Record<string, number>;
  skippedHabitIds: string[];
  oneOffHabits: OneOffHabit[];
  habitOrder?: string[];
  taskGroups?: TaskGroup[];
  isAbsent?: boolean;
  updatedAt: Date | Timestamp;
}

export interface User {
  uid: string;
  email: string | null;
}

export interface AuthProvider {
  getUser: () => User | null;
  signIn: (email: string, pass: string) => Promise<void>;
  signUp: (email: string, pass: string) => Promise<void>;
  resetPassword?: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  onAuthStateChanged: (callback: (user: User | null) => void, onError?: (error: unknown) => void) => () => void;
}

export type ResetOption = 'history' | 'all';

export interface UserSettings {
  dailyObjective: number; // 0 to 1
  weeklyObjective: number; // 0 to 1
  theme?: 'light' | 'dark';
  categoriesInitialized?: boolean;
  starterHabitsHandled?: boolean;
  habitLists?: HabitListConfig;
  defaultDailyHabitOrder?: string[];
  defaultDailyTaskGroups?: TaskGroup[];
  defaultWeeklyHabitOrder?: string[];
  defaultWeeklyTaskGroups?: TaskGroup[];
}

export type HabitConversion = ({
  kind?: 'toOneOff';
  original: Habit;
} | {
  kind: 'toRecurring' | 'moveOneOff';
  original: OneOffHabit & { periodicity: Periodicity };
  habitListId: string;
}) & {
  replacement: OneOffHabit;
  sourceKey: string;
  sourceRevision: number;
  target: Periodicity;
  targetKey: string;
  targetRevision: number;
  todayOnly?: boolean;
}

interface Placement {
  groupId: string;
  newGroup?: TaskGroup;
}

interface TodayEdit extends Placement {
  fields: Partial<Omit<OneOffHabit, 'id'>>;
  previousGroupId: string;
}

export type TodayChange = {
  periodicity: Periodicity;
  periodKey: string;
  revision: number;
} & (
  | { kind: 'group'; item: TaskGroup }
  | { kind: 'task'; item: OneOffHabit }
  | { kind: 'habit'; item: Habit }
  | { kind: 'editHabit'; item: Habit; edit: TodayEdit }
  | { kind: 'editTask'; item: OneOffHabit; edit: TodayEdit }
  | { kind: 'addHabit'; item: Habit; placement: Placement }
  | { kind: 'addTask'; item: OneOffHabit; placement: Placement }
);

export interface DataProvider {
  convertHabit: (uid: string, change: HabitConversion) => Promise<void>;
  // Habits
  getHabits: (uid: string) => Promise<Habit[]>;
  addHabit: (uid: string, habit: Omit<Habit, 'id'>) => Promise<string>;
  completeStarterHabits: (uid: string, selected: readonly StarterHabit[]) => Promise<void>;
  updateHabit: (uid: string, habitId: string, data: Partial<Habit>) => Promise<void>;
  deleteHabit: (uid: string, habitId: string) => Promise<void>;
  applyTodayChange: (uid: string, change: TodayChange) => Promise<PeriodDoc>;
  updateHabitOrder: (uid: string, habitId: string, order: number) => Promise<void>;
  
  // Period Docs
  getPeriodDoc: (uid: string, periodicity: Periodicity, periodKey: string) => Promise<PeriodDoc | null>;
  getPeriodDocs: (uid: string, periodicity: Periodicity, startKey: string, endKey: string) => Promise<Record<string, PeriodDoc>>;
  updatePeriodDoc: (uid: string, periodicity: Periodicity, periodKey: string, data: Partial<PeriodDoc>, expectedRevision?: number, base?: PeriodDoc | null) => Promise<void>;
  selectHabitList: (uid: string, day: string, selection: HabitListSelection, expectedRevisions: Record<Periodicity, number>) => Promise<HabitListChangeResult>;
  
  // Settings
  getSettings: (uid: string) => Promise<UserSettings>;
  updateSettings: (uid: string, settings: Partial<UserSettings>) => Promise<void>;

  // Actions
  resetData: (uid: string, option: ResetOption) => Promise<void>;

  // Categories
  getCategories: (uid: string) => Promise<Category[]>;
  addCategory: (uid: string, name: string, color?: string) => Promise<string>;
  updateCategory: (uid: string, categoryId: string, data: Partial<Category>) => Promise<void>;
  deleteCategory: (uid: string, categoryId: string) => Promise<void>;
}
