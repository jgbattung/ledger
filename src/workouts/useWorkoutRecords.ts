import { useEffect, useState } from 'react'
import { workouts } from '@/db/repos'
import type { WorkoutSession } from '@/db/repos'
import type { ExerciseRef } from '@/db/types'
import { refKey } from '@/exercises/listing'
import { newRecords, type NewRecord } from '@/workouts/records'

export type ExerciseNewRecords = { exerciseRef: ExerciseRef; records: NewRecord[] }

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
    const refs = new Map<string, ExerciseRef>()
    for (const { exercise } of session.exercises) {
      if (!refs.has(refKey(exercise.exerciseRef))) refs.set(refKey(exercise.exerciseRef), exercise.exerciseRef)
    }
    void workouts.historyForExercises([...refs.values()]).then((groups) => {
      if (cancelled) return
      const historyByKey = new Map(groups.map((group) => [refKey(group.exerciseRef), group.history]))
      const withRecords: ExerciseNewRecords[] = []
      for (const [key, exerciseRef] of refs) {
        const records = newRecords(session.workout, historyByKey.get(key) ?? [])
        if (records.length > 0) withRecords.push({ exerciseRef, records })
      }
      setResult({ session, groups: withRecords })
    })
    return () => {
      cancelled = true
    }
  }, [session])

  return result && result.session === session ? result.groups : null
}
