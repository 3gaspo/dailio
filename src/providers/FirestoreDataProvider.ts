import { getFirestore, initializeFirestore, collection, doc, documentId, getDoc, getDocs, getDocsFromServer, setDoc, updateDoc, query, where, deleteDoc, writeBatch, deleteField, runTransaction } from 'firebase/firestore';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { DataProvider, Habit, PeriodDoc, Periodicity, Category, UserSettings, StarterHabit, HabitListSelection, HabitConversion, TodayChange } from '../types';
import { getCategoryDefaultColor } from '../utils/categoryUtils';
import { DEFAULT_THEME } from '@3gaspo/app-ui/themePreference';
import { buildStarterHabits } from '../utils/starterHabits';
import { mergePeriod, prepareConversion, prepareTodayChange } from '../utils/periodChanges';
import { assertHabitListRevision, DEFAULT_HABIT_LIST, prepareHabitListSelection, resetHabitListHistory } from '../utils/habitLists';
import { getDailyKey, getPeriodStart, getWeeklyKey } from '../utils/dateUtils';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

function cleanData<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj.map(cleanData) as unknown as T;
  }
  const result: any = {};
  for (const [key, value] of Object.entries(obj as any)) {
    if (value !== undefined) {
      result[key] = typeof value === 'object' && value !== null && !(value instanceof Date) && typeof (value as any).isEqual !== 'function'
        ? cleanData(value)
        : value;
    }
  }
  return result;
}

export class FirestoreDataProvider implements DataProvider {
  private db;

  constructor() {
    const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
    try {
      this.db = initializeFirestore(app, {
        ignoreUndefinedProperties: true
      });
    } catch {
      this.db = getFirestore(app);
    }
  }

  async getSettings(uid: string): Promise<UserSettings> {
    const d = doc(this.db, 'users', uid, 'settings', 'general');
    const snap = await getDoc(d);
    if (snap.exists()) {
      const settings = snap.data();
      return { dailyObjective: 0.8, weeklyObjective: 0.8, ...settings, theme: settings.theme ?? DEFAULT_THEME } as UserSettings;
    }
    return { dailyObjective: 0.8, weeklyObjective: 0.8, theme: DEFAULT_THEME };
  }

  async updateSettings(uid: string, settings: Partial<UserSettings>): Promise<void> {
    const d = doc(this.db, 'users', uid, 'settings', 'general');
    await setDoc(d, cleanData({ ...settings }), { merge: true });
  }

  async getHabits(uid: string): Promise<Habit[]> {
    const col = collection(this.db, 'users', uid, 'habits');
    const snap = await getDocs(col);
    return snap.docs.map(d => ({ id: d.id, ...d.data() } as Habit));
  }

  async addHabit(uid: string, habit: Omit<Habit, 'id'>): Promise<string> {
    const col = collection(this.db, 'users', uid, 'habits');
    const newDoc = doc(col);
    await setDoc(newDoc, cleanData({ ...habit }));
    return newDoc.id;
  }

  async completeStarterHabits(uid: string, selected: readonly StarterHabit[]): Promise<void> {
    const settings = doc(this.db, 'users', uid, 'settings', 'general');
    const habits = collection(this.db, 'users', uid, 'habits');
    const existing = selected.length ? await this.getHabits(uid) : [];
    const additions = buildStarterHabits(selected, existing);

    await runTransaction(this.db, async transaction => {
      const snapshot = await transaction.get(settings);
      if (snapshot.data()?.starterHabitsHandled) return;
      for (const habit of additions) transaction.set(doc(habits), cleanData(habit));
      transaction.set(settings, { starterHabitsHandled: true }, { merge: true });
    });
  }

