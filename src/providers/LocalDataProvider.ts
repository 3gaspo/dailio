import { appStorage } from '@3gaspo/app-ui/guestSession';
import { DataProvider, Habit, PeriodDoc, Periodicity, Category, UserSettings, ResetOption, StarterHabit, HabitListSelection, HabitConversion, TodayChange } from '../types';
import { getCategoryDefaultColor } from '../utils/categoryUtils';
import { DEFAULT_THEME } from '@3gaspo/app-ui/themePreference';
import { buildStarterHabits } from '../utils/starterHabits';
import { mergePeriod, prepareConversion, prepareTodayChange } from '../utils/periodChanges';
import { assertHabitListRevision, prepareHabitListSelection, resetHabitListHistory } from '../utils/habitLists';
import { getDailyKey, getPeriodStart, getWeeklyKey } from '../utils/dateUtils';

interface HabitStorage {
  habits: Habit[];
  starterHabitsHandled?: boolean;
}

const newHabitId = () => Math.random().toString(36).slice(2, 11);

export class LocalDataProvider implements DataProvider {
  private async withLock<T>(uid: string, operation: () => T): Promise<T> {
    const locks = globalThis.window?.navigator?.locks;
    return locks ? locks.request(this.getStorageKey(uid, 'habits'), operation) : operation();
  }

  private writeTogether(operation: (write: (key: string, value: unknown) => void) => void) {
    const undo = new Map<string, string | null>();
    try {
      operation((key, value) => {
        const before = appStorage.getItem(key);
        appStorage.setItem(key, JSON.stringify(value));
        if (!undo.has(key)) undo.set(key, before);
      });
    } catch (error) {
      for (const [key, value] of [...undo].reverse()) {
        if (value === null) appStorage.removeItem(key);
        else appStorage.setItem(key, value);
      }
      throw error;
    }
  }

  async convertHabit(uid: string, change: HabitConversion) {
    await this.withLock(uid, () => {
      const storage = this.readHabitStorage(uid);
      const habit = storage.habits.find(h => h.id === change.original.id);
      const sourceKey = this.getStorageKey(uid, `period_${change.original.periodicity}_${change.sourceKey}`);
      const targetKey = this.getStorageKey(uid, `period_${change.target}_${change.targetKey}`);
      const settingsKey = this.getStorageKey(uid, 'settings');
      const read = (key: string) => JSON.parse(appStorage.getItem(key) ?? 'null');
      const settings = this.readSettings(appStorage.getItem(settingsKey));
      const { destination, previous, defaults, created } = prepareConversion(change, habit, read(sourceKey), read(targetKey),
        settings, change.kind === 'toRecurring' ? newHabitId() : undefined);
      this.writeTogether(write => {
        write(targetKey, destination);
        if (previous) {
          write(sourceKey, previous);
          write(settingsKey, { ...settings, ...defaults });
        }
        // A promoted task gets a fresh ID so a prior recurring definition stays in history.
        if (created) storage.habits.push(created);
        else if (change.kind === 'moveOneOff') return;
        else habit!.deletedFromPeriodKey = change.sourceKey;
        this.writeHabitStorage(uid, storage);
      });
    });
  }

  private getStorageKey(uid: string, type: string) {
    return `dailio_${uid}_${type}`;
  }

  async getSettings(uid: string): Promise<UserSettings> {
    const data = appStorage.getItem(this.getStorageKey(uid, 'settings'));
    const settings = this.readSettings(data);
    if (this.readHabitStorage(uid).starterHabitsHandled) settings.starterHabitsHandled = true;
    return settings;
  }

  private readSettings(data: string | null): UserSettings {
    const settings = data ? JSON.parse(data) : { dailyObjective: 0.8, weeklyObjective: 0.8 };
    return { ...settings, theme: settings.theme ?? DEFAULT_THEME };
  }

