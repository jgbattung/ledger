import type { Equipment, Mechanic, Muscle } from '@/exercises/types'
import { TARGET_LIMITS } from '@/programs/limits'
import { REPS_MAX_LENGTH } from '@/workouts/model'
import type {
  BodyMetric,
  CustomExercise,
  ExerciseMeta,
  ExerciseRef,
  Photo,
  Program,
  ProgramDay,
  ProgramExercise,
  Set as SetRecord,
  Settings,
  TargetsSnapshot,
  WidgetConfig,
  Workout,
  WorkoutExercise,
} from '@/db/types'

/**
 * What a v1 backup may hold, table by table and then across rows. Pure and
 * synchronous, so the restore can run it again inside its transaction.
 */

type Check = (value: unknown) => boolean
type Optional = { optional: Check }

/**
 * One entry per field of `T`, so a field added to, removed from or made
 * optional on a record type fails the type check until its map follows.
 */
type Fields<T> = {
  [K in keyof Required<T>]: Record<never, never> extends Pick<T, K> ? Optional : Check
}

const optional = (check: Check): Optional => ({ optional: check })

/** A plain record: a Blob has no keys of its own and would pass as an empty one. */
const isObject = (value: unknown): value is Record<string, unknown> =>
  Object.prototype.toString.call(value) === '[object Object]'

/** An object with every required field, valid optional ones and nothing else. */
function object<T>(fields: Fields<T>): Check {
  const entries = Object.entries(fields as Record<string, Check | Optional>)
  return (value) =>
    isObject(value) &&
    Object.keys(value).every((key) => Object.hasOwn(fields, key)) &&
    entries.every(([key, field]) =>
      typeof field === 'function'
        ? field(value[key])
        : value[key] === undefined || field.optional(value[key]),
    )
}

const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check)

/** A string union, listed as keys so a new member fails the type check. */
const choice =
  <T extends string>(choices: Record<T, true>): Check =>
  (value) =>
    typeof value === 'string' && Object.hasOwn(choices, value)

const int =
  (min: number, max: number): Check =>
  (value) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max

const within = ({ min, max }: { min: number; max: number }) => int(min, max)
const orNull =
  (check: Check): Check =>
  (value) =>
    value === null || check(value)

const string: Check = (value) => typeof value === 'string'
const boolean: Check = (value) => typeof value === 'boolean'
const blob: Check = (value) => value instanceof Blob
// Ids go into route paths as they are; the app only creates UUIDs and catalog slugs.
const id: Check = (value) => typeof value === 'string' && /^[\w-]+$/.test(value)
/** Weights and body measures: fractions allowed. */
const measure: Check = (value) => Number.isFinite(value) && (value as number) >= 0

/** Up to the last valid `Date`. */
export const time = int(0, 8.64e15) as (value: unknown) => value is number
const index = int(0, Number.MAX_SAFE_INTEGER)
/** As many digits as the set pad takes. */
const loggedReps = int(0, 10 ** REPS_MAX_LENGTH - 1)
const loggedRir = int(0, 6)

const muscle = choice<Muscle>({
  chest: true, lats: true, 'upper back': true, 'lower back': true, traps: true,
  'front delts': true, 'side delts': true, 'rear delts': true, biceps: true, triceps: true,
  forearms: true, abs: true, obliques: true, quads: true, hamstrings: true, glutes: true,
  adductors: true, abductors: true, calves: true,
})
const equipment = choice<Equipment>({
  barbell: true, dumbbell: true, cable: true, machine: true, 'smith machine': true,
  bodyweight: true, band: true, kettlebell: true, 'ez bar': true, other: true,
})
const source = choice<ExerciseRef['source']>({ db: true, custom: true })
const unit = choice<Settings['unit']>({ kg: true, lb: true })

const exerciseRef = object<ExerciseRef>({ source, exerciseId: id })

const record = { id, createdAt: time, updatedAt: time, deletedAt: orNull(time) }

const targets = {
  workingSets: optional(within(TARGET_LIMITS.sets)),
  repMin: optional(within(TARGET_LIMITS.reps)),
  repMax: optional(within(TARGET_LIMITS.reps)),
  rirTarget: optional(within(TARGET_LIMITS.rir)),
  restSeconds: optional(within(TARGET_LIMITS.rest)),
  warmupSetCount: optional(within(TARGET_LIMITS.warmups)),
  notes: optional(string),
}

type ExerciseWidget = Extract<WidgetConfig, { type: 'exercise' }>
type PlainWidget = Exclude<WidgetConfig, ExerciseWidget>

const exerciseWidget = object<ExerciseWidget>({
  type: choice<ExerciseWidget['type']>({ exercise: true }),
  exerciseRef,
})
const plainWidget = object<PlainWidget>({
  type: choice<PlainWidget['type']>({
    consistency: true, volume: true, records: true, muscles: true, recent: true, bodyweight: true,
  }),
})
const widget: Check = (value) => exerciseWidget(value) || plainWidget(value)

