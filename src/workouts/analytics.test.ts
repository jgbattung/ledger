import { describe, expect, it } from 'vitest'
import type { WorkoutSession } from '@/db/repos'
import type { ExerciseRef, Set as SetRecord, WeekStart } from '@/db/types'
import type { Muscle } from '@/exercises/types'
import { in2026 } from '@/test/finishedWorkouts'
import {
  formatSets,
  historyByExerciseFrom,
  rollingVolume,
  weeklyLevel,
  weeklyVolume,
  workoutsPerWeek,
  recentRecords,
  type WeeksWindow,
} from '@/workouts/analytics'
import { primaryMusclesOf } from '@/workouts/summary'

const base = { createdAt: 0, updatedAt: 0, deletedAt: null }
const ref = (exerciseId: string): ExerciseRef => ({ source: 'db', exerciseId })

function set(id: string, fields: Partial<SetRecord> = {}): SetRecord {
  return {
    ...base,
    id,
    workoutExerciseId: 'we',
    orderIndex: 0,
    type: 'working',
    weight: 20,
    reps: 10,
    rir: 0,
    rirIsPlus: false,
    completedAt: 1,
    ...fields,
  }
}

const checked = (count: number) => Array.from({ length: count }, (_, i) => set(`s${i}`))

/** A finished workout; an exercise may be listed twice. */
function session(
  startedAt: number,
  exercises: [exerciseId: string, sets: SetRecord[]][],
  finishedAt = startedAt + 3_600_000,
): WorkoutSession {
  const id = `w${startedAt}`
  return {
    workout: { ...base, id, name: 'Workout', status: 'finished', startedAt, finishedAt },
    exercises: exercises.map(([exerciseId, sets], orderIndex) => ({
      exercise: { ...base, id: `${id}-${orderIndex}`, workoutId: id, orderIndex, exerciseRef: ref(exerciseId) },
      sets,
      warmups: [],
    })),
  }
}

// Thursday. The current week starts on Monday 21 or Sunday 20 December.
const NOW = in2026(12, 24, 20)

const volumeOf = (
  sessions: WorkoutSession[],
  window: WeeksWindow = 4,
  weekStartsOn: WeekStart = 'mon',
) => weeklyVolume(sessions, { window, weekStartsOn, now: NOW, musclesOf: primaryMusclesOf })

const figuresOf = (volume: ReturnType<typeof volumeOf>, muscle: Muscle) => {
  const { average, soFar } = volume.muscles.find((row) => row.muscle === muscle)!
  return { average, soFar }
}

