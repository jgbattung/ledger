import { format } from 'date-fns'
import { APP_NAME } from '@/config/app'
import type { WorkoutSession } from '@/db/repos/workouts'
import type { ExerciseRef } from '@/db/types'

const COLUMNS = [
  'date',
  'workout',
  'program',
  'exercise',
  'set_number',
  'type',
  'weight_kg',
  'reps',
  'rir',
  'rir_plus',
  'partial_reps',
  'left_weight_kg',
  'left_reps',
  'left_partial_reps',
  'right_weight_kg',
  'right_reps',
  'right_partial_reps',
]

type Value = string | number | boolean | undefined

/** RFC 4180; an absent value is an empty field. */
const field = (value: Value) => {
  const text = value === undefined ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

const line = (values: Value[]) => `${values.map(field).join(',')}\r\n`

/**
 * One row per completed set, warm-ups before working sets, in the order the
 * sessions are given. Weights are the stored kg, unrounded.
 */
export function buildSetsCsv(
  sessions: WorkoutSession[],
  nameOf: (ref: ExerciseRef) => string,
): string {
  let csv = line(COLUMNS)
  for (const { workout, exercises } of sessions) {
    const date = format(workout.startedAt, 'yyyy-MM-dd')
    for (const { exercise, sets, warmups } of exercises) {
      const name = nameOf(exercise.exerciseRef)
      for (const rows of [warmups, sets]) {
        // Numbered by position: `orderIndex` has gaps after a removal.
        const completed = rows.filter((set) => set.completedAt != null)
        for (const [index, set] of completed.entries()) {
          const sides = set.unilateral
          csv += line([
            date,
            workout.name,
            workout.programName,
            name,
            index + 1,
            set.type,
            set.weight,
            set.reps,
            set.rir,
            set.rirIsPlus,
            set.partialReps,
            sides?.leftWeight,
            sides?.leftReps,
            sides?.leftPartialReps,
            sides?.rightWeight,
            sides?.rightReps,
            sides?.rightPartialReps,
          ])
        }
      }
    }
  }
  return csv
}

export function setsCsvFilename(exportedAt: number): string {
  return `${APP_NAME.toLowerCase()}-sets-${format(exportedAt, 'yyyy-MM-dd')}.csv`
}
