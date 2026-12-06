import type { ExerciseHistoryEntry } from '@/db/repos'
import type { Set as SetRecord, Unit, Workout } from '@/db/types'
import { e1rm } from '@/workouts/e1rm'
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
 * The records of one exercise from its history (any order). Returns null when
 * no working, checked, non-deleted set with at least one rep exists. 0 kg
 * (bodyweight) sets qualify.
 */
export function computeRecords(history: ExerciseHistoryEntry[]): ExerciseRecords | null {
  const sources: RecordSource[] = []
  for (const { workout, sets } of history) {
    for (const set of sets) {
      if (set.type !== 'working' || set.completedAt == null || set.deletedAt != null) continue
      if (set.reps < 1) continue
      sources.push({ set, workout })
    }
  }
  if (sources.length === 0) return null
  sources.sort(
    (a, b) => a.workout.startedAt - b.workout.startedAt || a.set.orderIndex - b.set.orderIndex,
  )

  // Strictly-greater replace on the key, then more reps: the earliest set keeps a full tie.
  const best = (score: (source: RecordSource) => number): RecordSource => {
    let top = sources[0]
    for (const source of sources) {
      const delta = score(source) - score(top)
      if (delta > 0 || (delta === 0 && source.set.reps > top.set.reps)) top = source
    }
    return top
  }

  const repMaxes: (RecordSource | null)[] = []
  for (let r = 1; r <= REP_MAX_ROWS; r++) {
    let row: RecordSource | null = null
    for (const source of sources) {
      if (source.set.reps >= r && (row === null || source.set.weight > row.set.weight)) row = source
    }
    repMaxes.push(row)
  }

  return {
    heaviest: best((s) => s.set.weight),
    repMaxes,
  }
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

const isCounted = (set: SetRecord) =>
  set.type === 'working' && set.completedAt != null && set.deletedAt == null && set.reps >= 1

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
    const set = sets.filter(isCounted).sort((a, b) => a.orderIndex - b.orderIndex)[0]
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
