import { ConfirmDelete } from '@3gaspo/app-ui/ConfirmDelete';
import { ACTIONS } from '@3gaspo/app-ui/labels';
import { useHomeTutorialComplete } from '@3gaspo/app-ui/Tutorial';
import { useLocalDay } from '@3gaspo/app-ui/useLocalDay';
import { ValidatedForm } from '../components/ValidatedForm';
import { StateFeedback, DataLoadError } from '../components/StateFeedback';
import React, { useEffect, useState, useMemo, useRef, useId } from 'react';
import { useApp } from '../providers/AppProvider';
import { getDailyKey, getWeeklyKey } from '../utils/dateUtils';
import {
  computePeriodStats, type ComputedHabit, countForCompletion, getUncompletedHabitsFromPreviousPeriod,
  type PeriodStats, toggleGroupChecks, toggleHabitStep,
} from '../utils/habitLogic';
import { Habit, OneOffHabit, HabitListConfig, HabitListSelection, PeriodDoc, Periodicity, TaskGroup, UserSettings } from '../types';
import { DEFAULT_HABIT_LIST, getActiveHabitList, getHabitLists } from '../utils/habitLists';
import { ArrowUpDown, X, Layers, FolderPlus } from 'lucide-react';
import { DialogActions } from '../components/Dialog';
import { FloatingAddButton } from '../components/FloatingAddButton';
import { Modal } from '../components/Modal';
import { CategoryDropdown } from '../components/CategoryDropdown';
import { GroupDropdown } from '../components/GroupDropdown';
import { motion, Reorder } from 'motion/react';
import { TaskGroupRow } from '../components/TaskGroupRow';
import { HabitRow } from '../components/HabitRow';
import { EditHabitModal } from '../components/EditHabitModal';
import { StarterHabitsDialog } from '../components/StarterHabitsDialog';
import { HabitListPicker } from '../components/HabitListPicker';
import { cn } from '../utils/cn';

interface TopLevelItem {
  id: string;
  type: 'group' | 'habit';
  group?: TaskGroup;
  groupHabits?: PeriodStats['habits'];
  habit?: ComputedHabit & { completed: boolean };
}

function buildTopLevelItems(
  habits: (ComputedHabit & { completed: boolean })[],
  taskGroups: TaskGroup[],
  habitOrder?: string[],
  isReorderMode: boolean = false
): TopLevelItem[] {
  const habitMap = new Map(habits.map(h => [h.id, h]));
  const activeGroups = taskGroups.filter(g => g.habitIds.some(id => habitMap.has(id)));
  const groupedHabitIds = new Set<string>();
  activeGroups.forEach(g => g.habitIds.forEach(id => groupedHabitIds.add(id)));

  const groupItems: TopLevelItem[] = activeGroups.map(group => {
    const groupHabits = group.habitIds
      .map(id => habitMap.get(id))
      .filter((h): h is ComputedHabit & { completed: boolean } => !!h);
    return {
      id: group.id,
      type: 'group',
      group,
      groupHabits
    };
  });

  const independentHabits = habits.filter(h => !groupedHabitIds.has(h.id));
  const habitItems: TopLevelItem[] = independentHabits.map(habit => ({
    id: habit.id,
    type: 'habit',
    habit
  }));

  const allItemsMap = new Map<string, TopLevelItem>();
  groupItems.forEach(item => allItemsMap.set(item.id, item));
  habitItems.forEach(item => allItemsMap.set(item.id, item));

  const orderedItems: TopLevelItem[] = [];
  const remainingMap = new Map(allItemsMap);

  if (habitOrder && habitOrder.length > 0) {
    habitOrder.forEach(id => {
      if (remainingMap.has(id)) {
        orderedItems.push(remainingMap.get(id)!);
        remainingMap.delete(id);
      }
    });
  }

  remainingMap.forEach(item => orderedItems.push(item));

  const isItemCompleted = (item: TopLevelItem): boolean => {
    if (item.type === 'habit') return !!item.habit?.completed;
    if (item.type === 'group' && item.groupHabits) {
      return item.groupHabits.length > 0 && item.groupHabits.every(h => h.completed);
    }
    return false;
  };

  if (isReorderMode) {
    return orderedItems;
  }

  const uncheckedItems = orderedItems.filter(item => !isItemCompleted(item));
  const checkedItems = orderedItems.filter(item => isItemCompleted(item));

  return [...uncheckedItems, ...checkedItems];
}

