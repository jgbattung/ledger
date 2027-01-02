import { describe, expect, it } from 'vitest'
import { merge } from '@/db/sync/merge'
import { markKey, type Mark, type StoredRecord, type SyncedTables } from '@/db/sync/records'
import { LAUNCH_BACKUPS, rowOf, type Row } from '@/test/launchBackups'

/**
 * The repairs after a merge, one directed case each. Valid data on the phone
 * and one change from another device together break a rule of the app.
 */

const FINISH = 1_790_001_800_000 // of w0, later than the time of every row

const file = LAUNCH_BACKUPS.finished()
const stored = (table: string, id: string) => rowOf(file, table, id)

const download = (...changes: [table: string, data: Row][]): StoredRecord[] =>
  changes.map(([table_name, data], i) => ({ table_name, schema_version: 1, data, seq: i + 1 }))

const deleted = (table: string, id: string): [string, Row] => {
  const row = stored(table, id)
  return [table, { ...row, updatedAt: row.updatedAt + 50, deletedAt: row.updatedAt + 50 }]
}

const { completedAt: _checked, ...unchecked } = { ...stored('sets', 's0'), id: 'new', orderIndex: 1 } as Row
const block = stored('programs', 'block')
const fav = stored('exerciseMeta', 'fav')
const other = (changes: Row): [string, Row][] => [
  ['programs', { ...block, id: 'other', completedDayIds: [], currentDayIndex: 0, ...changes }],
  ['programDays', { ...stored('programDays', 'a'), id: 'other-day', programId: 'other' }],
]

const mergeIntoPhone = (records: StoredRecord[]) =>
  merge(LAUNCH_BACKUPS.finished().tables as unknown as SyncedTables, new Map(), records, 1)

describe('repairs after a merge', () => {
  it.each<{ rule: string; records: StoredRecord[]; table: string; row: Row; mark: Mark }>([
    {
      rule: 'an unchecked set last edited before its workout finished is deleted, also when sync dated it later',
      records: download(['sets', { ...unchecked, updatedAt: FINISH + 5, editedAt: FINISH - 1 }]),
      table: 'sets',
      row: { ...unchecked, updatedAt: FINISH + 6, deletedAt: FINISH + 6 },
      mark: { editedAt: FINISH - 1, state: 'yields' },
    },
    {
      rule: 'a workout without live exercises is deleted',
      records: download(deleted('workoutExercises', 'e0')),
      table: 'workouts',
      row: {
        ...stored('workouts', 'w0'),
        updatedAt: stored('workouts', 'w0').updatedAt + 1,
        deletedAt: stored('workouts', 'w0').updatedAt + 1,
      },
      mark: { editedAt: stored('workouts', 'w0').updatedAt, state: 'yields' },
    },
    {
      rule: 'a program behind a workout logged in it moves up to that cycle',
      records: download(['workouts', { ...stored('workouts', 'w2'), cycleIndexAtTime: 3 }]),
      table: 'programs',
      row: { ...block, currentCycleIndex: 3, updatedAt: block.updatedAt + 1 },
      mark: { editedAt: block.updatedAt, state: 'yields' },
    },
    {
      rule: 'a deleted program behind a deleted workout moves up too and stays deleted',
      records: download([
        'workouts',
        { ...deleted('workouts', 'w9')[1], cycleIndexAtTime: 2 },
      ]),
      table: 'programs',
      row: {
        ...stored('programs', 'winter'),
        currentCycleIndex: 2,
        updatedAt: stored('programs', 'winter').updatedAt + 1,
      },
      mark: { editedAt: stored('programs', 'winter').updatedAt, state: 'yields' },
    },
    {
      rule: 'a program without live days is deleted and not active',
      records: download(deleted('programDays', 'a'), deleted('programDays', 'b')),
      table: 'programs',
      row: {
        ...block,
        isActive: false,
        updatedAt: block.updatedAt + 1,
        deletedAt: block.updatedAt + 1,
      },
      mark: { editedAt: block.updatedAt, state: 'yields' },
    },
    {
      rule: 'a program with every live day ticked starts the next pass',
      records: download(deleted('programDays', 'b')),
      table: 'programs',
      row: {
        ...block,
        completedDayIds: [],
        currentDayIndex: 0,
        currentCycleIndex: block.currentCycleIndex + 1,
        updatedAt: block.updatedAt + 1,
      },
      mark: { editedAt: block.updatedAt, state: 'yields' },
    },
    {
      rule: 'of two active programs the one edited last stays active',
      records: download(...other({ updatedAt: block.updatedAt + 5 })),
      table: 'programs',
      row: { ...block, isActive: false, updatedAt: block.updatedAt + 1 },
      mark: { editedAt: block.updatedAt, state: 'yields' },
    },
    {
      rule: 'a program that sync dated later does not stay active over a later edit',
      records: download(
        ...other({ updatedAt: block.updatedAt + 5, editedAt: block.updatedAt - 1 }),
      ),
      table: 'programs',
      row: { ...other({})[0][1], isActive: false, updatedAt: block.updatedAt + 6 },
      mark: { editedAt: block.updatedAt - 1, state: 'yields' },
    },
    {
      rule: 'of two active programs edited at the same time the lower id stays active',
      records: download(...other({})),
      table: 'programs',
      row: { ...other({})[0][1], isActive: false, updatedAt: block.updatedAt + 1 },
      mark: { editedAt: block.updatedAt, state: 'yields' },
    },
    {
      rule: 'a preference that sync dated later is deleted for a later edit of the same exercise',
      records: download([
        'exerciseMeta',
        { ...fav, id: 'other', updatedAt: fav.updatedAt + 5, editedAt: fav.updatedAt - 1 },
      ]),
      table: 'exerciseMeta',
      row: { ...fav, id: 'other', updatedAt: fav.updatedAt + 6, deletedAt: fav.updatedAt + 6 },
      mark: { editedAt: fav.updatedAt - 1, state: 'yields' },
    },
    {
      rule: 'of two preferences for one exercise edited at the same time the lower id stays',
      records: download(['exerciseMeta', { ...fav, id: 'other' }]),
      table: 'exerciseMeta',
      row: { ...fav, id: 'other', updatedAt: fav.updatedAt + 1, deletedAt: fav.updatedAt + 1 },
      mark: { editedAt: fav.updatedAt, state: 'yields' },
    },
    {
      rule: 'a preference is deleted when a later one for the same exercise was deleted',
      records: download([
        'exerciseMeta',
        { ...fav, id: 'other', updatedAt: fav.updatedAt + 5, deletedAt: fav.updatedAt + 5 },
      ]),
      table: 'exerciseMeta',
      row: { ...fav, updatedAt: fav.updatedAt + 1, deletedAt: fav.updatedAt + 1 },
      mark: { editedAt: fav.updatedAt, state: 'yields' },
    },
  ])('$rule', ({ records, table, row, mark }) => {
    const { changed, marks } = mergeIntoPhone(records)

    expect(changed.find((change) => change.table === table && change.row.id === row.id)?.row).toEqual(row)
    expect(marks).toEqual(new Map([[markKey(table, row.id), mark]]))
  })

  it('an unchecked set edited after the finish stays', () => {
    const late = { ...unchecked, updatedAt: FINISH + 5 }

    const { changed, marks } = mergeIntoPhone(download(['sets', late]))

    expect(changed).toEqual([{ table: 'sets', row: late }])
    expect(marks.size).toBe(0)
  })
})