describe('weeklyVolume', () => {
  // 22 November and 20 December are Sundays: the last day of a Monday week,
  // the first day of a Sunday week.
  const sessions = [
    session(in2026(9, 15), [['barbell-bench-press', checked(5)]]),
    session(in2026(10, 14), [['barbell-bench-press', checked(9)]]),
    session(in2026(11, 22), [
      ['barbell-bench-press', checked(8)],
      ['cable-lateral-raise', checked(4)],
    ]),
    session(in2026(12, 1), [['barbell-bench-press', checked(10)]]),
    session(in2026(12, 20), [['barbell-bench-press', checked(6)]]),
    session(in2026(12, 22), [['barbell-bench-press', checked(3)]]),
  ]

  it.each([
    {
      weekStartsOn: 'mon' as const,
      weeks: [[in2026(11, 23, 0), 0], [in2026(11, 30, 0), 10], [in2026(12, 7, 0), 0], [in2026(12, 14, 0), 6], [in2026(12, 21, 0), 3]],
      soFar: 3,
      totals: { 4: 16 / 4, 8: 28 / 8, 12: 37 / 12 },
      chest: { 4: 16 / 4, 8: 24 / 8, 12: 33 / 12 },
    },
    {
      weekStartsOn: 'sun' as const,
      weeks: [[in2026(11, 22, 0), 12], [in2026(11, 29, 0), 10], [in2026(12, 6, 0), 0], [in2026(12, 13, 0), 0], [in2026(12, 20, 0), 9]],
      soFar: 9,
      totals: { 4: 22 / 4, 8: 22 / 8, 12: 31 / 12 },
      chest: { 4: 18 / 4, 8: 18 / 8, 12: 27 / 12 },
    },
  ])(
    'matches a hand count of weekly totals, averages and sets so far with weeks starting on $weekStartsOn',
    ({ weekStartsOn, weeks, soFar, totals, chest }) => {
      expect(
        volumeOf(sessions, 4, weekStartsOn).weeks.map((week) => [week.start, week.total]),
      ).toEqual(weeks)
      for (const window of [4, 8, 12] as const) {
        const volume = volumeOf(sessions, window, weekStartsOn)
        expect(volume.total).toEqual({ average: totals[window], soFar })
        expect(figuresOf(volume, 'chest')).toEqual({ average: chest[window], soFar })
      }
    },
  )

  it('divides by the complete weeks available, untrained ones included, and leaves the current week out', () => {
    const volume = volumeOf(
      [
        session(in2026(12, 2), [['barbell-bench-press', checked(6)]]),
        session(in2026(12, 15), [['barbell-bench-press', checked(3)]]),
        session(in2026(12, 22), [['barbell-bench-press', checked(20)]]),
      ],
      12,
    )

    expect(volume.fullWeeks).toBe(3)
    expect(volume.weeks.map((week) => week.total)).toEqual([6, 0, 3, 20])
    expect(volume.total).toEqual({ average: 3, soFar: 20 })
    expect(figuresOf(volume, 'chest')).toEqual({ average: 3, soFar: 20 })
  })

  it('credits each primary muscle with a set and the total once; secondary muscles, unchecked and warm-up sets get nothing', () => {
    // Primary upper back and lats, secondary biceps and front delts.
    const { total, muscles } = volumeOf([
      session(in2026(12, 22), [
        [
          'bent-over-barbell-row',
          [
            set('warm-up', { type: 'warmup' }),
            set('a'),
            set('b'),
            set('unchecked', { completedAt: undefined }),
          ],
        ],
      ]),
    ])

    expect(total.soFar).toBe(2)
    expect(
      Object.fromEntries(muscles.filter((row) => row.soFar > 0).map((row) => [row.muscle, row.soFar])),
    ).toEqual({ 'upper back': 2, lats: 2 })
  })
})

describe('rollingVolume', () => {
  it('matches a hand count of the last 10 days on every day, with zeros before the first workout', () => {
    const row = 'bent-over-barbell-row' // Primary upper back and lats.
    const older = [
      // Counts up to 26 November, the day before the window.
      session(in2026(11, 17), [['barbell-bench-press', checked(5)]]),
      // Counts up to 29 November.
      session(in2026(11, 20, 23), [[row, checked(3)]]),
      session(in2026(12, 5, 23), [['barbell-bench-press', checked(4)]]),
    ]
    const recent = [
      // Ten days ago, so out of today's value.
      session(in2026(12, 14, 23), [['barbell-bench-press', checked(6)]]),
      session(in2026(12, 15, 0), [
        [row, [set('a'), set('b'), set('unchecked', { completedAt: undefined })]],
      ]),
    ]
    const rollingOf = (sessions: WorkoutSession[]) =>
      rollingVolume(sessions, { days: 10, window: 4, now: NOW, musclesOf: primaryMusclesOf })
    /** One entry a day from 27 November, given as runs of [days, sets]. */
    const daily = (...runs: [days: number, sets: number][]) =>
      runs
        .flatMap(([days, sets]) => Array.from({ length: days }, () => sets))
        .map((sets, i) => ({ day: in2026(11, 27 + i, 0), sets }))

    const { series, muscles } = rollingOf([...older, ...recent])
    // 27-29 Nov, 30 Nov-4 Dec, 5-13 Dec, 14 Dec, 15-23 Dec, 24 Dec.
    expect(series).toEqual(daily([3, 3], [5, 0], [9, 4], [1, 10], [9, 8], [1, 2]))
    expect(muscles.filter((entry) => entry.sets > 0)).toHaveLength(2)
    expect(muscles).toContainEqual({ muscle: 'upper back', sets: 2 })
    expect(muscles).toContainEqual({ muscle: 'lats', sets: 2 })

    // First workout on 14 December.
    expect(rollingOf(recent).series).toEqual(daily([17, 0], [1, 6], [9, 8], [1, 2]))
  })
})

