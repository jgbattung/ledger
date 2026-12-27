import { useEffect, useState } from 'react'
import { workouts } from '@/db/repos'
import type { WorkoutSession } from '@/db/repos'
import { refKey } from '@/exercises/listing'
import { workoutRecords, type ExerciseNewRecords } from '@/workouts/records'

/**
 * REC-3: the records a workout set, per exercise in workout order, derived on
 * read. Null while loading or without a session. Shared by the summary and the
 * share card.
 */
export function useWorkoutRecords(session: WorkoutSession | null): ExerciseNewRecords[] | null {
  const [result, setResult] = useState<{ session: WorkoutSession; groups: ExerciseNewRecords[] } | null>(null)

  useEffect(() => {
    if (!session) {
      setResult(null)
      return
    }
    let cancelled = false
    const refs = session.exercises.map(({ exercise }) => exercise.exerciseRef)
    void workouts.historyForExercises(refs).then((groups) => {
      if (cancelled) return
      const historyByKey = new Map(groups.map((group) => [refKey(group.exerciseRef), group.history]))
      setResult({ session, groups: workoutRecords(session, historyByKey) })
    })
    return () => {
      cancelled = true
    }
  }, [session])

  return result && result.session === session ? result.groups : null
}
