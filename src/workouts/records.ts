import type { ExerciseHistoryEntry, WorkoutSession } from '@/db/repos'
import type { ExerciseRef, Set as SetRecord, Unit, Workout } from '@/db/types'
import { refKey } from '@/exercises/listing'
import { e1rm } from '@/workouts/e1rm'
import { isCountedSet } from '@/workouts/model'
import { format, isSameYear } from 'date-fns'
import { formatWeight, unitLabel } from '@/workouts/units'

/**
 * Per-exercise records from actual working sets only (REC-1, REC-2, PRD
 * 6.2). Records and the rep-max grid are actual sets only (ANA-0): every
 * value traces to one logged set. e1RM exists only in the progression part
 * (topSetProgression, progressStatus) and only through `e1rm.ts`.
 */

export type RecordSource = { set: SetRecord; workout: Workout }

export type ExerciseRecords = {
  /** Greatest weight; tie: more reps, then earliest. */
  heaviest: RecordSource
  /** Index i is row r = i + 1: best weight lifted for at least r reps, or null. */
  repMaxes: (RecordSource | null)[]
}

export const REP_MAX_ROWS = 12

/**
 * The records so far with one later history entry added, or null while there is
 * still no qualifying set. The inputs are not changed.
 */
export function addToRecords(
  records: ExerciseRecords | null,
  { workout, sets }: ExerciseHistoryEntry,
): ExerciseRecords | null {
  let heaviest = records?.heaviest ?? null
  const repMaxes = records
    ? [...records.repMaxes]
    : Array<RecordSource | null>(REP_MAX_ROWS).fill(null)
  for (const set of sets) {
    if (!isCountedSet(set) || set.reps < 1) continue
    const source = { set, workout }
    // Strictly greater replaces, then more reps: the earliest set keeps a full tie.
    if (
      !heaviest ||
      set.weight > heaviest.set.weight ||
      (set.weight === heaviest.set.weight && set.reps > heaviest.set.reps)
    ) {
      heaviest = source
    }
    for (let r = 1; r <= REP_MAX_ROWS && r <= set.reps; r++) {
      const row = repMaxes[r - 1]
      if (!row || set.weight > row.set.weight) repMaxes[r - 1] = source
    }
  }
  return heaviest && { heaviest, repMaxes }
}

/**
 * The records of one exercise from its history (any order). Returns null when
 * no working, checked, non-deleted set with at least one rep exists. 0 kg
 * (bodyweight) sets qualify.
 */
export function computeRecords(history: ExerciseHistoryEntry[]): ExerciseRecords | null {
  // Stable: sets keep the repository's order (exercise occurrence, then set index).
  return [...history]
    .sort((a, b) => a.workout.startedAt - b.workout.startedAt)
    .reduce<ExerciseRecords | null>(addToRecords, null)
}

export type SessionTopSet = {
  workout: Workout
  /** First working set of the exercise in this session. */
  set: SetRecord
  e1rm: number | null
  /** Versus the previous session that has an e1RM; null for the first, or when e1rm is null. */
  change: number | null
  /** e1rm strictly greater than every earlier session's e1RM. */
  newBest: boolean
}

const isCounted = (set: SetRecord) => isCountedSet(set) && set.reps >= 1

/** The set that stands for an exercise in a session: the first counted one with a rep. */
export const firstCountedSet = (sets: SetRecord[]) => sets.find(isCounted)

/**
 * One entry per session (workout), oldest first: the first working set of the
 * exercise and its e1RM. A workout holding the exercise twice counts its
 * first entry only.
 */
export function topSetProgression(history: ExerciseHistoryEntry[]): SessionTopSet[] {
  const firstByWorkout = new Map<string, ExerciseHistoryEntry>()
  for (const entry of history) {
    if (!firstByWorkout.has(entry.workout.id)) firstByWorkout.set(entry.workout.id, entry)
  }
  const sessions: SessionTopSet[] = []
  let previous: number | null = null
  let best = -Infinity
  for (const { workout, sets } of [...firstByWorkout.values()].sort(
    (a, b) => a.workout.startedAt - b.workout.startedAt,
  )) {
    const set = firstCountedSet(sets)
    if (!set) continue
    const value = e1rm(set)
    sessions.push({
      workout,
      set,
      e1rm: value,
      change: value !== null && previous !== null ? value - previous : null,
      newBest: value !== null && value > best,
    })
    if (value !== null) {
      previous = value
      best = Math.max(best, value)
    }
  }
  return sessions
}