  async updateSettings(uid: string, settings: Partial<UserSettings>): Promise<void> {
    return this.withLock(uid, () => {
      const current = this.readSettings(appStorage.getItem(this.getStorageKey(uid, 'settings')));
      const updated = { ...current, ...settings };
      appStorage.setItem(this.getStorageKey(uid, 'settings'), JSON.stringify(updated));
    });
  }

  private readHabitStorage(uid: string): HabitStorage {
    const data = appStorage.getItem(this.getStorageKey(uid, 'habits'));
    const stored = data ? JSON.parse(data) : [];
    return Array.isArray(stored) ? { habits: stored } : stored;
  }

  private writeHabitStorage(uid: string, state: HabitStorage) {
    appStorage.setItem(this.getStorageKey(uid, 'habits'), JSON.stringify(state.starterHabitsHandled ? state : state.habits));
  }

  async getHabits(uid: string): Promise<Habit[]> {
    return this.readHabitStorage(uid).habits;
  }

  async completeStarterHabits(uid: string, selected: readonly StarterHabit[]): Promise<void> {
    return this.withLock(uid, () => {
      const state = this.readHabitStorage(uid);
      if (state.starterHabitsHandled) return;
      const additions = buildStarterHabits(selected, state.habits).map(habit => ({ ...habit, id: newHabitId() }));
      // Keep the additions and the dismissal in one storage write.
      this.writeHabitStorage(uid, { habits: [...state.habits, ...additions], starterHabitsHandled: true });
    });
  }

  async addHabit(uid: string, habit: Omit<Habit, 'id'>): Promise<string> {
    return this.withLock(uid, () => {
      const state = this.readHabitStorage(uid);
      const newHabit = { ...habit, id: newHabitId() };
      state.habits.push(newHabit);
      this.writeHabitStorage(uid, state);
      return newHabit.id;
    });
  }

  async updateHabit(uid: string, habitId: string, data: Partial<Habit>): Promise<void> {
    return this.withLock(uid, () => {
      const state = this.readHabitStorage(uid);
      const { habits } = state;
      const index = habits.findIndex(h => h.id === habitId);
      if (index !== -1) {
        const updated = { ...habits[index], ...data };
        if (data.categoryId === '' || data.categoryId === undefined || data.categoryId === null) {
          delete updated.categoryId;
        }
        habits[index] = updated;
        this.writeHabitStorage(uid, state);
      }
    });
  }

  async deleteHabit(uid: string, habitId: string): Promise<void> {
    return this.withLock(uid, () => {
      const state = this.readHabitStorage(uid);
      this.writeHabitStorage(uid, { ...state, habits: state.habits.filter(h => h.id !== habitId) });
    });
  }

  async applyTodayChange(uid: string, change: TodayChange) {
    return this.withLock(uid, () => {
      const periodKey = this.getStorageKey(uid, `period_${change.periodicity}_${change.periodKey}`);
      const settingsKey = this.getStorageKey(uid, 'settings');
      const current = JSON.parse(appStorage.getItem(periodKey) ?? 'null');
      const settings = this.readSettings(appStorage.getItem(settingsKey));
      const state = change.kind === 'habit' || change.kind === 'editHabit' || change.kind === 'addHabit'
        ? this.readHabitStorage(uid) : undefined;
      const habit = state?.habits.find(h => h.id === change.item.id);
      const { period, defaults, habitUpdate } = prepareTodayChange(change, current, settings, habit);
      this.writeTogether(write => {
        write(periodKey, period);
        write(settingsKey, { ...settings, ...defaults });
        if (change.kind === 'addHabit') {
          state.habits.push(change.item);
          this.writeHabitStorage(uid, state);
        } else if (habit && habitUpdate) {
          Object.assign(habit, habitUpdate);
          if (habitUpdate.categoryId === '') delete habit.categoryId;
          this.writeHabitStorage(uid, state);
        }
      });
      return period;
    });
  }

  async updateHabitOrder(uid: string, habitId: string, order: number): Promise<void> {
    return this.withLock(uid, () => {
      const state = this.readHabitStorage(uid);
      const habit = state.habits.find(h => h.id === habitId);
      if (habit) {
        habit.order = order;
        this.writeHabitStorage(uid, state);
      }
    });
  }

