import { format } from 'date-fns'
import type { WorkoutSession } from '@/db/repos'
import type { Program } from '@/db/types'
import { normalize } from '@/exercises/filtering'
import { exerciseName } from '@/programs/model'

/**
 * The History page's list (ANA-4), derived from `workouts.finishedSessions()`
 * on every visit. Nothing here is stored.
 */

export type HistoryEntry = {
  session: WorkoutSession
  /** Distinct names, in exercise order. */
  exerciseNames: string[]
}

export type HistoryProgram = {
  id: string
  name: string
  count: number
  tag?: 'Archived' | 'Deleted'
}

export type HistoryResult = { entry: HistoryEntry; matchedExercises: string[] }

export type HistoryMonth = { key: string; label: string; results: HistoryResult[] }

/** Newest first. */
export function historyEntries(sessions: WorkoutSession[]): HistoryEntry[] {
  return [...sessions]
    .sort((a, b) => b.workout.startedAt - a.workout.startedAt)
    .map((session) => ({
      session,
      exerciseNames: [
        ...new Set(session.exercises.map(({ exercise }) => exerciseName(exercise.exerciseRef))),
      ],
    }))
}

/** One option per trained program, most recently trained first (entries are newest first). */
export function historyPrograms(
  entries: HistoryEntry[],
  livePrograms: Program[],
): HistoryProgram[] {
  const live = new Map(livePrograms.map((program) => [program.id, program]))
  const options = new Map<string, HistoryProgram>()
  for (const { session } of entries) {
    const { programId, programName } = session.workout
    if (!programId) continue
    const option = options.get(programId)
    if (option) {
      option.count += 1
      continue
    }
    const program = live.get(programId)
    options.set(programId, {
      id: programId,
      name: programName ?? 'Program',
      count: 1,
      tag: !program ? 'Deleted' : program.isArchived ? 'Archived' : undefined,
    })
  }
  return [...options.values()]
}

/**
 * A name matches when every word of the query is a substring of it, so partly
 * typed words match. All words must be found in the same name: the workout's
 * or one exercise's. An empty query matches everything.
 */
export function searchHistory(
  entries: HistoryEntry[],
  query: string,
  programId: string | null,
): HistoryResult[] {
  const normalized = normalize(query)
  const words = normalized ? normalized.split(' ') : []
  const matches = (name: string) => {
    const target = normalize(name)
    return words.every((word) => target.includes(word))
  }

  return entries.flatMap((entry) => {
    const { workout } = entry.session
    if (programId && workout.programId !== programId) return []
    if (words.length === 0) return [{ entry, matchedExercises: [] }]
    const matchedExercises = entry.exerciseNames.filter(matches)
    return matchedExercises.length > 0 || matches(workout.name)
      ? [{ entry, matchedExercises }]
      : []
  })
}

/** By the local month each workout started in, keeping the given order. */
export function groupByMonth(results: HistoryResult[]): HistoryMonth[] {
  const months = new Map<string, HistoryMonth>()
  for (const result of results) {
    const { startedAt } = result.entry.session.workout
    const key = format(startedAt, 'yyyy-MM')
    const month = months.get(key) ?? { key, label: format(startedAt, 'MMMM yyyy'), results: [] }
    month.results.push(result)
    months.set(key, month)
  }
  return [...months.values()]
}