  async convertHabit(uid: string, change: HabitConversion) {
    const period = (kind: Periodicity, key: string) =>
      doc(this.db, 'users', uid, kind === 'daily' ? 'periodDaily' : 'periodWeekly', key);
    const habit = change.kind === 'toRecurring'
      ? doc(collection(this.db, 'users', uid, 'habits'))
      : doc(this.db, 'users', uid, 'habits', change.original.id);
    const source = period(change.original.periodicity, change.sourceKey);
    const target = period(change.target, change.targetKey);
    const settings = doc(this.db, 'users', uid, 'settings', 'general');
    await runTransaction(this.db, async tx => {
      const [original, before] = await Promise.all([tx.get(habit), tx.get(source)]);
      const moved = change.target !== change.original.periodicity;
      const after = moved ? await tx.get(target) : before;
      const prefs = moved ? (await tx.get(settings)).data() ?? {} : {};
      const { destination, previous, defaults, created } = prepareConversion(change, original.data() as Habit | undefined,
        (before.data() as PeriodDoc) ?? null, (after.data() as PeriodDoc) ?? null, prefs, habit.id);
      if (created) tx.set(habit, cleanData(created));
      else if (change.kind !== 'moveOneOff') tx.update(habit, { deletedFromPeriodKey: change.sourceKey });
      tx.set(target, cleanData(destination));
      if (previous && defaults) {
        tx.set(source, cleanData(previous));
        tx.set(settings, cleanData(defaults), { merge: true });
      }
    });
  }

  async updateHabit(uid: string, habitId: string, data: Partial<Habit>): Promise<void> {
    const d = doc(this.db, 'users', uid, 'habits', habitId);
    const updatePayload: any = { ...data };
    if (data.categoryId === '' || data.categoryId === undefined || data.categoryId === null) {
      updatePayload.categoryId = deleteField();
    }
    await updateDoc(d, cleanData(updatePayload));
  }

  async deleteHabit(uid: string, habitId: string): Promise<void> {
    const d = doc(this.db, 'users', uid, 'habits', habitId);
    await deleteDoc(d);
  }

  async applyTodayChange(uid: string, change: TodayChange) {
    const collectionName = change.periodicity === 'daily' ? 'periodDaily' : 'periodWeekly';
    const periodRef = doc(this.db, 'users', uid, collectionName, change.periodKey);
    const settingsRef = doc(this.db, 'users', uid, 'settings', 'general');
    const habitRef = change.kind === 'habit' || change.kind === 'editHabit' || change.kind === 'addHabit'
      ? doc(this.db, 'users', uid, 'habits', change.item.id) : null;
    return runTransaction(this.db, async tx => {
      const [current, settings, habit] = await Promise.all([
        tx.get(periodRef), tx.get(settingsRef), habitRef && tx.get(habitRef),
      ]);
      const { period, defaults, habitUpdate } = prepareTodayChange(change, (current.data() as PeriodDoc) ?? null,
        settings.data() ?? {}, habit?.data() as Habit | undefined);
      if (habitRef && change.kind === 'addHabit') {
        const { id, ...definition } = change.item;
        tx.set(habitRef, cleanData(definition));
      } else if (habitRef && habitUpdate) tx.update(habitRef, {
        ...habitUpdate, ...(habitUpdate.categoryId === '' ? { categoryId: deleteField() } : {}),
      });
      tx.set(periodRef, cleanData(period));
      tx.set(settingsRef, cleanData(defaults), { merge: true });
      return period;
    });
  }

  async updateHabitOrder(uid: string, habitId: string, order: number): Promise<void> {
    const d = doc(this.db, 'users', uid, 'habits', habitId);
    await updateDoc(d, { order });
  }

  async getPeriodDoc(uid: string, periodicity: Periodicity, periodKey: string): Promise<PeriodDoc | null> {
    const colName = periodicity === 'daily' ? 'periodDaily' : 'periodWeekly';
    const d = doc(this.db, 'users', uid, colName, periodKey);
    const snap = await getDoc(d);
    return snap.exists() ? snap.data() as PeriodDoc : null;
  }

