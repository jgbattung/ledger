import { describe, expect, it } from 'vitest'
import type { ExerciseHistoryEntry } from '@/db/repos'
import type { Set as SetRecord } from '@/db/types'
import { e1rmReadout, lastSessionE1rm } from '@/workouts/e1rmReadout'

const timestamps = { createdAt: 0, updatedAt: 0, deletedAt: null }

/** A checked working set at RIR 0. */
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

describe('in-workout e1RM readout', () => {
  it('takes the first checked set in row order, and later sets never change it', () => {
    const skipped = set(130, 6, { completedAt: undefined })
    const second = set(100, 6, { completedAt: 9 })
    // Heavier, and checked before the second set.
    const third = set(120, 6, { completedAt: 5 })
    const fromSecond = { kind: 'change', e1rm: 120, change: 10 }

    expect(e1rmReadout([skipped, second], 110, 'kg')).toEqual(fromSecond)
    expect(e1rmReadout([skipped, second, third], 110, 'kg')).toEqual(fromSecond)
  })

  it('rounds the change in the current unit, and a change that rounds to 0.0 has no direction', () => {
    const today = [set(100, 6)] // e1RM 120
    const change = (last: number, unit: 'kg' | 'lb') => {
      const readout = e1rmReadout(today, last, unit)
      return readout?.kind === 'change' ? readout.change : readout
    }

    // 0.04 kg is 0.0 in kg, but 0.09 lb is 0.1. toBe tells 0 from -0.
    expect(change(119.96, 'kg')).toBe(0)
    expect(change(120.04, 'kg')).toBe(0)
    expect(change(119.96, 'lb')).toBe(0.1)
    expect(change(120.04, 'lb')).toBe(-0.1)
    expect(change(119.98, 'lb')).toBe(0)
    expect(change(120.02, 'lb')).toBe(0)
  })

  it.each([
    ['bodyweight', set(0, 6)],
    ['RIR 6+', set(100, 5, { rir: 6, rirIsPlus: true })],
    ['reps plus RIR above 12', set(100, 11, { rir: 2 })],
  ])('keeps the earlier number, or nothing, when the first checked set is %s', (_, first) => {
    const later = set(100, 6)
    expect(e1rmReadout([first, later], 110, 'kg')).toEqual({ kind: 'last', e1rm: 110 })
    expect(e1rmReadout([first, later], null, 'kg')).toBeNull()
  })

  it('takes last session from the latest one that has an e1RM', () => {
    const history = [
      session(3, set(100, 15)),
      session(1, set(110, 6)),
      session(4, set(0, 8)),
      session(2, set(100, 6)),
    ]
    expect(lastSessionE1rm(history)).toBe(120)
    expect(lastSessionE1rm([session(1, set(0, 8))])).toBeNull()
  })
})