  async getPeriodDoc(uid: string, periodicity: Periodicity, periodKey: string): Promise<PeriodDoc | null> {
    const key = this.getStorageKey(uid, `period_${periodicity}_${periodKey}`);
    const data = appStorage.getItem(key);
    return data ? JSON.parse(data) : null;
  }

  async updatePeriodDoc(uid: string, periodicity: Periodicity, periodKey: string, data: Partial<PeriodDoc>, expectedRevision?: number, base?: PeriodDoc | null): Promise<void> {
    return this.withLock(uid, () => {
      const key = this.getStorageKey(uid, `period_${periodicity}_${periodKey}`);
      const stored = appStorage.getItem(key);
      const existing: PeriodDoc | null = stored ? JSON.parse(stored) : null;
      assertHabitListRevision(existing, expectedRevision);
      const current = existing ?? {
        done: {},
        skippedHabitIds: [],
        oneOffHabits: [],
        updatedAt: new Date()
      };
      const updated = { ...current, ...mergePeriod(existing, base, data), updatedAt: new Date() };
      appStorage.setItem(key, JSON.stringify(updated));
    });
  }

  async selectHabitList(uid: string, day: string, selection: HabitListSelection, expectedRevisions: Record<Periodicity, number>) {
    return this.withLock(uid, () => {
      if (day !== getDailyKey()) throw new Error('The day has changed. Try again.');
      const settingsKey = this.getStorageKey(uid, 'settings');
      const dayKey = this.getStorageKey(uid, `period_daily_${day}`);
      const weekKey = this.getStorageKey(uid, `period_weekly_${getWeeklyKey(getPeriodStart(day, 'daily'))}`);
      const storedSettings = appStorage.getItem(settingsKey);
      const settings = this.readSettings(storedSettings);
      const storedDay = appStorage.getItem(dayKey);
      const storedWeek = appStorage.getItem(weekKey);
      const dayDoc: PeriodDoc | null = storedDay ? JSON.parse(storedDay) : null;
      const weekDoc: PeriodDoc | null = storedWeek ? JSON.parse(storedWeek) : null;
      assertHabitListRevision(dayDoc, expectedRevisions.daily);
      assertHabitListRevision(weekDoc, expectedRevisions.weekly);
      const storage = 'name' in selection && selection.copyFromId ? this.readHabitStorage(uid) : undefined;
      const { changed, ...result } = prepareHabitListSelection(day, selection, dayDoc, weekDoc, settings, storage?.habits);
      if (!changed) return result;
      if (result.settingsOnly) {
        appStorage.setItem(settingsKey, JSON.stringify({ ...settings, habitLists: result.config }));
        return result;
      }

      const undo: { key: string; value: string | null }[] = [];
      try {
        appStorage.setItem(dayKey, JSON.stringify(result.dayDoc));
        undo.push({ key: dayKey, value: storedDay });
        appStorage.setItem(weekKey, JSON.stringify(result.weekDoc));
        undo.push({ key: weekKey, value: storedWeek });
        appStorage.setItem(settingsKey, JSON.stringify({ ...settings, ...result.defaults, habitLists: result.config }));
        undo.push({ key: settingsKey, value: storedSettings });
        if (storage && result.addedHabits?.length) {
          storage.habits.push(...result.addedHabits);
          this.writeHabitStorage(uid, storage);
        }
      } catch (error) {
        for (const { key, value } of undo.reverse()) {
          if (value === null) appStorage.removeItem(key);
          else appStorage.setItem(key, value);
        }
        throw error;
      }
      return result;
    });
  }

  async getPeriodDocs(uid: string, periodicity: Periodicity, startKey: string, endKey: string): Promise<Record<string, PeriodDoc>> {
    const prefix = this.getStorageKey(uid, `period_${periodicity}_`);
    const periods: Record<string, PeriodDoc> = {};
    for (const storageKey of appStorage.keys()) {
      if (!storageKey.startsWith(prefix)) continue;
      const key = storageKey.slice(prefix.length);
      if (key < startKey || key > endKey) continue;
      const value = appStorage.getItem(storageKey);
      if (value) periods[key] = JSON.parse(value);
    }
    return periods;
  }

