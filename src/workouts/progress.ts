import type { ExerciseHistoryEntry } from '@/db/repos'
import type { Set as SetRecord } from '@/db/types'
import { topSetProgression, type SessionTopSet } from '@/workouts/records'

/** Chart series of one exercise (ANA-7), in kg. Sets arrive already counted from `historyForExercise`. */
export type ProgressSession = SessionTopSet & {
  sets: SetRecord[]
  /** Sum of weight × reps. */
  volumeKg: number
  totalReps: number
}

/** `topSetProgression` with each session's sets and totals, oldest first. */
export function progressSessions(history: ExerciseHistoryEntry[]): ProgressSession[] {
  const setsByWorkout = new Map(history.map((entry) => [entry.workout.id, entry.sets]))
  return topSetProgression(history).map((session) => {
    const sets = setsByWorkout.get(session.workout.id)!
    return {
      ...session,
      sets,
      volumeKg: sets.reduce((sum, set) => sum + set.weight * set.reps, 0),
      totalReps: sets.reduce((sum, set) => sum + set.reps, 0),
    }
  })
}

/** Every set in the history is 0 kg. */
export function isBodyweight(sessions: ProgressSession[]): boolean {
  return sessions.every((session) => session.sets.every((set) => set.weight === 0))
}

export type E1rmPoint = ProgressSession & {
  e1rm: number
  first: boolean
  /** The earliest session with the highest e1RM. */
  best: boolean
  latest: boolean
}

/** The sessions that have an e1RM, with the first, best and latest marked. */
export function e1rmSeries(sessions: ProgressSession[]): E1rmPoint[] {
  const rated = sessions.filter((s): s is ProgressSession & { e1rm: number } => s.e1rm !== null)
  const max = Math.max(...rated.map((s) => s.e1rm))
  const best = rated.findIndex((s) => s.e1rm === max)
  return rated.map((session, index) => ({
    ...session,
    first: index === 0,
    best: index === best,
    latest: index === rated.length - 1,
  }))
}

export type SetPoint = {
  /** Session date. */
  at: number
  set: SetRecord
  /** 1-based, within the session. */
  number: number
  isTop: boolean
}

/** One point per counted set, oldest session first. */
export function setPoints(sessions: ProgressSession[]): SetPoint[] {
  return sessions.flatMap(({ workout, set: top, sets }) =>
    sets.map((set, index) => ({ at: workout.startedAt, set, number: index + 1, isTop: set.id === top.id })),
  )
}
