import {
  isWaiting,
  markKey,
  SYNCED_TABLES,
  toWire,
  type Mark,
  type SyncedTables,
  type Upload,
} from '@/db/sync/records'

/** Waiting records, grouped into uploads. Pure. */

const MAX_RECORDS = 500

/**
 * The waiting rows of one program or one workout are never split, parents
 * first, so that no device downloads a child before its parent. Single records
 * come first, then programs, then workouts, which is the order of the tables.
 * Only such a group can make a batch longer than `max`.
 */
export function batches(
  tables: SyncedTables,
  marks: ReadonlyMap<string, Mark>,
  schemaVersion: number,
  max = MAX_RECORDS,
): Upload[][] {
  const programOfDay = new Map(tables.programDays.map((day) => [day.id, day.programId]))
  const workoutOfExercise = new Map(tables.workoutExercises.map((e) => [e.id, e.workoutId]))

  const groups = new Map<string, Upload[]>()
  const add = (group: string, table: string, row: { id: string }) => {
    const mark = marks.get(markKey(table, row.id))
    if (!isWaiting(mark)) return
    const records = groups.get(group) ?? []
    groups.set(group, records)
    records.push({
      table_name: table,
      schema_version: schemaVersion,
      data: {
        ...toWire(table, row),
        ...(mark.editedAt !== undefined && { editedAt: mark.editedAt }),
      },
    })
  }

  for (const table of SYNCED_TABLES) {
    if (table === 'programs') {
      for (const row of tables[table]) add(`program/${row.id}`, table, row)
    } else if (table === 'programDays') {
      for (const row of tables[table]) add(`program/${row.programId}`, table, row)
    } else if (table === 'programExercises') {
      for (const row of tables[table]) {
        add(`program/${programOfDay.get(row.programDayId)}`, table, row)
      }
    } else if (table === 'workouts') {
      for (const row of tables[table]) add(`workout/${row.id}`, table, row)
    } else if (table === 'workoutExercises') {
      for (const row of tables[table]) add(`workout/${row.workoutId}`, table, row)
    } else if (table === 'sets') {
      for (const row of tables[table]) {
        add(`workout/${workoutOfExercise.get(row.workoutExerciseId)}`, table, row)
      }
    } else {
      for (const row of tables[table]) add(markKey(table, row.id), table, row)
    }
  }

  const uploads: Upload[][] = []
  let current: Upload[] = []
  for (const records of groups.values()) {
    if (current.length > 0 && current.length + records.length > max) {
      uploads.push(current)
      current = []
    }
    current.push(...records)
  }
  if (current.length > 0) uploads.push(current)
  return uploads
}