  async resetData(uid: string, option: 'history' | 'all'): Promise<void> {
    const keys = appStorage.keys();
    keys.forEach(k => {
      if (option === 'all') {
        if (k.startsWith(`dailio_${uid}`)) {
          appStorage.removeItem(k);
        }
      } else {
        // history only: delete period docs but keep habits
        if (k.startsWith(`dailio_${uid}_period_`)) {
          appStorage.removeItem(k);
        }
      }
    });

    // If history only, we also need to update habit createdAt to "now"
    // so they don't show up as red in the past.
    if (option === 'history') {
      const settingsKey = this.getStorageKey(uid, 'settings');
      const settings = this.readSettings(appStorage.getItem(settingsKey));
      if (settings.habitLists) {
        const habitLists = resetHabitListHistory(settings.habitLists, getDailyKey());
        appStorage.setItem(settingsKey, JSON.stringify({ ...settings, habitLists }));
      }
      const state = this.readHabitStorage(uid);
      const now = new Date();
      state.habits.forEach(h => {
        h.createdAt = now;
      });
      this.writeHabitStorage(uid, state);
    }
  }

  async getCategories(uid: string): Promise<Category[]> {
    const data = appStorage.getItem(this.getStorageKey(uid, 'categories'));
    if (data === null) {
      const existingAccount = appStorage.getItem(this.getStorageKey(uid, 'settings')) !== null || appStorage.getItem(this.getStorageKey(uid, 'habits')) !== null;
      const defaults = existingAccount ? [] : [
        { id: 'cat_chores', name: 'Chores', color: '#EAB308' },
        { id: 'cat_sport', name: 'Sport', color: '#F97316' },
        { id: 'cat_culture', name: 'Culture', color: '#22C55E' },
        { id: 'cat_work', name: 'Work', color: '#3B82F6' },
        { id: 'cat_social', name: 'Social', color: '#EC4899' },
        { id: 'cat_projects', name: 'Projects', color: '#A855F7' },
        { id: 'cat_hygiene', name: 'Hygiene', color: '#14B8A6' }
      ];
      appStorage.setItem(this.getStorageKey(uid, 'categories'), JSON.stringify(defaults));
      return defaults;
    }
    const parsed: Category[] = JSON.parse(data);
    return parsed.filter(c => c.name.trim().toLowerCase() !== 'uncategorized').map(c => ({
      ...c,
      color: c.color || getCategoryDefaultColor(c.name)
    }));
  }

  async addCategory(uid: string, name: string, color?: string): Promise<string> {
    if (name.trim().toLowerCase() === 'uncategorized') throw new Error('Uncategorized is reserved for entries without a category.');
    const categories = await this.getCategories(uid);
    const id = Math.random().toString(36).substr(2, 9);
    const catColor = color || getCategoryDefaultColor(name);
    categories.push({ id, name, color: catColor });
    appStorage.setItem(this.getStorageKey(uid, 'categories'), JSON.stringify(categories));
    return id;
  }

  async updateCategory(uid: string, categoryId: string, data: Partial<Category>): Promise<void> {
    if (data.name?.trim().toLowerCase() === 'uncategorized') throw new Error('Uncategorized is reserved for entries without a category.');
    const categories = await this.getCategories(uid);
    const cat = categories.find(c => c.id === categoryId);
    if (cat) {
      Object.assign(cat, data);
      appStorage.setItem(this.getStorageKey(uid, 'categories'), JSON.stringify(categories));
    }
  }

  async deleteCategory(uid: string, categoryId: string): Promise<void> {
    const categories = await this.getCategories(uid);
    const filtered = categories.filter(c => c.id !== categoryId);
    appStorage.setItem(this.getStorageKey(uid, 'categories'), JSON.stringify(filtered));
  }
}
