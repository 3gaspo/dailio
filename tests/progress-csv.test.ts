import assert from 'node:assert/strict';
import test from 'node:test';
import type { DataProvider, Habit, PeriodDoc, Periodicity } from '../src/types';
import { buildProgressCsv } from '../src/utils/progressCsv';

const createdAt = new Date(2019, 0, 1, 12);
const habit = (id: string, periodicity: Periodicity, habitListId = 'default'): Habit => ({
  id, name: id, periodicity, habitListId, createdAt, deletedFromPeriodKey: null,
});
const period = (patch: Partial<PeriodDoc>): PeriodDoc => ({
  done: {}, skippedHabitIds: [], oneOffHabits: [], updatedAt: createdAt, ...patch,
});
const header = 'date,to_do_dailies,to_do_weeklies,done_dailies,done_weeklies';

function fixture(habits: Habit[] = [], docs: Record<string, PeriodDoc> = {}) {
  const reads: string[][] = [];
  const data: Pick<DataProvider, 'getHabits' | 'getPeriodDocs'> = {
    async getHabits(uid) {
      assert.equal(uid, 'user');
      return habits;
    },
    async getPeriodDocs(uid, kind, from, to) {
      reads.push([uid, kind, from, to]);
      return Object.fromEntries(Object.entries(docs).filter(([key]) =>
        key.includes('W') === (kind === 'weekly') && key >= from && key <= to));
    },
  };
  return { data, reads };
}

test('CSV uses exactly two ranges for 353 days and keeps rows without documents', async () => {
  const { data, reads } = fixture();
  const exporting = buildProgressCsv(data, 'user', new Date(2026, 11, 19, 12));
  // Both reads have started before the first promise resolves.
  assert.deepEqual(reads, [
    ['user', 'daily', '2026-01-01', '2026-12-19'],
    ['user', 'weekly', '2026-W01', '2026-W51'],
  ]);
  const rows = (await exporting).split('\n');
  assert.equal(rows.length, 354);
  assert.equal(rows[0], header);
  assert.equal(rows[1], '2026-01-01,0,0,0,0');
  assert.equal(rows.at(-1), '2026-12-19,0,0,0,0');
  assert.equal(reads.length, 2);
});

test('CSV keeps the previous ISO year, list history, absences, one-offs and weekly counts', async t => {
  const end = new Date(2021, 0, 4, 12);
  t.mock.timers.enable({ apis: ['Date'], now: end.getTime() });
  const { data, reads } = fixture([
    habit('walk', 'daily'), habit('read', 'daily', 'away'), habit('run', 'weekly'),
    habit('swim', 'weekly', 'away'),
  ], {
    '2021-01-01': period({ done: { walk: true }, oneOffHabits: [{ id: 'mail', name: 'Mail' }] }),
    '2021-01-02': period({ isAbsent: true, done: { read: true } }),
    '2021-01-04': period({ done: { read: true } }),
    '2020-W53': period({ done: { swim: true }, subDone: { swim: 4 } }),
    '2021-W01': period({ isAbsent: true, done: { swim: true } }),
  });
  const csv = await buildProgressCsv(data, 'user', end, {
    lists: [{ id: 'away', name: 'Away' }], changes: [{ day: '2021-01-02', listId: 'away' }],
  });
  assert.deepEqual(reads[1], ['user', 'weekly', '2020-W53', '2021-W01']);
  assert.equal(csv, [
    header, '2021-01-01,2,1,1,4', '2021-01-02,1,1,0,4',
    '2021-01-03,1,1,0,4', '2021-01-04,1,1,1,0',
  ].join('\n'));
});

test('CSV includes leap day and the next ISO year at the end of December', async () => {
  const { data, reads } = fixture([habit('run', 'weekly')], {
    '2025-W01': period({ done: { run: true } }),
  });
  const rows = (await buildProgressCsv(data, 'user', new Date(2024, 11, 31, 12))).split('\n');
  assert.equal(rows.length, 367);
  assert.equal(rows[60], '2024-02-29,0,1,0,0');
  assert.equal(rows.at(-1), '2024-12-31,0,1,0,1');
  assert.deepEqual(reads[1], ['user', 'weekly', '2024-W01', '2025-W01']);
});

test('the first failed range rejects the whole CSV and a retry fetches fresh data', async () => {
  const { data, reads } = fixture();
  const fetchRange = data.getPeriodDocs;
  const end = new Date(2026, 0, 1, 12);
  data.getPeriodDocs = async (...args) => {
    if (args[1] === 'weekly') throw new Error('Failed to load week');
    return fetchRange(...args);
  };
  await assert.rejects(buildProgressCsv(data, 'user', end), /Failed to load week/);
  data.getPeriodDocs = fetchRange;
  assert.equal(await buildProgressCsv(data, 'user', end), header + '\n2026-01-01,0,0,0,0');
  assert.deepEqual(reads.map(read => read[1]), ['daily', 'daily', 'weekly']);
});
