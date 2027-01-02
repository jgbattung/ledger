import type {
  BodyMetric,
  CustomExercise,
  ExerciseMeta,
  Program,
  ProgramDay,
  ProgramExercise,
  Set as SetRecord,
  Settings,
  SyncStateRow,
  Workout,
  WorkoutExercise,
} from '@/db/types'

/** The synced records, as they are stored, compared and sent. Pure. */

export const SYNCED_TABLES = [
  'customExercises',
  'exerciseMeta',
  'settings',
  'bodyMetrics',
  'programs',
  'programDays',
  'programExercises',
  'workouts',
  'workoutExercises',
  'sets',
] as const

export type SyncedTable = (typeof SYNCED_TABLES)[number]

export type SyncedRows = {
  customExercises: CustomExercise
  exerciseMeta: ExerciseMeta
  settings: Settings
  bodyMetrics: BodyMetric
  programs: Program
  programDays: ProgramDay
  programExercises: ProgramExercise
  workouts: Workout
  workoutExercises: WorkoutExercise
  sets: SetRecord
}

export type SyncedRow = SyncedRows[SyncedTable]

export type SyncedTables = { [T in SyncedTable]: SyncedRows[T][] }

/** `data` is the wire form of a row, with `editedAt` added when sync moved it. */
export type Upload = {
  table_name: string
  schema_version: number
  data: Record<string, unknown>
}

/** A record as the account holds it. Unchecked until merged. */
export type StoredRecord = Upload & { seq: number }

/** What an outbox row says about a record, apart from naming it. */
export type Mark = Pick<SyncStateRow, 'editedAt' | 'state'>

export const markKey = (table: string, recordId: string) => `${table}/${recordId}`

export const isWaiting = (mark: Mark | undefined): mark is Mark =>
  mark !== undefined && mark.state !== 'sent'

/** The row without what stays on this phone: only settings have such fields. */
export function content(table: string, row: object): Record<string, unknown> {
  if (table !== 'settings') return row as Record<string, unknown>
  const { backup: _backup, sync: _sync, device: _device, ...shared } = row as Settings
  return shared
}

/** Postgres `jsonb` refuses NUL and half a surrogate pair. */
const clean = (text: string) => text.replace(/\p{Surrogate}/gu, '\uFFFD').replaceAll('\0', '')

export function toWire(table: string, row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(content(table, row)), (_key, value: unknown) =>
    typeof value === 'string' ? clean(value) : value,
  )
}

const sortKeys = (_key: string, value: unknown) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value

/** Equal values, whatever their key order. An absent key equals `undefined`. */
export const sameContent = (a: unknown, b: unknown) =>
  JSON.stringify(a, sortKeys) === JSON.stringify(b, sortKeys)

/**
 * A downloaded record's `data` as the row and its carried edit time, which is
 * never a field of a stored row. Null when the edit time is not a whole number
 * from 0 to below `updatedAt`.
 */
export function splitEditedAt(
  data: Record<string, unknown> | null,
): { row: Record<string, unknown>; editedAt?: number } | null {
  const { editedAt, ...row } = data ?? {}
  if (editedAt === undefined) return { row }
  const valid =
    Number.isSafeInteger(editedAt) &&
    (editedAt as number) >= 0 &&
    (editedAt as number) < (row.updatedAt as number)
  return valid ? { row, editedAt: editedAt as number } : null
}