  async updatePeriodDoc(uid: string, periodicity: Periodicity, periodKey: string, data: Partial<PeriodDoc>, expectedRevision?: number, base?: PeriodDoc | null): Promise<void> {
    const colName = periodicity === 'daily' ? 'periodDaily' : 'periodWeekly';
    const d = doc(this.db, 'users', uid, colName, periodKey);
    await runTransaction(this.db, async transaction => {
      const snapshot = await transaction.get(d);
      const current = snapshot.exists() ? snapshot.data() as PeriodDoc : null;
      assertHabitListRevision(current, expectedRevision);
      const update = cleanData({ ...mergePeriod(current, base, data), updatedAt: new Date() });
      if (snapshot.exists()) transaction.update(d, update);
      else transaction.set(d, { done: {}, skippedHabitIds: [], oneOffHabits: [], ...update });
    });
  }

  async selectHabitList(uid: string, day: string, selection: HabitListSelection, expectedRevisions: Record<Periodicity, number>) {
    const settings = doc(this.db, 'users', uid, 'settings', 'general');
    const habits = collection(this.db, 'users', uid, 'habits');
    const sourceId = 'name' in selection ? selection.copyFromId : undefined;
    const daily = doc(this.db, 'users', uid, 'periodDaily', day);
    const weekly = doc(this.db, 'users', uid, 'periodWeekly', getWeeklyKey(getPeriodStart(day, 'daily')));
    return runTransaction(this.db, async transaction => {
      const [settingsSnap, daySnap, weekSnap] = await Promise.all([
        transaction.get(settings), transaction.get(daily), transaction.get(weekly),
      ]);
      const dayDoc = daySnap.exists() ? daySnap.data() as PeriodDoc : null;
      const weekDoc = weekSnap.exists() ? weekSnap.data() as PeriodDoc : null;
      assertHabitListRevision(dayDoc, expectedRevisions.daily);
      assertHabitListRevision(weekDoc, expectedRevisions.weekly);
      // Older Default habits have no habitListId. Read a fresh snapshot on each retry.
      let source: Habit[] | undefined;
      if (sourceId) {
        const refs = sourceId === DEFAULT_HABIT_LIST.id ? habits : query(habits, where('habitListId', '==', sourceId));
        const snapshot = await getDocsFromServer(refs);
        source = snapshot.docs.map(item => ({ ...item.data(), id: item.id } as Habit));
      }
      if (day !== getDailyKey()) throw new Error('The day has changed. Try again.');
      const { changed, ...result } = prepareHabitListSelection(day, selection, dayDoc, weekDoc, settingsSnap.data(), source);
      if (changed) {
        for (const { id, ...habit } of result.addedHabits ?? []) {
          transaction.set(doc(habits, id), cleanData(habit));
        }
        transaction.set(settings, { ...result.defaults, habitLists: result.config }, { merge: true });
        if (!result.settingsOnly) {
          transaction.set(daily, cleanData(result.dayDoc));
          transaction.set(weekly, cleanData(result.weekDoc));
        }
      }
      return result;
    });
  }

  async getPeriodDocs(uid: string, periodicity: Periodicity, startKey: string, endKey: string): Promise<Record<string, PeriodDoc>> {
    const colName = periodicity === 'daily' ? 'periodDaily' : 'periodWeekly';
    const periods = query(collection(this.db, 'users', uid, colName), where(documentId(), '>=', startKey), where(documentId(), '<=', endKey));
    const snapshot = await getDocs(periods);
    return Object.fromEntries(snapshot.docs.map(item => [item.id, item.data() as PeriodDoc]));
  }

