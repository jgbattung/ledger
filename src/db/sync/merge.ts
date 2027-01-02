import { syncedRowIsValid, tablesAreValid } from '@/db/backup/validateTables'
import {
  content,
  isWaiting,
  markKey,
  sameContent,
  splitEditedAt,
  SYNCED_TABLES,
  toWire,
  type Mark,
  type StoredRecord,
  type SyncedRows,
  type SyncedTable,
  type SyncedTables,
} from '@/db/sync/records'
import { normalizePass } from '@/programs/model'

/**
 * Downloaded records into the device's rows, then the repairs that keep the
 * result inside the app's rules. Pure: nothing is read or stored here.
 */

export type SyncStopReason = 'workout-open' | 'replaced' | 'update-needed' | 'invalid'

export class SyncStopped extends Error {
  readonly reason: SyncStopReason

  constructor(reason: SyncStopReason) {
    super(`Sync stopped: ${reason}`)
    this.reason = reason
  }
}

export type ChangedRow = { table: SyncedTable; row: SyncedRows[SyncedTable] }

type Incoming = { table: SyncedTable; row: SyncedRows[SyncedTable]; editedAt?: number; seq: number }

/** Every record, checked. One bad record refuses them all. */
function checkRecords(records: StoredRecord[], schemaVersion: number): Incoming[] {
  return records.map((record) => {
    const table = record.table_name as SyncedTable
    const split = splitEditedAt(record.data)
    if (
      !(record.schema_version <= schemaVersion) ||
      !SYNCED_TABLES.includes(table) ||
      !split ||
      !syncedRowIsValid(table, split.row)
    ) {
      throw new SyncStopped('update-needed')
    }
    const row = split.row as unknown as SyncedRows[SyncedTable]
    if ('status' in row && row.status === 'in_progress' && row.deletedAt === null) {
      throw new SyncStopped('update-needed')
    }
    return { table, row, editedAt: split.editedAt, seq: record.seq }
  })
}

export function merge(
  tables: SyncedTables,
  deviceMarks: ReadonlyMap<string, Mark>,
  records: StoredRecord[],
  schemaVersion: number,
) {
  const incoming = checkRecords(records, schemaVersion)
  const marks = new Map(deviceMarks)
  const rows = Object.fromEntries(
    SYNCED_TABLES.map((table) => [table, new Map(tables[table].map((row) => [row.id, row]))]),
  ) as { [T in SyncedTable]: Map<string, SyncedRows[T]> }
  const changed = new Map<string, ChangedRow>()

  const put = <T extends SyncedTable>(table: T, row: SyncedRows[T]) => {
    ;(rows[table] as Map<string, SyncedRows[T]>).set(row.id, row)
    changed.set(markKey(table, row.id), { table, row })
  }
  const editTime = (table: SyncedTable, row: { id: string; updatedAt: number }) =>
    marks.get(markKey(table, row.id))?.editedAt ?? row.updatedAt

  const newest = new Map<string, Incoming>()
  for (const record of incoming) {
    const key = markKey(record.table, record.row.id)
    const other = newest.get(key)
    if (!other || other.seq < record.seq) newest.set(key, record)
  }

  for (const [key, { table, row: remote, editedAt }] of newest) {
    const local = rows[table].get(remote.id)
    const mark = marks.get(key)
    if (local && isWaiting(mark)) {
      const localEdit = editTime(table, local)
      const remoteEdit = editedAt ?? remote.updatedAt
      const delivered = localEdit === remoteEdit && sameContent(toWire(table, local), remote)
      const localWins =
        !delivered &&
        (localEdit > remoteEdit ||
          (localEdit === remoteEdit && (!mark.state || local.updatedAt > remote.updatedAt)))
      if (localWins) {
        // The server takes only a later `updatedAt`.
        if (local.updatedAt <= remote.updatedAt) {
          marks.set(key, { ...mark, editedAt: localEdit })
          put(table, { ...local, updatedAt: remote.updatedAt + 1 })
        }
        continue
      }
    }
    if (!local || !sameContent(content(table, local), remote)) {
      // Content leaves out only the settings fields that stay on this phone.
      put(table, table === 'settings' && local ? withDeviceFields(local, remote) : remote)
    }
    if (editedAt === undefined) marks.delete(key)
    else marks.set(key, { editedAt, state: 'sent' })
  }

  for (const key of marks.keys()) {
    const [table, id] = key.split('/')
    if (table !== 'photos' && !rows[table as SyncedTable]?.has(id)) marks.delete(key)
  }

  repair(rows, marks, editTime, put)

  const merged = Object.fromEntries(
    SYNCED_TABLES.map((table) => [table, [...rows[table].values()]]),
  ) as SyncedTables
  const checked = {
    ...merged,
    settings: merged.settings.map(({ device: _device, ...row }) => row),
  }
  if (!tablesAreValid(checked, [...SYNCED_TABLES])) throw new SyncStopped('invalid')

  return { tables: merged, changed: [...changed.values()], marks }
}

