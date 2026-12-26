import { isGuestSession } from '@3gaspo/app-ui/guestSession';
import { DataLoadError, StateFeedback } from '../components/StateFeedback';
import { DEFAULT_THEME } from '@3gaspo/app-ui/themePreference';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AuthProvider, Category, DataProvider, HabitListSelection, Periodicity, StarterHabit, User, UserSettings } from '../types';
import { LocalAuthProvider } from './LocalAuthProvider';
import { LocalDataProvider } from './LocalDataProvider';
import { FirebaseAuthProvider } from './FirebaseAuthProvider';
import { FirestoreDataProvider } from './FirestoreDataProvider';

interface AppContextType {
  auth: AuthProvider;
  data: DataProvider;
  user: User | null;
  categories: Category[];
  settings: UserSettings;
  updateSettings: (settings: Partial<UserSettings>) => Promise<void>;
  completeStarterHabits: (selected: readonly StarterHabit[]) => Promise<void>;
  selectHabitList: (day: string, selection: HabitListSelection, expectedRevisions: Record<Periodicity, number>) => ReturnType<DataProvider['selectHabitList']>;
  refreshCategories: () => Promise<void>;
  isDevMode: boolean;
  loading: boolean;
  settingsError: string | null;
  loadError: boolean;
  reportLoadError: (error: unknown) => void;
}

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<{
    auth: AuthProvider;
    data: DataProvider;
    user: User | null;
    categories: Category[];
    settings: UserSettings;
    isDevMode: boolean;
    loading: boolean;
  } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const reportLoadError = useCallback((error: unknown) => {
    console.error('Could not load Dailio data:', error);
    setLoadError(true);
  }, []);
  const settingsWrites = useRef<Promise<void>>(Promise.resolve());
  const settingsVersion = useRef(0);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const refreshCategories = async () => {
    if (!state?.user) return;
    const { user, data } = state;
    try {
      const cats = await data.getCategories(user.uid);
      setState(prev => prev?.user?.uid === user.uid ? { ...prev, categories: cats } : prev);
    } catch (error) { reportLoadError(error); }
  };

  const updateSettings = async (newSettings: Partial<UserSettings>) => {
    if (!state?.user) return;
    const { user, data, settings: previous } = state;
    const version = ++settingsVersion.current;
    setSettingsError(null);
    setState(prev => prev?.user?.uid === user.uid ? { ...prev, settings: { ...prev.settings, ...newSettings } } : prev);
    const write = settingsWrites.current.catch(() => {}).then(() => data.updateSettings(user.uid, newSettings));
    settingsWrites.current = write;
    try {
      await write;
    } catch (error) {
      console.error('Failed to save settings:', error);
      if (version === settingsVersion.current) {
        const reverted = Object.fromEntries(Object.keys(newSettings).map(key => [key, previous[key as keyof UserSettings]]));
        setState(prev => prev?.user?.uid === user.uid ? { ...prev, settings: { ...prev.settings, ...reverted } } : prev);
        setSettingsError('Save failed');
      }
    }
  };

  const selectHabitList: AppContextType['selectHabitList'] = async (day, selection, expectedRevisions) => {
    if (!state?.user) throw new Error('Sign in to change lists.');
    const { user, data } = state;
    const result = await data.selectHabitList(user.uid, day, selection, expectedRevisions);
    setState(prev => prev?.user?.uid === user.uid
      ? { ...prev, settings: { ...prev.settings, ...result.defaults, habitLists: result.config } }
      : prev);
    return result;
  };

  const completeStarterHabits = async (selected: readonly StarterHabit[]) => {
    if (!state?.user) return;
    const { user, data } = state;
    await data.completeStarterHabits(user.uid, selected);
    setState(prev => prev?.user?.uid === user.uid
      ? { ...prev, settings: { ...prev.settings, starterHabitsHandled: true } }
      : prev);
  };

  useEffect(() => {
    let active = true;
    let version = 0;
    let unsubscribe = () => {};
    try {
      const hasFirebase = !isGuestSession && !!import.meta.env.VITE_FIREBASE_API_KEY;
      const auth = hasFirebase ? new FirebaseAuthProvider() : new LocalAuthProvider();
      const data = hasFirebase ? new FirestoreDataProvider() : new LocalDataProvider();

      unsubscribe = auth.onAuthStateChanged(async (user) => {
        const current = ++version;
        if (!active) return;
        setLoadError(false);
        const session = {
          auth,
          data,
          user,
          categories: [],
          settings: { dailyObjective: 0.8, weeklyObjective: 0.8, theme: DEFAULT_THEME },
          isDevMode: !hasFirebase && !isGuestSession,
        };
        setState({ ...session, loading: !!user });
        if (!user) return;

        try {
          const [categories, settings] = await Promise.all([
            data.getCategories(user.uid),
            data.getSettings(user.uid),
          ]);
          if (!active || current !== version) return;
          setState({ ...session, categories, settings, loading: false });
        } catch (error) {
          if (active && current === version) reportLoadError(error);
        }
      }, error => {
        version++;
        if (active) reportLoadError(error);
      });
    } catch (error) { reportLoadError(error); }

    return () => { active = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    const theme = state?.settings.theme ?? DEFAULT_THEME;
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
  }, [state?.settings.theme]);

  if (!state) return <div className="app-page">{loadError ? <DataLoadError /> : <StateFeedback kind="loading" />}</div>;

  return (
    <AppContext.Provider value={{ ...state, refreshCategories, updateSettings, completeStarterHabits, selectHabitList, settingsError, loadError, reportLoadError }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
};