export const TodayPage: React.FC = () => {
  const habitFormId = useId();
  const groupFormId = useId();
  const { user, data, categories, settings, completeStarterHabits, selectHabitList } = useApp();
  const homeTutorialComplete = useHomeTutorialComplete();
  const today = useLocalDay();
  const [loadedPeriod, setLoadedPeriod] = useState('');
  const [habits, setHabits] = useState<Habit[]>([]);
  const [dailyDoc, setDailyDoc] = useState<PeriodDoc | null>(null);
  const [weeklyDoc, setWeeklyDoc] = useState<PeriodDoc | null>(null);
  const [listConfig, setListConfig] = useState<HabitListConfig | undefined>();
  // A new period displays the user's defaults before it exists in storage.
  const placeholders = useRef<Partial<Record<Periodicity, PeriodDoc>>>({});
  const listWrite = useRef(false);
  const periodWrites = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [historyLoadError, setHistoryLoadError] = useState(false);
  const loadVersion = useRef(0);
  
  // Reordering mode
  const [isReorderMode, setIsReorderMode] = useState(false);
  const [localDailyHabits, setLocalDailyHabits] = useState<any[]>([]);
  const [localWeeklyHabits, setLocalWeeklyHabits] = useState<any[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  
  // Grouping mode state
  const [isGroupingModeDaily, setIsGroupingModeDaily] = useState(false);
  const [isGroupingModeWeekly, setIsGroupingModeWeekly] = useState(false);
  const [selectedDailyTaskIds, setSelectedDailyTaskIds] = useState<Set<string>>(new Set());
  const [selectedWeeklyTaskIds, setSelectedWeeklyTaskIds] = useState<Set<string>>(new Set());

  // Modal for Group Name
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [groupNameInput, setGroupNameInput] = useState('');
  const [targetGroupPeriodicity, setTargetGroupPeriodicity] = useState<'daily' | 'weekly'>('daily');

  // Modal for Add Habit / Delete / Edit
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<{
    original?: Habit;
    task?: OneOffHabit;
    period: string;
    revisions: Record<Periodicity, number>;
    id: string;
    name: string;
    periodicity: 'daily' | 'weekly';
    categoryId?: string;
    isOneOff: boolean;
    isAntiTask?: boolean;
    multiplicity?: number;
    groupId?: string;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string, name: string, periodicity: 'daily' | 'weekly', isOneOff: boolean } | null>(null);
  const [newName, setNewName] = useState('');
  const [newPeriodicity, setNewPeriodicity] = useState<'daily' | 'weekly'>('daily');
  const [isOneOff, setIsOneOff] = useState(false);
  const [isAntiTask, setIsAntiTask] = useState(false);
  const [newCategoryId, setNewCategoryId] = useState<string>('');
  const [newMultiplicity, setNewMultiplicity] = useState(1);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [newGroupName, setNewGroupName] = useState<string>('');

  const dailyKey = getDailyKey(today);
  const weeklyKey = getWeeklyKey(today);
  const period = `${user?.uid}:${dailyKey}:${weeklyKey}`;
  const activeListId = dailyDoc?.habitListId ?? getActiveHabitList(dailyKey, listConfig);
  const inActiveList = (entry: { habitListId?: string }) => (entry.habitListId ?? DEFAULT_HABIT_LIST.id) === activeListId;
  const dailyTaskGroups = (dailyDoc?.taskGroups ?? []).filter(inActiveList);
  const weeklyTaskGroups = (weeklyDoc?.taskGroups ?? []).filter(inActiveList);
  const assertCurrentPeriod = () => {
    if (listWrite.current) throw new Error('Wait for the list to finish switching.');
    if (loadedPeriod !== period || dailyKey !== getDailyKey() || weeklyKey !== getWeeklyKey()) {
      window.dispatchEvent(new Event('focus'));
      throw new Error('The day has changed. Try again when loading finishes.');
    }
  };

  const [uncompletedPrevDailyHabitIds, setUncompletedPrevDailyHabitIds] = useState<Set<string>>(new Set());
  const [uncompletedPrevWeeklyHabitIds, setUncompletedPrevWeeklyHabitIds] = useState<Set<string>>(new Set());

  const fetchData = async () => {
    const version = ++loadVersion.current;
    if (!user) {
      setLoading(false);
      return;
    }
    setLoadError(false);
    setHistoryLoadError(false);
    if (loadedPeriod !== period) {
      setUncompletedPrevDailyHabitIds(new Set());
      setUncompletedPrevWeeklyHabitIds(new Set());
    }
    try {
      const [h, d, w, readSettings] = await Promise.all([
        data.getHabits(user.uid),
        data.getPeriodDoc(user.uid, 'daily', dailyKey),
        data.getPeriodDoc(user.uid, 'weekly', weeklyKey),
        data.getSettings(user.uid)
      ]);
      const settings = d?.habitListId && d.habitListId !== getActiveHabitList(dailyKey, readSettings.habitLists)
        ? await data.getSettings(user.uid)
        : readSettings;
      if (version !== loadVersion.current) return;
      if (dailyKey !== getDailyKey() || weeklyKey !== getWeeklyKey()) {
        window.dispatchEvent(new Event('focus'));
        return;
      }
      setHabits(h);
      setListConfig(settings.habitLists);

      const loadedDailyGroups = d?.taskGroups ?? settings?.defaultDailyTaskGroups ?? [];
      const loadedDailyOrder = d?.habitOrder ?? settings?.defaultDailyHabitOrder ?? [];

      const loadedWeeklyGroups = w?.taskGroups ?? settings?.defaultWeeklyTaskGroups ?? [];
      const loadedWeeklyOrder = w?.habitOrder ?? settings?.defaultWeeklyHabitOrder ?? [];

      const finalDailyDoc: PeriodDoc = d ? {
        ...d,
        taskGroups: loadedDailyGroups,
        habitOrder: loadedDailyOrder
      } : {
        done: {},
        skippedHabitIds: [],
        oneOffHabits: [],
        taskGroups: loadedDailyGroups,
        habitOrder: loadedDailyOrder,
        updatedAt: new Date()
      };

      const finalWeeklyDoc: PeriodDoc = w ? {
        ...w,
        taskGroups: loadedWeeklyGroups,
        habitOrder: loadedWeeklyOrder
      } : {
        done: {},
        skippedHabitIds: [],
        oneOffHabits: [],
        taskGroups: loadedWeeklyGroups,
        habitOrder: loadedWeeklyOrder,
        updatedAt: new Date()
      };

      placeholders.current = { daily: d ? undefined : finalDailyDoc, weekly: w ? undefined : finalWeeklyDoc };
      setDailyDoc(finalDailyDoc);
      setWeeklyDoc(finalWeeklyDoc);
      setLocalDailyHabits([]);
      setLocalWeeklyHabits([]);

      setLoadedPeriod(period);
      setLoading(false);
      // Historical emphasis is secondary; today's tasks are already usable.
      try {
        const [uncompletedDaily, uncompletedWeekly] = await Promise.all([
          getUncompletedHabitsFromPreviousPeriod(data, user.uid, 'daily', h, today, settings.habitLists),
          getUncompletedHabitsFromPreviousPeriod(data, user.uid, 'weekly', h, today, settings.habitLists)
        ]);
        if (version !== loadVersion.current) return;
        setUncompletedPrevDailyHabitIds(uncompletedDaily);
        setUncompletedPrevWeeklyHabitIds(uncompletedWeekly);
      } catch (error) {
        console.error('Failed to load previous periods:', error);
        if (version === loadVersion.current) setHistoryLoadError(true);
      }
    } catch (error) {
      if (version !== loadVersion.current) return;
      console.error('Failed to load habits:', error);
      setLoadError(true);
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    return () => { loadVersion.current++; };
  }, [user, data, dailyKey, weeklyKey]);

  const writePeriod = async (periodicity: Periodicity, key: string, update: Partial<PeriodDoc>) => {
    if (!user) return;
    assertCurrentPeriod();
    periodWrites.current++;
    try {
      const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
      const base = doc === placeholders.current[periodicity] ? null : doc;
      await data.updatePeriodDoc(user.uid, periodicity, key, update, doc?.habitListRevision ?? 0, base);
    } finally {
      periodWrites.current--;
    }
  };

  const changeHabitList = async (selection: HabitListSelection) => {
    assertCurrentPeriod();
    if (periodWrites.current) throw new Error('Wait for the habit to finish saving, then try again.');
    listWrite.current = true;
    const version = loadVersion.current;
    try {
      const { config, dayDoc, weekDoc, addedHabits, settingsOnly } = await selectHabitList(dailyKey, selection, {
        daily: dailyDoc?.habitListRevision ?? 0,
        weekly: weeklyDoc?.habitListRevision ?? 0,
      });
      if (dailyKey !== getDailyKey() || version !== loadVersion.current) return;
      setListConfig(config);
      if (settingsOnly) return;
      loadVersion.current++;
      if (addedHabits?.length) setHabits(previous => [...previous, ...addedHabits]);
      setDailyDoc(previous => ({ ...previous, ...dayDoc }));
      setWeeklyDoc(previous => ({ ...previous, ...weekDoc }));
      setSelectedCategoryId('all');
      setIsReorderMode(false);
      setIsGroupingModeDaily(false);
      setIsGroupingModeWeekly(false);
      setSelectedDailyTaskIds(new Set());
      setSelectedWeeklyTaskIds(new Set());
    } finally {
      listWrite.current = false;
    }
  };

  const dailyStats = useMemo(() => 
    computePeriodStats(dailyKey, 'daily', habits, dailyDoc, undefined, { activeListId }),
    [dailyKey, habits, dailyDoc, activeListId]
  );
  
  const weeklyStats = useMemo(() => 
    computePeriodStats(weeklyKey, 'weekly', habits, weeklyDoc, undefined, { activeListId }),
    [weeklyKey, habits, weeklyDoc, activeListId]
  );

  const hasSavedChecks = (doc: PeriodDoc | null, stats: typeof dailyStats) =>
    Object.values<number>(doc?.subDone ?? {}).some(count => count > 0)
    || Object.entries(doc?.done ?? {}).some(([id, done]) =>
      done || stats.habits.some(habit => habit.id === id && habit.isAntiTask));

  const dailyHabitsWithCatchUp = useMemo(() => {
    return dailyStats.habits.map(h => ({
      ...h,
      needsCatchUp: uncompletedPrevDailyHabitIds.has(h.id)
    }));
  }, [dailyStats.habits, uncompletedPrevDailyHabitIds]);

  const weeklyHabitsWithCatchUp = useMemo(() => {
    return weeklyStats.habits.map(h => ({
      ...h,
      needsCatchUp: uncompletedPrevWeeklyHabitIds.has(h.id)
    }));
  }, [weeklyStats.habits, uncompletedPrevWeeklyHabitIds]);

  useEffect(() => {
    setLocalDailyHabits(dailyHabitsWithCatchUp);
  }, [dailyHabitsWithCatchUp]);
  
  useEffect(() => {
    setLocalWeeklyHabits(weeklyHabitsWithCatchUp);
  }, [weeklyHabitsWithCatchUp]);

  const displayDailyHabits = useMemo(() => {
    if (selectedCategoryId === 'all') return localDailyHabits;
    return localDailyHabits.filter(h => h.categoryId === selectedCategoryId);
  }, [localDailyHabits, selectedCategoryId]);

  const displayWeeklyHabits = useMemo(() => {
    if (selectedCategoryId === 'all') return localWeeklyHabits;
    return localWeeklyHabits.filter(h => h.categoryId === selectedCategoryId);
  }, [localWeeklyHabits, selectedCategoryId]);

  // Compute top-level items (groups + independent habits)
  const topLevelDailyItems = useMemo(() => {
    return buildTopLevelItems(displayDailyHabits, dailyTaskGroups, dailyDoc?.habitOrder, isReorderMode);
  }, [displayDailyHabits, dailyTaskGroups, dailyDoc?.habitOrder, isReorderMode]);

  const topLevelWeeklyItems = useMemo(() => {
    return buildTopLevelItems(displayWeeklyHabits, weeklyTaskGroups, weeklyDoc?.habitOrder, isReorderMode);
  }, [displayWeeklyHabits, weeklyTaskGroups, weeklyDoc?.habitOrder, isReorderMode]);

  useEffect(() => {
    if (isAddModalOpen && selectedCategoryId !== 'all') {
      setNewCategoryId(selectedCategoryId);
    }
  }, [isAddModalOpen, selectedCategoryId]);

  // Helper to persist task groups, order, and user settings
  const updateTaskGroupsAndOrderAndSettings = async (
    periodicity: 'daily' | 'weekly',
    groups: TaskGroup[],
    habitOrder?: string[]
  ) => {
    if (!user) return;
    assertCurrentPeriod();
    const key = periodicity === 'daily' ? dailyKey : weeklyKey;
    const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
    const stats = periodicity === 'daily' ? dailyStats : weeklyStats;

    let finalOrder = habitOrder;
    if (!finalOrder) {
      finalOrder = doc?.habitOrder || stats.habits.map(h => h.id);
    }

    const updatePayload: Partial<PeriodDoc> = {
      taskGroups: [...(doc?.taskGroups ?? []).filter(group => !inActiveList(group)), ...groups],
      habitOrder: finalOrder
    };

    await writePeriod(periodicity, key, updatePayload);
    const setPeriodDoc = periodicity === 'daily' ? setDailyDoc : setWeeklyDoc;
    setPeriodDoc(previous => previous ? { ...previous, ...updatePayload } : null);

    const settingsPayload: Partial<UserSettings> = periodicity === 'daily'
      ? { defaultDailyTaskGroups: updatePayload.taskGroups, defaultDailyHabitOrder: finalOrder }
      : { defaultWeeklyTaskGroups: updatePayload.taskGroups, defaultWeeklyHabitOrder: finalOrder };

    await data.updateSettings(user.uid, settingsPayload);
  };

  // --- Task Selection for Grouping ---
  const handleToggleTaskSelection = (id: string, periodicity: 'daily' | 'weekly') => {
    if (periodicity === 'daily') {
      setSelectedDailyTaskIds(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    } else {
      setSelectedWeeklyTaskIds(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    }
  };

  const handleOpenGroupModal = (periodicity: 'daily' | 'weekly') => {
    const selectedIds = periodicity === 'daily' ? selectedDailyTaskIds : selectedWeeklyTaskIds;
    if (selectedIds.size === 0) return;
    setTargetGroupPeriodicity(periodicity);
    setGroupNameInput('');
    setIsGroupModalOpen(true);
  };

  const handleConfirmCreateGroup = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!user) return;
    assertCurrentPeriod();
    const periodicity = targetGroupPeriodicity;
    const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
    const stats = periodicity === 'daily' ? dailyStats : weeklyStats;
    const selectedSet = periodicity === 'daily' ? selectedDailyTaskIds : selectedWeeklyTaskIds;
    const selectedIds: string[] = Array.from(selectedSet);
    const currentGroups = periodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;

    if (selectedIds.length === 0) return;

    const newGroup: TaskGroup = {
      id: 'group_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      habitListId: activeListId,
      name: groupNameInput.trim() || 'New Group',
      habitIds: selectedIds,
      periodicity
    };

    const updatedGroups = [newGroup, ...currentGroups];
    if (periodicity === 'daily') {
      setSelectedDailyTaskIds(new Set());
      setIsGroupingModeDaily(false);
    } else {
      setSelectedWeeklyTaskIds(new Set());
      setIsGroupingModeWeekly(false);
    }

    let currentOrder = doc?.habitOrder ? [...doc.habitOrder] : stats.habits.map(h => h.id);
    const filteredOrder = currentOrder.filter(id => !selectedIds.includes(id));
    const newHabitOrder = [newGroup.id, ...filteredOrder];

    await updateTaskGroupsAndOrderAndSettings(periodicity, updatedGroups, newHabitOrder);

    setIsGroupModalOpen(false);
    setGroupNameInput('');
  };

  // --- Task Group Operations ---
  const handleToggleGroup = async (groupHabits: PeriodStats['habits'], periodicity: Periodicity) => {
    if (!user || !groupHabits.length) return;
    assertCurrentPeriod();
    const key = periodicity === 'daily' ? dailyKey : weeklyKey;
    const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
    const checks = toggleGroupChecks(groupHabits, doc);
    await writePeriod(periodicity, key, checks);

    // Retry must see the last confirmed state, and a late save belongs to its original period.
    const currentKey = periodicity === 'daily' ? getDailyKey() : getWeeklyKey();
    if (key !== currentKey) return;
    const setPeriodDoc = periodicity === 'daily' ? setDailyDoc : setWeeklyDoc;
    setPeriodDoc(prev => prev ? { ...prev, ...checks } : null);
  };

  const handleUngroup = async (groupId: string, periodicity: 'daily' | 'weekly') => {
    if (!user) return;
    assertCurrentPeriod();
    const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
    const stats = periodicity === 'daily' ? dailyStats : weeklyStats;
    const currentGroups = periodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;

    const groupToUngroup = currentGroups.find(g => g.id === groupId);
    const updatedGroups = currentGroups.filter(g => g.id !== groupId);

    let currentOrder = doc?.habitOrder ? [...doc.habitOrder] : stats.habits.map(h => h.id);
    const posIndex = currentOrder.indexOf(groupId);
    if (posIndex !== -1 && groupToUngroup) {
      currentOrder.splice(posIndex, 1, ...groupToUngroup.habitIds);
    } else {
      currentOrder = currentOrder.filter(id => id !== groupId);
      if (groupToUngroup) currentOrder.push(...groupToUngroup.habitIds);
    }

    await updateTaskGroupsAndOrderAndSettings(periodicity, updatedGroups, currentOrder);
  };

  const handleRenameGroup = async (groupId: string, newName: string, periodicity: 'daily' | 'weekly') => {
    if (!user) return;
    assertCurrentPeriod();
    const currentGroups = periodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
    const updatedGroups = currentGroups.map(g => g.id === groupId ? { ...g, name: newName } : g);

    await updateTaskGroupsAndOrderAndSettings(periodicity, updatedGroups);
  };

  const handleReorderHabitsInGroup = async (groupId: string, newHabitOrder: string[], periodicity: 'daily' | 'weekly') => {
    if (!user) return;
    assertCurrentPeriod();
    const currentGroups = periodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
    // Reorder only the visible slots. A category filter hides the other members.
    const visible = new Set(newHabitOrder);
    const updatedGroups = currentGroups.map(group => {
      if (group.id !== groupId) return group;
      let next = 0;
      const habitIds = group.habitIds.map(id => visible.has(id) ? newHabitOrder[next++] : id);
      return { ...group, habitIds };
    });

    await updateTaskGroupsAndOrderAndSettings(periodicity, updatedGroups);
  };

  // --- Individual Task Actions ---
  const handleToggle = async (id: string, periodicity: 'daily' | 'weekly', current: boolean) => {
    if (!user || isReorderMode) return;
    assertCurrentPeriod();
    const key = periodicity === 'daily' ? dailyKey : weeklyKey;
    const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
    const stats = periodicity === 'daily' ? dailyStats : weeklyStats;
    
    const newDone = { ...(doc?.done || {}), [id]: !current };
    const newSubDone = { ...(doc?.subDone || {}) };
    
    const habit = stats.habits.find(h => h.id === id);
    if (!habit) return;
    newSubDone[id] = countForCompletion(habit, !current);

    const currentLocalHabits = periodicity === 'daily' ? localDailyHabits : localWeeklyHabits;
    const updatedHabits = currentLocalHabits.map(h => 
      h.id === id ? { ...h, completed: !current, subDone: newSubDone[id] } : h
    );

    if (periodicity === 'daily') setLocalDailyHabits(updatedHabits);
    else setLocalWeeklyHabits(updatedHabits);

    const updateState = (prev: PeriodDoc | null): PeriodDoc => {
      const base = prev || { done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: new Date() };
      return { ...base, done: newDone, subDone: newSubDone };
    };
    if (periodicity === 'daily') setDailyDoc(updateState);
    else setWeeklyDoc(updateState);

    try {
      await writePeriod(periodicity, key, { done: newDone, subDone: newSubDone });
    } catch (error) {
      await fetchData();
      throw error;
    }
  };

  const handleSubToggle = async (id: string, periodicity: 'daily' | 'weekly', subIndex: number) => {
    if (!user || isReorderMode) return;
    assertCurrentPeriod();
    const key = periodicity === 'daily' ? dailyKey : weeklyKey;
    const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
    const stats = periodicity === 'daily' ? dailyStats : weeklyStats;
    
    const habit = stats.habits.find(h => h.id === id);
    if (!habit || habit.multiplicity <= 1) return;

    const progress = toggleHabitStep(habit, subIndex);
    const newDone = { ...(doc?.done || {}), [id]: progress.completed };
    const newSubDone = { ...(doc?.subDone || {}), [id]: progress.subDone };

    const currentLocalHabits = periodicity === 'daily' ? localDailyHabits : localWeeklyHabits;
    const updatedHabits = currentLocalHabits.map(h => 
      h.id === id ? { ...h, ...progress } : h
    );

    if (periodicity === 'daily') setLocalDailyHabits(updatedHabits);
    else setLocalWeeklyHabits(updatedHabits);

    const updateState = (prev: PeriodDoc | null): PeriodDoc => {
      const base = prev || { done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: new Date() };
      return { ...base, done: newDone, subDone: newSubDone };
    };
    if (periodicity === 'daily') setDailyDoc(updateState);
    else setWeeklyDoc(updateState);

    try {
      await writePeriod(periodicity, key, { done: newDone, subDone: newSubDone });
    } catch (error) {
      await fetchData();
      throw error;
    }
  };

  const handleIncrementWeeklyCount = async (id: string) => {
    if (!user || isReorderMode) return;
    assertCurrentPeriod();
    const key = weeklyKey;
    const doc = weeklyDoc;
    const stats = weeklyStats;
    
    const habit = stats.habits.find(h => h.id === id);
    if (!habit || !habit.completed || habit.multiplicity > 1) return;

    const currentCount = habit.subDone > 0 ? habit.subDone : 1;
    const newCount = currentCount + 1;

    const newDone = { ...(doc?.done || {}), [id]: true };
    const newSubDone = { ...(doc?.subDone || {}), [id]: newCount };

    const updatedHabits = localWeeklyHabits.map(h => 
      h.id === id ? { ...h, completed: true, subDone: newCount } : h
    );

    setLocalWeeklyHabits(updatedHabits);

    const updateState = (prev: PeriodDoc | null): PeriodDoc => {
      const base = prev || { done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: new Date() };
      return { ...base, done: newDone, subDone: newSubDone };
    };
    setWeeklyDoc(updateState);

    try {
      await writePeriod('weekly', key, { done: newDone, subDone: newSubDone });
    } catch (error) {
      await fetchData();
      throw error;
    }
  };

  const handleDecrementWeeklyCount = async (id: string) => {
    if (!user || isReorderMode) return;
    assertCurrentPeriod();
    const key = weeklyKey;
    const doc = weeklyDoc;
    const stats = weeklyStats;
    
    const habit = stats.habits.find(h => h.id === id);
    if (!habit || !habit.completed || habit.multiplicity > 1) return;

    const currentCount = habit.subDone > 0 ? habit.subDone : 1;
    if (currentCount <= 1) return;
    const newCount = currentCount - 1;

    const newDone = { ...(doc?.done || {}), [id]: true };
    const newSubDone = { ...(doc?.subDone || {}), [id]: newCount };

    const updatedHabitsDecrement = localWeeklyHabits.map(h => 
      h.id === id ? { ...h, completed: true, subDone: newCount } : h
    );

    setLocalWeeklyHabits(updatedHabitsDecrement);

    const updateState = (prev: PeriodDoc | null): PeriodDoc => {
      const base = prev || { done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: new Date() };
      return { ...base, done: newDone, subDone: newSubDone };
    };
    setWeeklyDoc(updateState);

    try {
      await writePeriod('weekly', key, { done: newDone, subDone: newSubDone });
    } catch (error) {
      await fetchData();
      throw error;
    }
  };

  const handleReorderTopLevel = async (newTopLevelItems: TopLevelItem[], periodicity: 'daily' | 'weekly') => {
    if (!user) return;
    assertCurrentPeriod();
    const currentGroups = periodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
    const newHabitOrder = newTopLevelItems.map(item => item.id);
    const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
    newHabitOrder.push(...(doc?.habitOrder ?? []).filter(id => !newHabitOrder.includes(id)));
    await updateTaskGroupsAndOrderAndSettings(periodicity, currentGroups, newHabitOrder);
  };

  const handleDelete = async (id: string, name: string, periodicity: 'daily' | 'weekly', isOneOff: boolean) => {
    if (!user) return;
    assertCurrentPeriod();
    
    if (isOneOff) {
      const key = periodicity === 'daily' ? dailyKey : weeklyKey;
      const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
      const newOneOffs = (doc?.oneOffHabits || []).filter(h => h.id !== id);
      const newDone = { ...(doc?.done || {}) };
      const newSubDone = { ...(doc?.subDone || {}) };
      delete newDone[id];
      delete newSubDone[id];

      const currentGroups = periodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
      const updatedGroups = currentGroups.map(g => ({
        ...g,
        habitIds: g.habitIds.filter(hid => hid !== id)
      })).filter(g => g.habitIds.length > 0);

      const currentOrder = (doc?.habitOrder || []).filter(hid => hid !== id);

      await writePeriod(periodicity, key, {
        oneOffHabits: newOneOffs, 
        done: newDone, 
        subDone: newSubDone
      });

      await updateTaskGroupsAndOrderAndSettings(periodicity, updatedGroups, currentOrder);
      if (periodicity === 'daily') {
        setLocalDailyHabits(prev => prev.filter(h => h.id !== id));
      } else {
        setLocalWeeklyHabits(prev => prev.filter(h => h.id !== id));
      }

      fetchData();
    } else {
      setDeleteConfirm({ id, name, periodicity, isOneOff });
    }
  };

  const confirmDelete = async () => {
    if (!user || !deleteConfirm) return;
    assertCurrentPeriod();
    const { id, periodicity } = deleteConfirm;
    const key = periodicity === 'daily' ? dailyKey : weeklyKey;
    const doc = periodicity === 'daily' ? dailyDoc : weeklyDoc;
    
    const currentGroups = periodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
    const updatedGroups = currentGroups.map(g => ({
      ...g,
      habitIds: g.habitIds.filter(hid => hid !== id)
    })).filter(g => g.habitIds.length > 0);

    const currentOrder = (doc?.habitOrder || []).filter(hid => hid !== id);

    if (periodicity === 'daily') {
      setLocalDailyHabits(prev => prev.filter(h => h.id !== id));
    } else {
      setLocalWeeklyHabits(prev => prev.filter(h => h.id !== id));
    }

    await data.setHabitDeletedFromPeriodKey(user.uid, id, key);
    await updateTaskGroupsAndOrderAndSettings(periodicity, updatedGroups, currentOrder);

    setDeleteConfirm(null);
    fetchData();
  };

  const handleOpenEdit = (habit: any, periodicity: 'daily' | 'weekly') => {
    const rawHabit = !habit.isOneOff ? habits.find(h => h.id === habit.id) : null;
    const resolvedPeriodicity: 'daily' | 'weekly' = rawHabit?.periodicity || periodicity;
    const groups = resolvedPeriodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
    const currentGroup = groups.find(g => g.habitIds.includes(habit.id));

    setEditingHabit({
      original: rawHabit ?? undefined,
      task: (periodicity === 'daily' ? dailyDoc : weeklyDoc)?.oneOffHabits?.find(h => h.id === habit.id),
      period,
      revisions: { daily: dailyDoc?.habitListRevision ?? 0, weekly: weeklyDoc?.habitListRevision ?? 0 },
      id: habit.id,
      name: habit.name,
      periodicity: resolvedPeriodicity,
      categoryId: habit.categoryId,
      isOneOff: !!habit.isOneOff,
      isAntiTask: !!habit.isAntiTask,
      multiplicity: habit.multiplicity || 1,
      groupId: currentGroup ? currentGroup.id : '',
    });
  };

  const handleSaveEdit = async (updated: {
    name: string;
    periodicity: 'daily' | 'weekly';
    categoryId: string;
    groupId: string;
    newGroupName: string;
    isOneOff: boolean;
    isAntiTask: boolean;
    multiplicity: number;
  }) => {
    if (!user || !editingHabit) return;
    assertCurrentPeriod();

    if (editingHabit.period !== period) throw new Error('The day has changed. Reopen this habit.');
    const habitId = editingHabit.id;
    const wasOneOff = editingHabit.isOneOff;
    const wasPeriodicity = editingHabit.periodicity;
    const newPeriodicity = updated.periodicity;
    const newIsOneOff = updated.isOneOff;
    const trimmedName = updated.name.trim();
    const newCategoryId = updated.categoryId || undefined;
    const newMultiplicity = updated.multiplicity;
    const newIsAntiTask = updated.isAntiTask;

    if (!wasOneOff && !newIsOneOff) {
      // Habit stays recurring
      await data.updateHabit(user.uid, habitId, {
        name: trimmedName,
        periodicity: newPeriodicity,
        categoryId: newCategoryId || '',
        multiplicity: newMultiplicity,
        isAntiTask: newIsAntiTask,
      });

      if (wasPeriodicity !== newPeriodicity) {
        // Periodicity changed (e.g. daily -> weekly)
        const oldGroups = wasPeriodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
        const updatedOldGroups = oldGroups.map(g => ({
          ...g,
          habitIds: g.habitIds.filter(id => id !== habitId)
        })).filter(g => g.habitIds.length > 0);

        const oldDoc = wasPeriodicity === 'daily' ? dailyDoc : weeklyDoc;
        const updatedOldOrder = (oldDoc?.habitOrder || []).filter(id => id !== habitId);
        await updateTaskGroupsAndOrderAndSettings(wasPeriodicity, updatedOldGroups, updatedOldOrder);

        const targetGroups = newPeriodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
        const targetDoc = newPeriodicity === 'daily' ? dailyDoc : weeklyDoc;
        let targetOrder = targetDoc?.habitOrder ? [...targetDoc.habitOrder] : [];

        if (updated.groupId === 'new') {
          const createdGroup: TaskGroup = {
            id: 'group_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            habitListId: activeListId,
            name: updated.newGroupName.trim() || 'New Group',
            habitIds: [habitId],
            periodicity: newPeriodicity
          };
          const updatedTargetGroups = [createdGroup, ...targetGroups];
          const newTargetOrder = [createdGroup.id, ...targetOrder.filter(id => id !== habitId)];
          await updateTaskGroupsAndOrderAndSettings(newPeriodicity, updatedTargetGroups, newTargetOrder);
        } else if (updated.groupId) {
          const updatedTargetGroups = targetGroups.map(g => 
            g.id === updated.groupId ? { ...g, habitIds: [...g.habitIds.filter(id => id !== habitId), habitId] } : g
          );
          const newTargetOrder = targetOrder.filter(id => id !== habitId);
          await updateTaskGroupsAndOrderAndSettings(newPeriodicity, updatedTargetGroups, newTargetOrder);
        } else {
          if (!targetOrder.includes(habitId)) {
            targetOrder = [habitId, ...targetOrder];
          }
          await updateTaskGroupsAndOrderAndSettings(newPeriodicity, targetGroups, targetOrder);
        }
      } else {
        // Same periodicity - check group assignment
        const currentGroups = newPeriodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;
        const currentDoc = newPeriodicity === 'daily' ? dailyDoc : weeklyDoc;
        let currentOrder = currentDoc?.habitOrder ? [...currentDoc.habitOrder] : [];

        if (updated.groupId === 'new') {
          const cleanedGroups = currentGroups.map(g => ({
            ...g,
            habitIds: g.habitIds.filter(id => id !== habitId)
          })).filter(g => g.habitIds.length > 0);

          const createdGroup: TaskGroup = {
            id: 'group_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            habitListId: activeListId,
            name: updated.newGroupName.trim() || 'New Group',
            habitIds: [habitId],
            periodicity: newPeriodicity
          };
          const updatedGroups = [createdGroup, ...cleanedGroups];
          const newOrder = [createdGroup.id, ...currentOrder.filter(id => id !== habitId)];
          await updateTaskGroupsAndOrderAndSettings(newPeriodicity, updatedGroups, newOrder);
        } else if (updated.groupId) {
          const updatedGroups = currentGroups.map(g => {
            if (g.id === updated.groupId) {
              return { ...g, habitIds: [...g.habitIds.filter(id => id !== habitId), habitId] };
            }
            return { ...g, habitIds: g.habitIds.filter(id => id !== habitId) };
          }).filter(g => g.habitIds.length > 0);

          const newOrder = currentOrder.filter(id => id !== habitId);
          await updateTaskGroupsAndOrderAndSettings(newPeriodicity, updatedGroups, newOrder);
        } else {
          const updatedGroups = currentGroups.map(g => ({
            ...g,
            habitIds: g.habitIds.filter(id => id !== habitId)
          })).filter(g => g.habitIds.length > 0);

          if (!currentOrder.includes(habitId)) {
            currentOrder = [habitId, ...currentOrder];
          }
          await updateTaskGroupsAndOrderAndSettings(newPeriodicity, updatedGroups, currentOrder);
        }
      }
    } else if (!wasOneOff && newIsOneOff) {
      const targetKey = newPeriodicity === 'daily' ? dailyKey : weeklyKey;

      const newOneOff = {
        id: habitId,
        name: trimmedName,
        categoryId: newCategoryId,
        multiplicity: newMultiplicity > 1 ? newMultiplicity : undefined,
        isAntiTask: newIsAntiTask ? true : undefined,
      };

      if (!editingHabit.original) throw new Error('This habit is no longer available.');
      periodWrites.current++;
      try {
        await data.convertHabit(user.uid, {
          original: editingHabit.original, replacement: newOneOff, todayOnly: true,
          sourceKey: wasPeriodicity === 'daily' ? dailyKey : weeklyKey,
          sourceRevision: editingHabit.revisions[wasPeriodicity],
          target: newPeriodicity, targetKey, targetRevision: editingHabit.revisions[newPeriodicity],
        });
      } finally {
        periodWrites.current--;
      }
    } else {
      const replacement = {
        id: habitId, name: trimmedName, categoryId: newCategoryId,
        multiplicity: newMultiplicity > 1 ? newMultiplicity : undefined,
        isAntiTask: newIsAntiTask ? true : undefined,
      };
      const sourceKey = wasPeriodicity === 'daily' ? dailyKey : weeklyKey;
      if (newIsOneOff && wasPeriodicity === newPeriodicity) {
        const doc = wasPeriodicity === 'daily' ? dailyDoc : weeklyDoc;
        const oneOffHabits = (doc?.oneOffHabits || []).map(h => h.id === habitId ? replacement : h);
        await writePeriod(wasPeriodicity, sourceKey, { oneOffHabits });
      } else {
        if (!editingHabit.task) throw new Error('This task is no longer available.');
        periodWrites.current++;
        try {
          await data.convertHabit(user.uid, {
            kind: newIsOneOff ? 'moveOneOff' : 'toRecurring',
            original: { ...editingHabit.task, periodicity: wasPeriodicity }, replacement,
            habitListId: activeListId, sourceKey, todayOnly: true,
            sourceRevision: editingHabit.revisions[wasPeriodicity],
            target: newPeriodicity, targetKey: newPeriodicity === 'daily' ? dailyKey : weeklyKey,
            targetRevision: editingHabit.revisions[newPeriodicity],
          });
        } finally {
          periodWrites.current--;
        }
      }
    }

    setEditingHabit(null);
    await fetchData();
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newName.trim() || isSubmitting) return;
    assertCurrentPeriod();

    if (selectedGroupId === 'new' && !newGroupName.trim()) {
      setAddError("Please enter a name for the new group");
      return;
    }

    setIsSubmitting(true);
    setAddError(null);

    try {
      let createdHabitId = '';
      const key = newPeriodicity === 'daily' ? dailyKey : weeklyKey;
      const doc = newPeriodicity === 'daily' ? dailyDoc : weeklyDoc;
      const stats = newPeriodicity === 'daily' ? dailyStats : weeklyStats;

      if (isOneOff) {
        const newId = Math.random().toString(36).substr(2, 9);
        createdHabitId = newId;
        const newOneOff: any = { 
          id: newId, 
          name: newName.trim(),
        };
        if (newCategoryId) newOneOff.categoryId = newCategoryId;
        if (newMultiplicity > 1) newOneOff.multiplicity = newMultiplicity;
        if (isAntiTask) newOneOff.isAntiTask = true;
        
        let currentOrder = doc?.habitOrder ? [...doc.habitOrder] : stats.habits.map(h => h.id);
        const newHabitOrder = [newId, ...currentOrder.filter(hid => hid !== newId)];

        await writePeriod(newPeriodicity, key, {
          oneOffHabits: [newOneOff, ...(doc?.oneOffHabits || [])],
          habitOrder: newHabitOrder
        });
        await data.updateSettings(user.uid, newPeriodicity === 'daily'
          ? { defaultDailyHabitOrder: newHabitOrder }
          : { defaultWeeklyHabitOrder: newHabitOrder }
        );
      } else {
        const currentHabits = await data.getHabits(user.uid);
        const minOrder = currentHabits
          .filter(h => h.periodicity === newPeriodicity)
          .reduce((min, h) => Math.min(min, h.order ?? 0), 0);
        
        const habitPayload: Omit<Habit, 'id'> = {
          habitListId: activeListId,
          name: newName.trim(),
          periodicity: newPeriodicity,
          createdAt: new Date(),
          deletedFromPeriodKey: null,
          order: minOrder - 1,
        };
        if (newCategoryId) habitPayload.categoryId = newCategoryId;
        if (newMultiplicity > 1) habitPayload.multiplicity = newMultiplicity;
        if (isAntiTask) habitPayload.isAntiTask = true;

        const newId = await data.addHabit(user.uid, habitPayload);
        createdHabitId = newId;
        
        let currentOrder = doc?.habitOrder ? [...doc.habitOrder] : stats.habits.map(h => h.id);
        const newHabitOrder = [newId, ...currentOrder.filter(hid => hid !== newId)];
        
        await writePeriod(newPeriodicity, key, { habitOrder: newHabitOrder });
        await data.updateSettings(user.uid, newPeriodicity === 'daily'
          ? { defaultDailyHabitOrder: newHabitOrder }
          : { defaultWeeklyHabitOrder: newHabitOrder }
        );
      }

      // Process group assignment if specified
      if (createdHabitId) {
        const currentGroups = newPeriodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups;

        if (selectedGroupId === 'new') {
          const createdGroup: TaskGroup = {
            id: 'group_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            habitListId: activeListId,
            name: newGroupName.trim() || 'New Group',
            habitIds: [createdHabitId],
            periodicity: newPeriodicity
          };
          const updatedGroups = [createdGroup, ...currentGroups];

          let currentOrder = (newPeriodicity === 'daily' ? dailyDoc : weeklyDoc)?.habitOrder || [];
          const newHabitOrder = [createdGroup.id, ...currentOrder.filter(id => id !== createdHabitId)];

          await updateTaskGroupsAndOrderAndSettings(newPeriodicity, updatedGroups, newHabitOrder);
        } else if (selectedGroupId) {
          const updatedGroups = currentGroups.map(g => 
            g.id === selectedGroupId 
              ? { ...g, habitIds: [...g.habitIds, createdHabitId] } 
              : g
          );

          let currentOrder = (newPeriodicity === 'daily' ? dailyDoc : weeklyDoc)?.habitOrder || [];
          const newHabitOrder = currentOrder.filter(id => id !== createdHabitId);

          await updateTaskGroupsAndOrderAndSettings(newPeriodicity, updatedGroups, newHabitOrder);
        }
      }

      setNewName('');
      setSelectedGroupId('');
      setNewGroupName('');
      setIsAddModalOpen(false);
      fetchData();
    } catch (err: any) {
      console.error("Failed to add habit:", err);
      setAddError(err.message || "Failed to add habit");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loadError) return <DataLoadError />;

  if (loading || loadedPeriod !== period) {
    return (
      <StateFeedback kind="loading" />
    );
  }


  return (
    <div className="app-home-content min-w-0">
      {user && homeTutorialComplete && !settings.starterHabitsHandled && (
        <StarterHabitsDialog categories={categories} habits={habits} onComplete={async selected => {
          await completeStarterHabits(selected);
          void fetchData();
        }} />
      )}
      <header className="app-home-header">
        <h1 className="app-brand-title">Dailio</h1>
      </header>
      {historyLoadError && <DataLoadError />}
      <div className="mb-5 flex gap-2">
        <HabitListPicker
          lists={getHabitLists(listConfig)}
          activeListId={activeListId}
          hasChecks={hasSavedChecks(dailyDoc, dailyStats) || hasSavedChecks(weeklyDoc, weeklyStats)}
          onChange={changeHabitList}
        />
        {categories.length > 0 && (
          <CategoryDropdown
            compact
            className="min-w-0 flex-1"
            categories={categories}
            value={selectedCategoryId}
            onChange={setSelectedCategoryId}
            ariaLabel={`Category: ${categories.find(category => category.id === selectedCategoryId)?.name ?? 'All'}`}
          />
        )}
      </div>

      {/* Daily Habits Section */}
      <section className="ui-section-card ui-section-card--compact habit-section mb-6">
        <div className="habit-section-header flex justify-between items-center mb-3 gap-1.5">
          <div className="flex items-center min-w-0 gap-1.5">
            <h2 className="ui-section-title text-xs font-bold uppercase tracking-[0.2em] text-ui-ink/30">
              Daily habits
            </h2>
            {dailyStats.to_do > 0 && (
              <span className="ui-meta text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-ui-section text-ui-ink/60 whitespace-nowrap">
                {dailyStats.done}/{dailyStats.to_do} pts
              </span>
            )}
          </div>
          <div className="flex items-center shrink-0 gap-1">
            {/* Grouping Mode Toggle */}
            <button
              type="button"
              onClick={() => {
                if (isGroupingModeDaily && selectedDailyTaskIds.size > 0) {
                  handleOpenGroupModal('daily');
                } else {
                  setIsGroupingModeDaily(!isGroupingModeDaily);
                  if (isReorderMode) setIsReorderMode(false);
                }
              }}
              className={cn(
                "ui-compact-control p-2 rounded-xl transition-all flex items-center justify-center gap-1.5",
                isGroupingModeDaily 
                  ? "bg-ui-primary text-ui-primary-text shadow-xs"
                  : "text-ui-ink/20 hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5"
              )}
              title={isGroupingModeDaily ? "Validate grouping" : "Grouping mode"}
            >
              <Layers size={18} />
              {isGroupingModeDaily && selectedDailyTaskIds.size > 0 && (
                <span className="text-[10px] font-extrabold bg-white/20 dark:bg-black/20 px-1.5 py-0.5 rounded-md">
                  {selectedDailyTaskIds.size}
                </span>
              )}
            </button>

            {/* Reordering Mode Toggle */}
            <button
              type="button"
              onClick={() => {
                setIsReorderMode(!isReorderMode);
                if (isGroupingModeDaily) setIsGroupingModeDaily(false);
              }}
              className={cn(
                "ui-reorder-trigger p-2 rounded-xl transition-all",
                isReorderMode 
                  ? "bg-ui-primary text-ui-primary-text shadow-xs"
                  : "text-ui-ink/20 hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5"
              )}
              aria-pressed={isReorderMode} title={isReorderMode ? "Exit reorder mode" : "Reorder habits"}
            >
              {isReorderMode ? <X size={18} /> : <ArrowUpDown size={18} />}
            </button>
          </div>
        </div>

        {/* Grouping Mode Active Banner for Daily */}
        {isGroupingModeDaily && (
          <div className="flex items-center justify-between bg-ui-section p-3 rounded-2xl mb-4 border border-ui-ink/10 shadow-xs">
            <div className="flex items-center gap-2 text-xs font-bold dark:text-white">
              <FolderPlus size={16} />
              <span>{selectedDailyTaskIds.size} task{selectedDailyTaskIds.size === 1 ? '' : 's'} selected</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsGroupingModeDaily(false);
                  setSelectedDailyTaskIds(new Set());
                }}
                className="ui-button ui-button-secondary text-xs font-bold px-3 py-1.5 rounded-xl bg-ui-section dark:text-white hover:bg-black/10 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={selectedDailyTaskIds.size === 0}
                onClick={() => handleOpenGroupModal('daily')}
                className="ui-button ui-button-primary text-xs font-bold px-4 py-1.5 rounded-xl bg-ui-primary text-ui-primary-text hover:opacity-90 disabled:opacity-40 transition-all shadow-xs"
              >
                Group selected
              </button>
            </div>
          </div>
        )}

        <Reorder.Group 
          axis="y" 
          values={topLevelDailyItems} 
          onReorder={(newTopLevel) => handleReorderTopLevel(newTopLevel, 'daily')} 
          className="space-y-3"
        >
          {topLevelDailyItems.map(item => (
            <Reorder.Item key={item.id} value={item} dragListener={isReorderMode}>
              {item.type === 'group' && item.group && item.groupHabits ? (
                <TaskGroupRow
                  group={item.group}
                  habits={item.groupHabits}
                  categories={categories}
                  isReorderMode={isReorderMode}
                  isGroupingMode={isGroupingModeDaily}
                  onToggleGroup={() => handleToggleGroup(item.groupHabits!, 'daily')}
                  onToggleHabit={(id, isOneOff, current) => handleToggle(id, 'daily', current)}
                  onSubToggleHabit={(id, isOneOff, idx) => handleSubToggle(id, 'daily', idx)}
                  onDeleteHabit={(id, name, isOneOff) => handleDelete(id, name, 'daily', isOneOff)}
                  onEditHabit={(h) => handleOpenEdit(h, 'daily')}
                  onUngroup={() => handleUngroup(item.group!.id, 'daily')}
                  onRenameGroup={(newName) => handleRenameGroup(item.group!.id, newName, 'daily')}
                  onReorderHabitsInGroup={(newHabitOrder) => handleReorderHabitsInGroup(item.group!.id, newHabitOrder, 'daily')}
                />
              ) : item.habit ? (
                <HabitRow
                  habit={item.habit}
                  categories={categories}
                  isReorderMode={isReorderMode}
                  isGroupingMode={isGroupingModeDaily}
                  isSelected={selectedDailyTaskIds.has(item.habit.id)}
                  onSelectToggle={() => handleToggleTaskSelection(item.habit!.id, 'daily')}
                  onToggle={() => handleToggle(item.habit!.id, 'daily', item.habit!.completed)}
                  onSubToggle={(idx) => handleSubToggle(item.habit!.id, 'daily', idx)}
                  onDelete={() => handleDelete(item.habit!.id, item.habit!.name, 'daily', item.habit!.isOneOff)}
                  onEdit={() => handleOpenEdit(item.habit!, 'daily')}
                />
              ) : null}
            </Reorder.Item>
          ))}
          {topLevelDailyItems.length === 0 && (
            <StateFeedback title={selectedCategoryId === 'all' ? 'No daily habits' : 'No matching habits'} />
          )}
        </Reorder.Group>
      </section>

      {/* Weekly Habits Section */}
      <section className="ui-section-card ui-section-card--compact habit-section mb-6">
        <div className="habit-section-header flex justify-between items-center mb-3 gap-1.5">
          <div className="flex items-center min-w-0 gap-1.5">
            <h2 className="ui-section-title text-xs font-bold uppercase tracking-[0.2em] text-ui-ink/30">
              Weekly habits
            </h2>
            {weeklyStats.to_do > 0 && (
              <span className="ui-meta text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-ui-section text-ui-ink/60 whitespace-nowrap">
                {weeklyStats.done}/{weeklyStats.to_do} pts
              </span>
            )}
          </div>
          <div className="flex items-center shrink-0 gap-1">
            <button
              type="button"
              onClick={() => {
                if (isGroupingModeWeekly && selectedWeeklyTaskIds.size > 0) {
                  handleOpenGroupModal('weekly');
                } else {
                  setIsGroupingModeWeekly(!isGroupingModeWeekly);
                  if (isReorderMode) setIsReorderMode(false);
                }
              }}
              className={cn(
                "ui-compact-control p-2 rounded-xl transition-all flex items-center justify-center gap-1.5",
                isGroupingModeWeekly 
                  ? "bg-ui-primary text-ui-primary-text shadow-xs"
                  : "text-ui-ink/20 hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5"
              )}
              title={isGroupingModeWeekly ? "Validate grouping" : "Grouping mode"}
            >
              <Layers size={18} />
              {isGroupingModeWeekly && selectedWeeklyTaskIds.size > 0 && (
                <span className="text-[10px] font-extrabold bg-white/20 dark:bg-black/20 px-1.5 py-0.5 rounded-md">
                  {selectedWeeklyTaskIds.size}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsReorderMode(!isReorderMode);
                if (isGroupingModeWeekly) setIsGroupingModeWeekly(false);
              }}
              className={cn(
                "ui-reorder-trigger p-2 rounded-xl transition-all",
                isReorderMode 
                  ? "bg-ui-primary text-ui-primary-text shadow-xs"
                  : "text-ui-ink/20 hover:text-black dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5"
              )}
              aria-pressed={isReorderMode} title={isReorderMode ? "Exit reorder mode" : "Reorder habits"}
            >
              {isReorderMode ? <X size={18} /> : <ArrowUpDown size={18} />}
            </button>
          </div>
        </div>

        {/* Grouping Mode Active Banner for Weekly */}
        {isGroupingModeWeekly && (
          <div className="flex items-center justify-between bg-ui-section p-3 rounded-2xl mb-4 border border-ui-ink/10 shadow-xs">
            <div className="flex items-center gap-2 text-xs font-bold dark:text-white">
              <FolderPlus size={16} />
              <span>{selectedWeeklyTaskIds.size} task{selectedWeeklyTaskIds.size === 1 ? '' : 's'} selected</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsGroupingModeWeekly(false);
                  setSelectedWeeklyTaskIds(new Set());
                }}
                className="ui-button ui-button-secondary text-xs font-bold px-3 py-1.5 rounded-xl bg-ui-section dark:text-white hover:bg-black/10 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={selectedWeeklyTaskIds.size === 0}
                onClick={() => handleOpenGroupModal('weekly')}
                className="ui-button ui-button-primary text-xs font-bold px-4 py-1.5 rounded-xl bg-ui-primary text-ui-primary-text hover:opacity-90 disabled:opacity-40 transition-all shadow-xs"
              >
                Group selected
              </button>
            </div>
          </div>
        )}

        <Reorder.Group 
          axis="y" 
          values={topLevelWeeklyItems} 
          onReorder={(newTopLevel) => handleReorderTopLevel(newTopLevel, 'weekly')} 
          className="space-y-3"
        >
          {topLevelWeeklyItems.map(item => (
            <Reorder.Item key={item.id} value={item} dragListener={isReorderMode}>
              {item.type === 'group' && item.group && item.groupHabits ? (
                <TaskGroupRow
                  group={item.group}
                  habits={item.groupHabits}
                  categories={categories}
                  isReorderMode={isReorderMode}
                  isGroupingMode={isGroupingModeWeekly}
                  onToggleGroup={() => handleToggleGroup(item.groupHabits!, 'weekly')}
                  onToggleHabit={(id, isOneOff, current) => handleToggle(id, 'weekly', current)}
                  onSubToggleHabit={(id, isOneOff, idx) => handleSubToggle(id, 'weekly', idx)}
                  onDeleteHabit={(id, name, isOneOff) => handleDelete(id, name, 'weekly', isOneOff)}
                  onEditHabit={(h) => handleOpenEdit(h, 'weekly')}
                  onUngroup={() => handleUngroup(item.group!.id, 'weekly')}
                  onRenameGroup={(newName) => handleRenameGroup(item.group!.id, newName, 'weekly')}
                  onReorderHabitsInGroup={(newHabitOrder) => handleReorderHabitsInGroup(item.group!.id, newHabitOrder, 'weekly')}
                  onIncrementHabitCount={(id) => handleIncrementWeeklyCount(id)}
                  onDecrementHabitCount={(id) => handleDecrementWeeklyCount(id)}
                />
              ) : item.habit ? (
                <HabitRow
                  habit={item.habit}
                  categories={categories}
                  isReorderMode={isReorderMode}
                  isGroupingMode={isGroupingModeWeekly}
                  isSelected={selectedWeeklyTaskIds.has(item.habit.id)}
                  onSelectToggle={() => handleToggleTaskSelection(item.habit!.id, 'weekly')}
                  onToggle={() => handleToggle(item.habit!.id, 'weekly', item.habit!.completed)}
                  onSubToggle={(idx) => handleSubToggle(item.habit!.id, 'weekly', idx)}
                  onDelete={() => handleDelete(item.habit!.id, item.habit!.name, 'weekly', item.habit!.isOneOff)}
                  onEdit={() => handleOpenEdit(item.habit!, 'weekly')}
                  isWeekly={true}
                  onIncrementCount={() => handleIncrementWeeklyCount(item.habit!.id)}
                  onDecrementCount={() => handleDecrementWeeklyCount(item.habit!.id)}
                />
              ) : null}
            </Reorder.Item>
          ))}
          {topLevelWeeklyItems.length === 0 && (
            <StateFeedback title={selectedCategoryId === 'all' ? 'No weekly habits' : 'No matching habits'} />
          )}
        </Reorder.Group>
      </section>

      {/* Floating Add Habit Button */}
      <FloatingAddButton label="Add habit" onClick={() => setIsAddModalOpen(true)} />

      {/* Modal for Group Creation Name */}
      <Modal 
        isOpen={isGroupModalOpen} 
        onClose={() => setIsGroupModalOpen(false)} 
        title="Group tasks"
      >
        <ValidatedForm id={groupFormId} onSubmit={handleConfirmCreateGroup} className="space-y-6">
          <div className="space-y-2">
            <label className="ui-field-label text-[10px] font-bold uppercase tracking-widest text-ui-ink/40">
              Group name
            </label>
            <input
              type="text"
              value={groupNameInput}
              onChange={e => setGroupNameInput(e.target.value)}
              className="ui-field w-full text-xl font-medium border-b-2 border-ui-ink/10 focus:border-black dark:focus:border-white bg-transparent dark:text-white outline-none pb-1 transition-colors"
              placeholder="e.g. Morning Routine, Work Prep..."
              autoFocus
              required
            />
          </div>

          <DialogActions form={groupFormId}>
            <button
              type="button"
              onClick={() => setIsGroupModalOpen(false)}
              className="px-5 py-2.5 rounded-xl text-sm font-bold border border-ui-ink/10 dark:text-white hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!groupNameInput.trim()}
              className="ui-button ui-button-primary px-6 py-2.5 rounded-xl text-sm font-bold bg-ui-primary text-ui-primary-text disabled:opacity-40 hover:opacity-90 transition-all shadow-xs"
            >
              Save
            </button>
          </DialogActions>
        </ValidatedForm>
      </Modal>

      {/* Modal for Adding Habit */}
      <Modal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} title="Add habit">
        <ValidatedForm id={habitFormId} onSubmit={handleAdd} className="space-y-6">
          <div className="space-y-1">
            <label className="ui-field-label text-[10px] font-bold uppercase tracking-widest text-ui-ink/40">Name</label>
            <input
              type="text"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              className="ui-field w-full text-xl font-medium border-b-2 border-ui-ink/10 focus:border-black dark:focus:border-white bg-transparent dark:text-white outline-none pb-1 transition-colors"
              placeholder="Drink water"
              required
            />
          </div>

          <div className="ui-segments">
            <button aria-pressed={newPeriodicity === 'daily'}
              type="button"
              onClick={() => setNewPeriodicity('daily')}
              className="ui-option"
            >
              Daily
            </button>
            <button aria-pressed={newPeriodicity === 'weekly'}
              type="button"
              onClick={() => setNewPeriodicity('weekly')}
              className="ui-option"
            >
              Weekly
            </button>
          </div>

          {categories.length > 0 && (
            <div className="space-y-1">
              <label className="ui-field-label text-[10px] font-bold uppercase tracking-widest text-ui-ink/40">Category</label>
              <CategoryDropdown
                categories={categories}
                value={newCategoryId}
                onChange={(val) => setNewCategoryId(val)}
                label=""
              />
            </div>
          )}

          {/* Group selection option */}
          <div className="space-y-2">
            <GroupDropdown
              groups={newPeriodicity === 'daily' ? dailyTaskGroups : weeklyTaskGroups}
              value={selectedGroupId}
              onChange={(val) => {
                setSelectedGroupId(val);
                if (val !== 'new') {
                  setNewGroupName('');
                }
              }}
              label="Group (Optional)"
            />

            {selectedGroupId === 'new' && (
              <input
                type="text"
                value={newGroupName}
                onChange={e => setNewGroupName(e.target.value)}
                placeholder="Enter new group name..."
                required
                className="ui-field w-full text-sm font-medium border-b-2 border-ui-ink/10 focus:border-black dark:focus:border-white bg-transparent dark:text-white outline-none pt-2 pb-1 transition-colors"
              />
            )}
          </div>

          <div className="flex items-center justify-between py-2 border-t border-ui-border">
            <div>
              <div className="font-bold text-sm dark:text-white">One-off task</div>
              <div className="ui-meta text-xs text-ui-ink/40">Only for this date/week</div>
            </div>
            <input
              type="checkbox"
              checked={isOneOff}
              onChange={e => setIsOneOff(e.target.checked)}
              className="w-5 h-5 rounded border-black/20 text-black focus:ring-0"
            />
          </div>

          <div className="flex items-center justify-between py-2 border-t border-ui-border">
            <div>
              <div className="font-bold text-sm dark:text-white">Anti-task</div>
              <div className="ui-meta text-xs text-ui-ink/40">Completed by default</div>
            </div>
            <input
              type="checkbox"
              checked={isAntiTask}
              onChange={e => setIsAntiTask(e.target.checked)}
              className="w-5 h-5 rounded border-black/20 text-black focus:ring-0"
            />
          </div>

          <div className="space-y-1 py-2 border-t border-ui-border">
            <div className="flex justify-between items-center mb-1">
              <label className="ui-field-label font-bold text-sm dark:text-white">Sub-steps</label>
              <span className="ui-meta text-xs font-bold text-ui-ink/60">{newMultiplicity} {newMultiplicity === 1 ? 'step' : 'steps'}</span>
            </div>
            <input
              type="range"
              min="1"
              max="10"
              value={newMultiplicity}
              onChange={e => setNewMultiplicity(parseInt(e.target.value))}
              className="w-full accent-black dark:accent-white"
            />
          </div>

          {addError && <p role="alert" className="ui-error text-red-500 text-xs font-bold">{addError}</p>}

          <DialogActions form={habitFormId} cancel>
            <button
            type="submit"
            disabled={isSubmitting}
            className="ui-button ui-button-primary w-full py-4 bg-ui-primary text-ui-primary-text font-bold rounded-2xl shadow-lg hover:opacity-90 transition-opacity"
          >
            {isSubmitting ? ACTIONS.saving : ACTIONS.save}
            </button>
          </DialogActions>
        </ValidatedForm>
      </Modal>

      {/* Delete Confirmation Modal */}
      <ConfirmDelete open={!!deleteConfirm} onClose={() => setDeleteConfirm(null)} title="Delete habit" onConfirm={confirmDelete}>
        <p>Delete “{deleteConfirm?.name}”?</p>
      </ConfirmDelete>

      {/* Edit Habit Modal */}
      <EditHabitModal
        isOpen={!!editingHabit}
        onClose={() => setEditingHabit(null)}
        habit={editingHabit}
        categories={categories}
        dailyGroups={dailyTaskGroups}
        weeklyGroups={weeklyTaskGroups}
        onSave={handleSaveEdit}
        showGroupOption={true}
      />
    </div>
  );
};
