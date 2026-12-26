import { describe, expect, it } from 'vitest'
import { buildSetsCsv } from '@/db/backup/setsCsv'
import type { WorkoutSession } from '@/db/repos/workouts'
import type { Set as SetRecord } from '@/db/types'

const base = { createdAt: 1, updatedAt: 1, deletedAt: null }

const HEADER =
  'date,workout,program,exercise,set_number,type,weight_kg,reps,rir,rir_plus,partial_reps,' +
  'left_weight_kg,left_reps,left_partial_reps,right_weight_kg,right_reps,right_partial_reps'

/** One finished workout with one exercise that holds the given working sets. */
function session(
  names: { name: string; programName?: string },
  sets: Partial<SetRecord>[],
): WorkoutSession {
  return {
    workout: {
      ...base,
      ...names,
      id: 'w1',
      startedAt: new Date(2026, 11, 10, 12).getTime(),
      status: 'finished',
    },
    exercises: [
      {
        exercise: {
          ...base,
          id: 'we1',
          workoutId: 'w1',
          orderIndex: 0,
          exerciseRef: { source: 'db', exerciseId: 'dumbbell-lunges' },
        },
        warmups: [],
        sets: sets.map((fields, orderIndex) => ({
          ...base,
          id: `s${orderIndex}`,
          workoutExerciseId: 'we1',
          orderIndex,
          type: 'working',
          weight: 20,
          reps: 10,
          rir: 0,
          rirIsPlus: false,
          completedAt: 1,
          ...fields,
        })),
      },
    ],
  }
}

describe('sets CSV', () => {
  it('writes both sides of an L/R set beside its aggregate, and leaves them empty on a normal set', () => {
    // The stored aggregate matches neither side nor their sum, so only the stored value passes.
    const csv = buildSetsCsv(
      [
        session({ name: 'Legs' }, [
          { weight: 20, reps: 10, partialReps: 3 },
          {
            weight: 21,
            reps: 9,
            unilateral: {
              leftWeight: 22.5,
              leftReps: 8,
              leftPartialReps: 2,
              rightWeight: 17.5,
              rightReps: 11,
            },
          },
          {
            weight: 21,
            reps: 9,
            unilateral: {
              leftWeight: 22.5,
              leftReps: 8,
              rightWeight: 17.5,
              rightReps: 11,
              rightPartialReps: 4,
            },
          },
        ]),
      ],
      () => 'Dumbbell Lunges',
    )

    expect(csv).toBe(
      [
        HEADER,
        '2026-12-10,Legs,,Dumbbell Lunges,1,working,20,10,0,false,3,,,,,,',
        '2026-12-10,Legs,,Dumbbell Lunges,2,working,21,9,0,false,,22.5,8,2,17.5,11,',
        '2026-12-10,Legs,,Dumbbell Lunges,3,working,21,9,0,false,,22.5,8,,17.5,11,4',
        '',
      ].join('\r\n'),
    )
  })

  it('quotes names that hold a comma, a double quote or a line break, so the row keeps its fields', () => {
    const csv = buildSetsCsv(
      [
        session({ name: 'Push, heavy', programName: 'The "Big" one' }, [{}]),
        session({ name: 'Two\nlines', programName: 'Old\rbreak' }, [{}]),
      ],
      () => 'Lunges',
    )

    expect(csv).toBe(
      [
        HEADER,
        '2026-12-10,"Push, heavy","The ""Big"" one",Lunges,1,working,20,10,0,false,,,,,,,',
        '2026-12-10,"Two\nlines","Old\rbreak",Lunges,1,working,20,10,0,false,,,,,,,',
        '',
      ].join('\r\n'),
    )
  })
})
