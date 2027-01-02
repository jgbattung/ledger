import { expect, it } from 'vitest'
import { batches } from '@/db/sync/batches'
import { markKey, SYNCED_TABLES, type SyncedTables } from '@/db/sync/records'
import { addCopy, LAUNCH_BACKUPS } from '@/test/launchBackups'

it('never splits the rows of one program or workout between uploads, and sends parents first', () => {
  const file = LAUNCH_BACKUPS.finished()
  addCopy(file, 'workoutExercises', 'e0', { id: 'e0b', orderIndex: 1 })
  addCopy(file, 'sets', 's0', { id: 's0b', workoutExerciseId: 'e0b' })
  const tables = file.tables as unknown as SyncedTables
  const marks = new Map(
    SYNCED_TABLES.flatMap((table) => tables[table].map((row) => [markKey(table, row.id), {}])),
  )

  const uploads = batches(tables, marks, 1, 4).map((batch) =>
    batch.map((record) => markKey(record.table_name, String(record.data.id))),
  )

  const withRow = (key: string) => uploads.find((batch) => batch.includes(key))
  expect(withRow('programs/block')).toEqual([
    'programs/block',
    'programDays/a',
    'programDays/b',
    'programExercises/p0',
    'programExercises/p1',
  ])
  expect(withRow('workouts/w0')).toEqual([
    'workouts/w0',
    'workoutExercises/e0',
    'workoutExercises/e0b',
    'sets/s0',
    'sets/s0b',
  ])
  expect(uploads.flat().sort()).toEqual([...marks.keys()].sort())
})