/** The settings fields an account shares between devices. */
const settingsFields: Fields<Omit<Settings, 'device' | 'backup' | 'sync'>> = {
  ...record,
  id: (value) => value === 'settings',
  defaultRir: within(TARGET_LIMITS.rir),
  defaultRestSeconds: within(TARGET_LIMITS.rest),
  defaultWarmupSetCount: within(TARGET_LIMITS.warmups),
  unit,
  theme: choice<Settings['theme']>({ light: true, dark: true, system: true }),
  weekStartsOn: choice<Settings['weekStartsOn']>({ mon: true, sun: true }),
  dashboardWidgets: listOf(widget),
  dashboardCustomizedAt: optional(time),
}

const ROWS: Record<string, Check> = {
  customExercises: object<CustomExercise>({
    ...record,
    name: string,
    primaryMuscles: listOf(muscle),
    secondaryMuscles: listOf(muscle),
    equipmentTag: optional(equipment),
    mechanic: optional(choice<Mechanic>({ compound: true, isolation: true })),
    notes: optional(string),
    unilateral: optional(boolean),
  }),
  exerciseMeta: object<ExerciseMeta>({
    ...record,
    source,
    exerciseId: id,
    isFavorite: boolean,
    lastUsed: optional(
      object<NonNullable<ExerciseMeta['lastUsed']>>({
        weight: measure,
        reps: loggedReps,
        unit,
        at: time,
      }),
    ),
  }),
  programs: object<Program>({
    ...record,
    name: string,
    notes: optional(string),
    isActive: boolean,
    isArchived: boolean,
    currentDayIndex: index,
    completedDayIds: optional(listOf(id)),
    currentCycleIndex: index,
    targetCycleCount: optional(within(TARGET_LIMITS.cycles)),
  }),
  programDays: object<ProgramDay>({
    ...record,
    programId: id,
    orderIndex: index,
    name: string,
    isRestDay: optional(boolean),
    notes: optional(string),
  }),
  programExercises: object<ProgramExercise>({
    ...record,
    ...targets,
    programDayId: id,
    orderIndex: index,
    exerciseRef,
  }),
  workouts: object<Workout>({
    ...record,
    programId: optional(id),
    programDayId: optional(id),
    name: string,
    startedAt: time,
    finishedAt: optional(time),
    status: choice<Workout['status']>({ in_progress: true, finished: true, discarded: true }),
    notes: optional(string),
    cycleIndexAtTime: optional(index),
    programName: optional(string),
    pausedAt: optional(orNull(time)),
    pausedMs: optional(index),
  }),
  workoutExercises: object<WorkoutExercise>({
    ...record,
    workoutId: id,
    orderIndex: index,
    exerciseRef,
    notes: optional(string),
    targetsSnapshot: optional(object<TargetsSnapshot>(targets)),
    swappedFrom: optional(exerciseRef),
  }),
  sets: object<SetRecord>({
    ...record,
    workoutExerciseId: id,
    orderIndex: index,
    type: choice<SetRecord['type']>({ warmup: true, working: true }),
    weight: measure,
    reps: loggedReps,
    rir: loggedRir,
    rirIsPlus: boolean,
    partialReps: optional(loggedReps),
    unilateral: optional(
      object<NonNullable<SetRecord['unilateral']>>({
        leftWeight: measure,
        leftReps: loggedReps,
        rightWeight: measure,
        rightReps: loggedReps,
        leftPartialReps: optional(loggedReps),
        rightPartialReps: optional(loggedReps),
      }),
    ),
    completedAt: optional(time),
  }),
  bodyMetrics: object<BodyMetric>({
    ...record,
    type: choice<BodyMetric['type']>({ bodyweight: true, custom: true }),
    customName: optional(string),
    value: measure,
    measuredAt: time,
  }),
  photos: object<Photo>({
    ...record,
    pose: choice<Photo['pose']>({ front: true, side: true, back: true }),
    takenAt: time,
    blob,
    thumbnailBlob: optional(blob),
  }),
  // Without `device`: the local revision never comes from a file.
  settings: object<Omit<Settings, 'device'>>({
    ...settingsFields,
    backup: object<Settings['backup']>({
      lastExportAt: optional(time),
      reminderSnoozedUntil: optional(time),
    }),
    sync: object<Settings['sync']>({
      autoSyncEnabled: boolean,
      lastSyncedAt: optional(time),
      lastPulledAt: (value) => isObject(value) && Object.values(value).every(time),
    }),
  }),
}

const sharedSettingsRow = object<Omit<Settings, 'device' | 'backup' | 'sync'>>(settingsFields)

/**
 * One record as sync carries it: settings without `backup`, `sync` and
 * `device`, which stay on the phone. Photos are not synced.
 */
export function syncedRowIsValid(table: string, row: unknown): boolean {
  if (table === 'settings') return sharedSettingsRow(row)
  return table !== 'photos' && Object.hasOwn(ROWS, table) && ROWS[table](row)
}

/** Child table, the field naming its parent, and the parent table. */
const PARENTS = [
  ['programDays', 'programId', 'programs'],
  ['programExercises', 'programDayId', 'programDays'],
  ['workoutExercises', 'workoutId', 'workouts'],
  ['sets', 'workoutExerciseId', 'workoutExercises'],
] as const

