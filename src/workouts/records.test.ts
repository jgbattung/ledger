import { describe, expect, it } from 'vitest'
import type { ExerciseHistoryEntry } from '@/db/repos'
import type { Set as SetRecord } from '@/db/types'
import { e1rm } from '@/workouts/e1rm'
import { computeRecords, formatRecordWeight, newRecords, progressStatus, topSetProgression } from '@/workouts/records'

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

describe('exercise records', () => {
  it('returns the heaviest actual set and twelve sourced rep thresholds', () => {
    const heavy = session(1, set(120, 2))
    const middle = session(2, set(100, 5))
    const long = session(3, set(70, 15))
    const a = { workout: heavy.workout, set: heavy.sets[0] }
    const b = { workout: middle.workout, set: middle.sets[0] }
    const c = { workout: long.workout, set: long.sets[0] }

    expect(computeRecords([middle, heavy])).toEqual({
      heaviest: a, repMaxes: [a, a, b, b, b, null, null, null, null, null, null, null],
    })
    expect(computeRecords([long, middle, heavy])).toEqual({
      heaviest: a, repMaxes: [a, a, b, b, b, c, c, c, c, c, c, c],
    })
  })

  it('keeps the earliest tied grid source and prefers more reps then earliest for heaviest, including BW', () => {
    const early = session(1, set(0, 3))
    const best = session(2, set(0, 6))
    const tied = session(3, set(0, 6))
    const records = computeRecords([tied, best, early])!
    expect(records.heaviest).toEqual({ workout: best.workout, set: best.sets[0] })
    expect(records.repMaxes[0]?.set).toEqual(early.sets[0])
    expect(records.repMaxes[5]?.set).toEqual(best.sets[0])
    expect(formatRecordWeight(records.heaviest.set.weight, 'lb')).toEqual({ value: 'BW' })
  })

  it('keeps the earlier occurrence as the record source when a repeated exercise ties it', () => {
    const early = set(80, 6, { workoutExerciseId: 'first', orderIndex: 1 })
    const late = set(80, 6, { workoutExerciseId: 'second', orderIndex: 0 })
    const records = computeRecords([session(1, early, late)])!
    expect([records.heaviest.set.id, records.repMaxes[5]?.set.id]).toEqual([early.id, early.id])
  })
})

it('a checked set with no reps is neither a record nor a top set', () => {
  const failed = set(140, 0)
  const lifted = set(100, 5, { orderIndex: 1 })
  const history = [session(1, failed, lifted)]
  expect(computeRecords(history)!.heaviest.set).toEqual(lifted)
  expect(topSetProgression(history).map((row) => row.set)).toEqual([lifted])
  expect(computeRecords([session(2, failed)])).toBeNull()
})

it('rates a weighted set by reps plus RIR through twelve and excludes BW and 6+', () => {
  expect(e1rm(set(100, 6, { rir: 2 }))).toBeCloseTo(126.66667, 4)
  expect(e1rm(set(100, 8))).toBeCloseTo(126.66667, 4)
  expect(e1rm(set(100, 10, { rir: 2 }))).toBe(140)
  expect(e1rm(set(100, 11, { rir: 2 }))).toBeNull()
  expect(e1rm(set(100, 3, { rir: 6, rirIsPlus: true }))).toBeNull()
  expect(e1rm(set(0, 6))).toBeNull()
})

it('tracks first working sets chronologically and compares to the previous rated session', () => {
  const first = set(100, 6)
  const opening = session(1, set(200, 5, { type: 'warmup' }), first, set(180, 4, { orderIndex: 1 }))
  const unrated = session(2, set(0, 8))
  const record = session(3, set(110, 6))
  const tie = session(4, set(110, 6))
  const drop = session(5, set(100, 6))
  expect(topSetProgression([drop, tie, record, unrated, opening]).map(
    ({ set, e1rm, change, newBest }) => [set.id, e1rm, change, newBest],
  )).toEqual([
    [first.id, 120, null, true], [unrated.sets[0].id, null, null, false],
    [record.sets[0].id, 132, 12, true], [tie.sets[0].id, 132, 0, false],
    [drop.sets[0].id, 120, -12, false],
  ])
})

it('keeps the first counted set when a repeated exercise restarts its set numbering', () => {
  const first = set(80, 6, { workoutExerciseId: 'first', orderIndex: 1 })
  const repeated = set(100, 6, { workoutExerciseId: 'second', orderIndex: 0 })
  // History concatenates occurrences in exercise order. Set zero of the first was unchecked.
  expect(topSetProgression([session(1, first, repeated)]).map(row => row.set)).toEqual([first])
})

it('keeps the first best and reports stalling when different top sets give equal estimates', () => {
  const history = [
    session(1, set(82.5, 6)), session(2, set(82.5, 6)),
    session(3, set(82.5, 6)), session(4, set(90, 3)),
  ]
  const sessions = topSetProgression(history)
  expect(sessions.map(row => row.e1rm)).toEqual([99, 99, 99, 99])
  expect(sessions[3]).toMatchObject({ change: 0, newBest: false })
  expect(progressStatus(sessions)).toEqual({ kind: 'stalling', best: sessions[0] })
})

it('rates the last three against the prior best only after four rated sessions', () => {
  const bench = [
    [100, 6, 1], [102.5, 6, 1], [105, 5, 1], [105, 6, 0],
    [107.5, 5, 1], [107.5, 5, 0], [107.5, 4, 1], [105, 5, 1],
  ].map(([weight, reps, rir], week) => session(Date.UTC(2026, 9, 1 + 7 * week), set(weight, reps, { rir })))
  const sessions = topSetProgression(bench)
  expect(progressStatus(sessions)).toMatchObject({
    kind: 'stalling', best: { workout: { startedAt: Date.UTC(2026, 9, 29) }, e1rm: 129 },
  })
  expect(progressStatus(sessions.slice(0, 7))).toMatchObject({ kind: 'improving', best: sessions[4] })
  expect(progressStatus(sessions.slice(0, 4))).toMatchObject({ kind: 'improving', best: sessions[1] })
  expect(progressStatus([...sessions.slice(0, 3), { ...sessions[3], e1rm: null }])).toBeNull()
})

it('credits only strictly beaten existing records to their highest improved rep threshold', () => {
  const five = session(1, set(100, 5))
  const six = session(2, set(95, 6))
  const eight = session(3, set(92.5, 8))
  const ten = session(4, set(90, 10))
  const today = session(5, set(102.5, 5), set(102.5, 4), set(95, 8))
  const later = session(6, set(120, 12))
  const history = [later, today, ten, eight, six, five]
  const heavy = { workout: today.workout, set: today.sets[0] }
  const previous = { workout: five.workout, set: five.sets[0] }

  expect(newRecords(today.workout, history)).toEqual([
    { kind: 'heaviest', current: heavy, previous },
    { kind: 'repMax', reps: 5, current: heavy, previous },
    { kind: 'repMax', reps: 8, current: { workout: today.workout, set: today.sets[2] },
      previous: { workout: eight.workout, set: eight.sets[0] } },
  ])
  expect(newRecords(five.workout, history)).toEqual([])
  const tied = session(8, set(100, 5))
  expect(newRecords(tied.workout, [five, tied])).toEqual([])
  const firstTwelve = session(7, set(85, 12))
  expect(newRecords(firstTwelve.workout, [ten, firstTwelve])).toEqual([])
})