describe('workoutsPerWeek', () => {
  // The last 52 complete weeks start on Monday 22 or Sunday 21 December 2025.
  const in2025 = (month: number, day: number) => new Date(2025, month - 1, day, 18).getTime()
  const sessions = [
    in2025(6, 10),
    in2025(12, 20),
    in2025(12, 21),
    in2025(12, 21) + 1,
    in2025(12, 22),
    in2026(12, 19),
    in2026(12, 20),
    in2026(12, 22),
  ].map((startedAt) => session(startedAt, []))

  it.each([
    { weekStartsOn: 'mon' as const, thisWeek: 1, usual: 3 / 52 },
    { weekStartsOn: 'sun' as const, thisWeek: 2, usual: 4 / 52 },
  ])(
    'matches a hand count of this week and the last 52 complete weeks, untrained ones included, with weeks starting on $weekStartsOn',
    ({ weekStartsOn, thisWeek, usual }) => {
      expect(workoutsPerWeek(sessions, { weekStartsOn, now: NOW })).toEqual({ thisWeek, usual })
    },
  )
})

describe('weeklyLevel', () => {
  it('changes level at exactly 5 and 10, judged on the number shown', () => {
    expect(
      [0, 0.1, 4.94, 4.95, 5, 9.94, 9.95, 10].map((value) => [formatSets(value), weeklyLevel(value)]),
    ).toEqual([
      ['0', 0],
      ['0.1', 1],
      ['4.9', 1],
      ['5', 2],
      ['5', 2],
      ['9.9', 2],
      ['10', 3],
      ['10', 3],
    ])
  })
})

describe('historyByExerciseFrom', () => {
  it('puts the latest finished first, joins an exercise done twice in a workout and leaves out unlogged ones', () => {
    // The first workout started earlier but finished later.
    const long = session(1_000, [
      ['bench', [set('b1')]],
      ['row', [set('r1')]],
      ['bench', [set('b2'), set('b3', { completedAt: undefined })]],
      ['curl', [set('c1', { completedAt: undefined })]],
    ], 9_000)
    const short = session(2_000, [
      ['squat', [set('q1')]],
      ['bench', [set('b4')]],
    ], 3_000)

    const groups = historyByExerciseFrom([long, short])

    expect(
      groups.map(({ exerciseRef, history }) => [
        exerciseRef.exerciseId,
        history.map(({ workout, sets }) => [workout.id, sets.map((row) => row.id)]),
      ]),
    ).toEqual([
      ['bench', [['w1000', ['b1', 'b2']], ['w2000', ['b4']]]],
      ['row', [['w1000', ['r1']]]],
      ['squat', [['w2000', ['q1']]]],
    ])
  })
})

describe('recentRecords', () => {
  it('lists the latest records across exercises, newest workout first, naming a set once', () => {
    const sessions = [
      session(in2026(12, 1), [
        ['barbell-bench-press', [set('bench-first', { weight: 60 })]],
        ['barbell-squat', [set('squat-heavy', { weight: 100, reps: 5 }), set('squat-long', { weight: 80 })]],
      ]),
      session(in2026(12, 8), [['barbell-bench-press', [set('bench-70', { weight: 70 })]]]),
      // Bench is done twice, and its second entry holds the heaviest set.
      session(in2026(12, 15), [
        ['barbell-squat', [set('squat-90', { weight: 90, reps: 8 })]],
        ['barbell-bench-press', [set('bench-75', { weight: 75, reps: 6 })]],
        ['barbell-bench-press', [set('bench-80', { weight: 80, reps: 5 })]],
      ]),
      session(in2026(12, 22), [['barbell-bench-press', [set('bench-85', { weight: 85, reps: 3 })]]]),
      session(in2026(12, 23), [['barbell-bench-press', [set('bench-light', { weight: 60, reps: 5 })]]]),
    ]

    const rows = recentRecords(sessions, 4).map(({ exerciseRef, record, workout }) => [
      workout.id,
      exerciseRef,
      record.kind === 'heaviest' ? 'heaviest' : record.reps,
      record.current.set.id,
    ])
    expect(rows).toEqual([
      [`w${in2026(12, 22)}`, ref('barbell-bench-press'), 'heaviest', 'bench-85'],
      [`w${in2026(12, 15)}`, ref('barbell-squat'), 8, 'squat-90'],
      [`w${in2026(12, 15)}`, ref('barbell-bench-press'), 'heaviest', 'bench-80'],
      [`w${in2026(12, 15)}`, ref('barbell-bench-press'), 6, 'bench-75'],
    ])
  })
})