type Rows = {
  programs: Program[]
  programDays: ProgramDay[]
  programExercises: ProgramExercise[]
  workouts: Workout[]
  workoutExercises: WorkoutExercise[]
  sets: SetRecord[]
}

const live = <T extends { deletedAt: number | null }>(rows: T[] = []) =>
  rows.filter((row) => row.deletedAt == null)

/** Every child row names a row of its parent table, deleted or not. */
function parentsExist(tables: Record<string, unknown[]>, tableNames: string[]): boolean {
  return PARENTS.every(([child, key, parent]) => {
    if (!tableNames.includes(child) || !tableNames.includes(parent)) return true
    const ids = new Set((tables[parent] as { id: string }[]).map((row) => row.id))
    return (tables[child] as Record<string, unknown>[]).every((row) => ids.has(row[key] as string))
  })
}

const rangesAreOrdered = (targetRows: TargetsSnapshot[]) =>
  targetRows.every(
    ({ repMin, repMax }) => repMin === undefined || repMax === undefined || repMin <= repMax,
  )

/** The rules the app relies on and no single row can show. */
function rowsAgree(rows: Partial<Rows>): boolean {
  const { programs, programDays, programExercises = [], workouts, workoutExercises, sets } = rows

  const snapshots = (workoutExercises ?? []).flatMap((row) => row.targetsSnapshot ?? [])
  if (!rangesAreOrdered(programExercises) || !rangesAreOrdered(snapshots)) return false

  // PROG-10: one active program at most, archived or not.
  if (live(programs).filter((program) => program.isActive).length > 1) return false
  if (live(workouts).filter((workout) => workout.status === 'in_progress').length > 1) return false

  // Without a finish time a duration runs on; with one a resumed clock stands still.
  const timed = (workouts ?? []).every((workout) => {
    if (workout.status === 'finished') return workout.finishedAt !== undefined
    return workout.status !== 'in_progress' || workout.finishedAt === undefined
  })
  if (!timed) return false

  // A parent that lost every child: it would resume empty or break the dashboard.
  if (programs && programDays) {
    const withDays = new Set(live(programDays).map((day) => day.programId))
    if (!live(programs).every((program) => withDays.has(program.id))) return false
    // The app empties the list when a pass completes, so a full one would never clear.
    const passIsFull = live(programs).some((program) => {
      const done = new Set(program.completedDayIds)
      return live(programDays)
        .filter((day) => day.programId === program.id)
        .every((day) => done.has(day.id))
    })
    if (passIsFull) return false
  }
  if (workouts && workoutExercises) {
    const withExercises = new Set(live(workoutExercises).map((row) => row.workoutId))
    if (!live(workouts).every((workout) => withExercises.has(workout.id))) return false
  }

  // A start writes both ids, and a day never changes program: anything else would
  // finish without crediting the day.
  if (programs && programDays && workouts) {
    const ownerOfDay = new Map(programDays.map((day) => [day.id, day.programId]))
    const owned = workouts.every(({ programId, programDayId }) => {
      if (programId === undefined || programDayId === undefined) return programId === programDayId
      const owner = ownerOfDay.get(programDayId)
      return owner === undefined || owner === programId
    })
    if (!owned) return false
  }

  // A start stamps the current cycle, which only goes up: a later stamp would drop
  // the workout from its program's totals.
  if (programs && workouts) {
    const cycleOf = new Map(programs.map((program) => [program.id, program.currentCycleIndex]))
    const ahead = workouts.some(({ programId = '', cycleIndexAtTime = 0 }) => {
      return cycleIndexAtTime > (cycleOf.get(programId) ?? Infinity)
    })
    if (ahead) return false
  }

  // Finishing drops unchecked sets, so one last written before the finish lost
  // its check. A later write is a genuine late edit from another tab.
  const finishedAt = new Map(
    live(workouts)
      .filter((workout) => workout.status === 'finished')
      .map((workout) => [workout.id, workout.finishedAt!]),
  )
  const finishOfExercise = new Map(
    live(workoutExercises).map((row) => [row.id, finishedAt.get(row.workoutId)]),
  )
  return live(sets).every((set) => {
    const finish = finishOfExercise.get(set.workoutExerciseId)
    return finish === undefined || set.completedAt !== undefined || set.updatedAt >= finish
  })
}

/** True when every row, id and relationship could have come from the app. */
export function tablesAreValid(tables: Record<string, unknown[]>, tableNames: string[]): boolean {
  const rowsAreValid = tableNames.every((name) => {
    const rows = tables[name]
    const check = ROWS[name]
    return (
      check !== undefined &&
      Array.isArray(rows) &&
      rows.every(check) &&
      new Set(rows.map((row) => (row as { id: string }).id)).size === rows.length
    )
  })
  if (!rowsAreValid) return false
  if (tableNames.includes('settings') && tables.settings.length !== 1) return false

  return parentsExist(tables, tableNames) && rowsAgree(tables as Partial<Rows>)
}
