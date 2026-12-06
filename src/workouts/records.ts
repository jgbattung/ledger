import type { ExerciseHistoryEntry } from '@/db/repos'
import type { Set as SetRecord, Unit, Workout } from '@/db/types'
import { formatWeight, unitLabel } from '@/workouts/units'

/**
 * Per-exercise records from actual working sets only (REC-1, REC-2, PRD
 * 6.2). Nothing here is derived or estimated (ANA-0): the only arithmetic is
 * the weight x reps product that ranks the best set. Every value traces to
 * one logged set.
 */

export type RecordSource = { set: SetRecord; workout: Workout }

export type ExerciseRecords = {
  /** Greatest weight; tie: more reps, then earliest. */
  heaviest: RecordSource
  /** Greatest weight x reps; tie: more reps, then earliest. */
  bestSet: RecordSource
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
    bestSet: best((s) => s.set.weight * s.set.reps),
    repMaxes,
  }
}

/** One BW rule for every records surface: 0 kg reads "BW", never "0 kg". */
export function formatRecordWeight(kg: number, unit: Unit): { value: string; unit?: string } {
  if (kg === 0) return { value: 'BW' }
  return { value: formatWeight(kg, unit), unit: unitLabel(unit) }
}
