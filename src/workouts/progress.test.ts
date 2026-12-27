import { expect, it } from 'vitest'
import type { ExerciseHistoryEntry } from '@/db/repos'
import type { Set as SetRecord } from '@/db/types'
import { e1rmSeries, isBodyweight, progressSessions, setPoints } from '@/workouts/progress'

const timestamps = { createdAt: 0, updatedAt: 0, deletedAt: null }

function set(weight: number, reps: number, fields: Partial<SetRecord> = {}): SetRecord {
  return {
    ...timestamps, id: crypto.randomUUID(), workoutExerciseId: 'bench', orderIndex: 0,
    type: 'working', weight, reps, rir: 0, rirIsPlus: false, completedAt: 1, ...fields,
  }
}

function session(startedAt: number, ...sets: SetRecord[]): ExerciseHistoryEntry {
  return {
    workout: { ...timestamps, id: String(startedAt), name: 'Bench', status: 'finished', startedAt },
    sets,
  }
}

it('derives e1RM, one point per set and session volume from one history, using the aggregate of an L/R set', () => {
  const leftRight = set(20, 10, {
    unilateral: { leftWeight: 20, leftReps: 10, rightWeight: 22.5, rightReps: 12 },
  })
  // Newest first, as the repository returns it.
  const sessions = progressSessions([
    session(2, leftRight, set(20, 8)),
    session(1, set(30, 5, { rir: 1 }), set(25, 6), set(30, 4)),
  ])

  expect(e1rmSeries(sessions).map((p) => [p.workout.startedAt, p.e1rm])).toEqual([
    [1, 36],
    [2, 26.666667],
  ])
  expect(setPoints(sessions).map((p) => [p.at, p.number, p.set.weight, p.set.reps, p.isTop])).toEqual([
    [1, 1, 30, 5, true],
    [1, 2, 25, 6, false],
    [1, 3, 30, 4, false],
    [2, 1, 20, 10, true],
    [2, 2, 20, 8, false],
  ])
  expect(sessions.map((s) => s.volumeKg)).toEqual([420, 360])
})

it('leaves sessions without an e1RM out of the series and marks the first, earliest best and latest', () => {
  const marks = (...topSets: SetRecord[]) =>
    e1rmSeries(progressSessions(topSets.map((top, i) => session(i + 1, top)))).map((p) => [
      p.workout.startedAt,
      [p.first && 'first', p.best && 'best', p.latest && 'latest'].filter(Boolean).join(' '),
    ])

  // Sessions 1, 4 and 7 have no e1RM; 3 and 5 tie for the best.
  expect(
    marks(set(60, 15), set(100, 5), set(110, 5), set(100, 5, { rirIsPlus: true }), set(110, 5), set(105, 5), set(0, 8)),
  ).toEqual([[2, 'first'], [3, 'best'], [5, ''], [6, 'latest']])
  expect(marks(set(100, 5), set(105, 5), set(110, 5))).toEqual([[1, 'first'], [2, ''], [3, 'best latest']])
})

it('totals reps per session and counts an exercise as bodyweight only while every set is 0 kg', () => {
  const bodyweight = [session(1, set(0, 8), set(0, 7)), session(2, set(0, 9))]
  expect(progressSessions(bodyweight).map((s) => s.totalReps)).toEqual([15, 9])
  expect(isBodyweight(progressSessions(bodyweight))).toBe(true)
  expect(isBodyweight(progressSessions([...bodyweight, session(3, set(0, 8), set(10, 5))]))).toBe(false)
})