export type ProgressStatus = { kind: 'improving' | 'stalling'; best: SessionTopSet } | null

/**
 * Needs 4+ sessions with an e1RM. Stalling when none of the last 3 beats the
 * best e1RM before them; otherwise improving.
 */
export function progressStatus(sessions: SessionTopSet[]): ProgressStatus {
  const rated = sessions.filter((s) => s.e1rm !== null)
  if (rated.length < 4) return null
  let best = rated[0]
  for (const s of rated) if (s.e1rm! > best.e1rm!) best = s
  const before = Math.max(...rated.slice(0, -3).map((s) => s.e1rm!))
  const stalling = rated.slice(-3).every((s) => s.e1rm! <= before)
  return { kind: stalling ? 'stalling' : 'improving', best }
}

/** One BW rule for every records surface: 0 kg reads "BW", never "0 kg". */
export function formatRecordWeight(kg: number, unit: Unit): { value: string; unit?: string } {
  if (kg === 0) return { value: 'BW' }
  return { value: formatWeight(kg, unit), unit: unitLabel(unit) }
}

/** "28 Nov", with the year for a previous calendar year. */
export function formatRecordDate(timestamp: number): string {
  const date = new Date(timestamp)
  return format(date, isSameYear(date, new Date()) ? 'd MMM' : 'd MMM yyyy')
}

export type NewRecord =
  | { kind: 'heaviest'; current: RecordSource; previous: RecordSource }
  | { kind: 'repMax'; reps: number; current: RecordSource; previous: RecordSource }

/**
 * REC-3: the records `workout` set for one exercise. `history` is that
 * exercise's counted history (any order, may include later workouts). A record
 * strictly beats an existing best from workouts that started before this one;
 * a first session of the exercise and a previously empty rep-max row give no
 * record. A set that beats several rep-max rows is reported once, at its
 * highest row. Order: heaviest first, then rep maxes by ascending reps.
 */
export function newRecords(workout: Workout, history: ExerciseHistoryEntry[]): NewRecord[] {
  const before = computeRecords(history.filter((entry) => entry.workout.startedAt < workout.startedAt))
  const today = computeRecords(history.filter((entry) => entry.workout.id === workout.id))
  return compareRecords(before, today)
}

/** The records `today`'s sets set over the bests `before` them, in the order of `newRecords`. */
export function compareRecords(
  before: ExerciseRecords | null,
  today: ExerciseRecords | null,
): NewRecord[] {
  if (!before || !today) return []

  const records: NewRecord[] = []
  if (today.heaviest.set.weight > before.heaviest.set.weight) {
    records.push({ kind: 'heaviest', current: today.heaviest, previous: before.heaviest })
  }

  const bySet = new Map<string, { reps: number; current: RecordSource; previous: RecordSource }>()
  for (let r = 1; r <= REP_MAX_ROWS; r++) {
    const current = today.repMaxes[r - 1]
    const previous = before.repMaxes[r - 1]
    if (current && previous && current.set.weight > previous.set.weight) {
      bySet.set(current.set.id, { reps: r, current, previous })
    }
  }
  const repMaxes = [...bySet.values()].sort((a, b) => a.reps - b.reps)
  for (const row of repMaxes) records.push({ kind: 'repMax', ...row })
  return records
}

export type ExerciseNewRecords = { exerciseRef: ExerciseRef; records: NewRecord[] }

/**
 * The records of one workout per exercise, in workout order, from histories
 * keyed by `refKey`; an exercise without records is left out.
 */
export function workoutRecords(
  { workout, exercises }: WorkoutSession,
  histories: Map<string, ExerciseHistoryEntry[]>,
): ExerciseNewRecords[] {
  const refs = new Map(exercises.map(({ exercise }) => [refKey(exercise.exerciseRef), exercise.exerciseRef]))
  const groups: ExerciseNewRecords[] = []
  for (const [key, exerciseRef] of refs) {
    const records = newRecords(workout, histories.get(key) ?? [])
    if (records.length > 0) groups.push({ exerciseRef, records })
  }
  return groups
}
