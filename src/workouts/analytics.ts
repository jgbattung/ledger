import type { ExerciseHistoryByExercise, WorkoutSession } from '@/db/repos'
import { isCountedSet } from '@/workouts/model'

/**
 * Aggregations over finished sessions already read (`workouts.finishedSessions`).
 * Pure: no Dexie, no clock.
 */

/**
 * Counted history per exercise, groups ordered by the most recently finished
 * workout that trained them, entries newest first. An exercise that appears
 * twice in a workout has its sets joined in exercise order.
 */
export function historyByExerciseFrom(sessions: WorkoutSession[]): ExerciseHistoryByExercise[] {
  const groups = new Map<string, ExerciseHistoryByExercise>()
  const newestFirst = [...sessions].sort(
    (a, b) => (b.workout.finishedAt ?? 0) - (a.workout.finishedAt ?? 0),
  )
  for (const { workout, exercises } of newestFirst) {
    for (const { exercise, sets } of exercises) {
      const counted = sets.filter(isCountedSet)
      if (counted.length === 0) continue
      const { exerciseRef } = exercise
      const key = `${exerciseRef.source}:${exerciseRef.exerciseId}`
      const group = groups.get(key) ?? { exerciseRef, history: [] }
      const last = group.history.at(-1)
      if (last?.workout === workout) last.sets.push(...counted)
      else group.history.push({ workout, sets: counted })
      groups.set(key, group)
    }
  }
  return [...groups.values()]
}