function withDeviceFields(local: object, remote: object) {
  const { backup, sync, device } = local as SyncedRows['settings']
  return { ...remote, backup, sync, ...(device && { device }) } as SyncedRows['settings']
}

function repair(
  rows: { [T in SyncedTable]: Map<string, SyncedRows[T]> },
  marks: Map<string, Mark>,
  editTime: (table: SyncedTable, row: { id: string; updatedAt: number }) => number,
  put: <T extends SyncedTable>(table: T, row: SyncedRows[T]) => void,
) {
  /**
   * The time a repair moves a row to, at most 1 ms past the version the account
   * is known to have, so its upload cannot replace one this device has not seen.
   */
  const stamp = (table: SyncedTable, row: { id: string; updatedAt: number }) => {
    const key = markKey(table, row.id)
    const mark = marks.get(key)
    if (isWaiting(mark) && mark.editedAt !== undefined) return row.updatedAt
    const holdsEdit = isWaiting(mark) && !mark.state
    marks.set(key, { editedAt: editTime(table, row), ...(!holdsEdit && { state: 'yields' }) })
    return row.updatedAt + 1
  }
  const remove = <T extends SyncedTable>(table: T, row: SyncedRows[T]) => {
    const at = stamp(table, row)
    put(table, { ...row, updatedAt: at, deletedAt: at })
  }
  const live = <T extends SyncedTable>(table: T) =>
    [...(rows[table] as Map<string, SyncedRows[T]>).values()].filter((row) => row.deletedAt == null)

  const workouts = live('workouts')
  const exercises = live('workoutExercises')

  // Finishing drops unchecked sets. By edit time: a backup holds that one.
  const finishedAt = new Map(
    workouts
      .filter((workout) => workout.status === 'finished')
      .map((workout) => [workout.id, workout.finishedAt]),
  )
  const finishOfExercise = new Map(exercises.map((e) => [e.id, finishedAt.get(e.workoutId)]))
  for (const set of live('sets')) {
    const finish = finishOfExercise.get(set.workoutExerciseId)
    if (finish !== undefined && set.completedAt === undefined && editTime('sets', set) < finish) {
      remove('sets', set)
    }
  }

  const withExercises = new Set(exercises.map((exercise) => exercise.workoutId))
  for (const workout of workouts) {
    if (!withExercises.has(workout.id)) remove('workouts', workout)
  }

  const daysOf = new Map<string, string[]>()
  for (const day of live('programDays')) {
    daysOf.set(day.programId, [...(daysOf.get(day.programId) ?? []), day.id])
  }
  const cycleReached = new Map<string, number>()
  for (const { programId, cycleIndexAtTime = 0 } of rows.workouts.values()) {
    if (programId === undefined) continue
    cycleReached.set(programId, Math.max(cycleReached.get(programId) ?? 0, cycleIndexAtTime))
  }
  const [active] = live('programs')
    .filter((program) => program.isActive && daysOf.has(program.id))
    .sort((a, b) => editTime('programs', b) - editTime('programs', a) || (a.id < b.id ? -1 : 1))

  // Deleted programs too: the check covers their cycle.
  for (const program of [...rows.programs.values()]) {
    const patch: Partial<SyncedRows['programs']> = {}
    const cycle = Math.max(program.currentCycleIndex, cycleReached.get(program.id) ?? 0)
    if (cycle !== program.currentCycleIndex) patch.currentCycleIndex = cycle
    let deleted = false
    if (program.deletedAt == null) {
      const days = daysOf.get(program.id)
      if (!days) {
        deleted = true
        patch.isActive = false
      } else {
        if (normalizePass(days, program.completedDayIds ?? []).passCompleted) {
          patch.completedDayIds = []
          patch.currentDayIndex = 0
          patch.currentCycleIndex = cycle + 1
        }
        if (program.isActive && program !== active) patch.isActive = false
      }
    }
    if (!deleted && Object.keys(patch).length === 0) continue
    const at = stamp('programs', program)
    put('programs', { ...program, ...patch, updatedAt: at, ...(deleted && { deletedAt: at }) })
  }

  // One preference row per exercise. Deleted rows count too: a later deletion wins.
  const latestMeta = new Map<string, SyncedRows['exerciseMeta']>()
  const refOf = (row: SyncedRows['exerciseMeta']) => `${row.source}/${row.exerciseId}`
  for (const row of rows.exerciseMeta.values()) {
    const other = latestMeta.get(refOf(row))
    const later = other ? editTime('exerciseMeta', row) - editTime('exerciseMeta', other) : 1
    if (later > 0 || (later === 0 && row.id < other!.id)) latestMeta.set(refOf(row), row)
  }
  for (const row of live('exerciseMeta')) {
    if (latestMeta.get(refOf(row)) !== row) remove('exerciseMeta', row)
  }
}
