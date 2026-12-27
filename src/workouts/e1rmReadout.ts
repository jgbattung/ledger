import type { ExerciseHistoryEntry } from '@/db/repos'
import type { Set as SetRecord, Unit } from '@/db/types'
import { e1rm } from '@/workouts/e1rm'
import { firstCountedSet, topSetProgression } from '@/workouts/records'
import { toDisplay } from '@/workouts/units'

/** What the in-workout e1RM readout shows (ANA-9). `e1rm` is in kg, `change` in the display unit. */
export type E1rmReadoutValue =
  | { kind: 'last' | 'first'; e1rm: number }
  | { kind: 'change'; e1rm: number; change: number }

/** The e1RM of the latest session that has one. */
export function lastSessionE1rm(history: ExerciseHistoryEntry[]): number | null {
  return topSetProgression(history).findLast((session) => session.e1rm !== null)?.e1rm ?? null
}

/**
 * Today's e1RM comes from the first counted set only: when that set has none,
 * the earlier session's value stays. Null when there is nothing to show.
 */
export function e1rmReadout(
  todaySets: SetRecord[],
  last: number | null,
  unit: Unit,
): E1rmReadoutValue | null {
  const first = firstCountedSet(todaySets)
  const today = first ? e1rm(first) : null
  if (today === null) return last === null ? null : { kind: 'last', e1rm: last }
  if (last === null) return { kind: 'first', e1rm: today }
  // `|| 0` turns -0 into 0.
  const change = Math.round(toDisplay(today - last, unit) * 10) / 10 || 0
  return { kind: 'change', e1rm: today, change }
}