  async resetData(uid: string, option: 'history' | 'all'): Promise<void> {
    const batch = writeBatch(this.db);
    
    if (option === 'all') {
      const habits = await getDocs(collection(this.db, 'users', uid, 'habits'));
      habits.forEach(d => batch.delete(d.ref));
      
      const categories = await getDocs(collection(this.db, 'users', uid, 'categories'));
      categories.forEach(d => batch.delete(d.ref));
      batch.set(doc(this.db, 'users', uid, 'settings', 'general'), {
        categoriesInitialized: false,
        starterHabitsHandled: false,
        habitLists: deleteField(),
      }, { merge: true });
    } else {
      // history only: update habits createdAt to "now"
      // so they don't show up as red in the past.
      const habits = await getDocs(collection(this.db, 'users', uid, 'habits'));
      const now = new Date();
      habits.forEach(d => {
        batch.update(d.ref, { createdAt: now });
      });
      const settings = await this.getSettings(uid);
      if (settings.habitLists) {
        batch.set(doc(this.db, 'users', uid, 'settings', 'general'), {
          habitLists: resetHabitListHistory(settings.habitLists, getDailyKey(now)),
        }, { merge: true });
      }
    }
    
    const dailies = await getDocs(collection(this.db, 'users', uid, 'periodDaily'));
    dailies.forEach(d => batch.delete(d.ref));
    
    const weeklies = await getDocs(collection(this.db, 'users', uid, 'periodWeekly'));
    weeklies.forEach(d => batch.delete(d.ref));
    
    await batch.commit();
  }

  async getCategories(uid: string): Promise<Category[]> {
    const col = collection(this.db, 'users', uid, 'categories');
    const snap = await getDocs(col);
    const settingsRef = doc(this.db, 'users', uid, 'settings', 'general');
    const settings = await getDoc(settingsRef);
    // The account marker survives deletion of the final category and syncs across devices.
    const initialize = !settings.exists() || settings.data().categoriesInitialized === false;
    if (snap.empty && initialize) {
      const habits = await getDocs(collection(this.db, 'users', uid, 'habits'));
      const firstConnection = settings.exists() || habits.empty;
      const defaults = [
        { name: 'Chores', color: '#EAB308' },
        { name: 'Sport', color: '#F97316' },
        { name: 'Culture', color: '#22C55E' },
        { name: 'Work', color: '#3B82F6' },
        { name: 'Social', color: '#EC4899' },
        { name: 'Projects', color: '#A855F7' },
        { name: 'Hygiene', color: '#14B8A6' }
      ];
      const batch = writeBatch(this.db);
      const created: Category[] = [];
      for (const item of firstConnection ? defaults : []) {
        const newDoc = doc(col, `cat_${item.name.toLowerCase()}`);
        const cat = { id: newDoc.id, name: item.name, color: item.color };
        batch.set(newDoc, cleanData({ name: item.name, color: item.color }));
        created.push(cat);
      }
      batch.set(settingsRef, { categoriesInitialized: true }, { merge: true });
      await batch.commit();
      return created;
    }
    const categories = snap.docs.map(d => {
      const data = d.data();
      return {
        id: d.id,
        name: data.name,
        color: data.color || getCategoryDefaultColor(data.name)
      } as Category;
    });

    if (settings.data()?.categoriesInitialized !== true) {
      await setDoc(settingsRef, { categoriesInitialized: true }, { merge: true });
    }

    return categories.filter(category => category.name.trim().toLowerCase() !== 'uncategorized');
  }

  async addCategory(uid: string, name: string, color?: string): Promise<string> {
    if (name.trim().toLowerCase() === 'uncategorized') throw new Error('Uncategorized is reserved for entries without a category.');
    const col = collection(this.db, 'users', uid, 'categories');
    const newDoc = doc(col);
    const catColor = color || getCategoryDefaultColor(name);
    await setDoc(newDoc, cleanData({ name, color: catColor }));
    return newDoc.id;
  }

  async updateCategory(uid: string, categoryId: string, data: Partial<Category>): Promise<void> {
    if (data.name?.trim().toLowerCase() === 'uncategorized') throw new Error('Uncategorized is reserved for entries without a category.');
    const d = doc(this.db, 'users', uid, 'categories', categoryId);
    await updateDoc(d, cleanData(data));
  }

  async deleteCategory(uid: string, categoryId: string): Promise<void> {
    const d = doc(this.db, 'users', uid, 'categories', categoryId);
    await deleteDoc(d);
  }
}
