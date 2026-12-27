import type { FeatureSection } from '@3gaspo/app-ui/Tutorial';

export const featureGuide = [
  {
    title: 'Daily, weekly and one-off tasks',
    entries: [
      { title: 'Habit templates', text: 'In Today, open Template and choose Add template. Start with an empty list or use Copy from to duplicate daily and weekly habits, groups and their order. You can edit the copy independently. Saving activates the new list. Switching clears today’s daily checks and this week’s checks. The active list carries over tomorrow.' },
      { title: 'Manage templates', text: 'Open Template and choose Manage templates to rename or delete any list. Deleting the active list switches to the first remaining list. Deleting the last one starts a blank Default list. Past days and weeks stay in your history.' },
      { title: 'Daily and weekly habits', text: 'Use the add button on Today. Daily habits get a new checklist each day. Weekly habits use the same checklist from Monday to Sunday, with fresh progress each Monday.' },
      { title: 'One-off tasks', text: 'Enable One-off task when adding something that only needs to be done today or this week. Use the Daily or Weekly option to choose which period it belongs to.' },
      { title: 'Checklist and counters', text: 'Tick a habit when you finish it. A habit can require up to ten steps. Weekly tasks without multiple steps can count each repetition. The counter lets you add or undo a repetition.' },
      { title: 'Catch up', text: 'An amber outline highlights an unfinished habit from yesterday or the last active week. An outlined closed group contains habits to catch up. A day marked absent clears the daily reminder for the next day.' },
      { title: 'Anti-tasks', text: 'An anti-task starts complete. Each step records one slip. With a threshold of three, you keep the point until the third slip. Undoing that slip restores the point.' },
    ],
  },
  {
    title: 'Organise and edit habits',
    entries: [
      { title: 'Categories and groups', text: 'Give habits coloured categories and group habits you do together. When you filter Today by category, the group checkbox and reordering within a group affect only the visible habits.' },
      { title: 'Skip or remove', text: 'Skip a recurring habit for the current period or remove it from that period onward while keeping earlier results. Removing a one-off task applies only to that day or week.' },
      { title: 'Edit your routine', text: 'Update the name, category, steps or other options from the habit’s edit action. Today shows the current day and week at the same time.' },
    ],
  },
  {
    title: 'Calendar and colour key',
    entries: [
      { title: 'Days and weeks', text: 'Daily opens the month grid. Weekly shows the year’s Monday-starting weeks. Select a square to view or update the tasks for that period.' },
      { title: 'Green, amber and red', text: 'Green means all required completion points were reached for the current or a past period. Amber means the goal was reached with items still to do. Red means a past, active period ended below the goal.' },
      { title: 'Grey and dots', text: 'Grey covers absences, periods with no tasks due, or periods without a colour result yet. Past periods with no logged activity are treated as absent unless you mark them active. A dot marks an active square with remaining work.' },
      { title: 'Mark an absence', text: 'Use Absent in the period details when you were away. You can turn it off later to count the period again.' },
    ],
  },
  {
    title: 'Statistics and goals',
    entries: [
      { title: 'Completion rate', text: 'Each completed habit counts as one point. A weekly task with a repetition counter can earn more than one. A multi-step habit earns one point when all required steps are complete. Absent periods are excluded from progress averages.', formula: 'Completion rate = completion points ÷ tasks due' },
      { title: 'Compare progress', text: 'Weekly habits are scored using the last list active that week. In the Daily chart, By week averages the day rates using the list active on each day. Annual rates and category rates give each completed period with tasks equal weight.' },
      { title: 'Choose your goals', text: 'Set separate daily and weekly objectives in Settings. These determine the progress targets and the Calendar’s amber and red states.' },
    ],
  },
  {
    title: 'Settings, export and resets',
    entries: [
      { title: 'Appearance, categories and account', text: 'Change the theme, add or delete habit categories and choose their colours. Sign out from Settings. A local session stores data in the browser, while Firebase data follows your account.' },
      { title: 'Export progress', text: 'Download the daily and weekly counters as CSV for periods from the start of the current year.' },
      { title: 'Reset data', text: 'Clear History removes recorded day and week data. Reset All also clears your routine and restores the starting settings and categories.' },
    ],
  },
] as const satisfies readonly FeatureSection[];
