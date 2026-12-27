/**
 * Writes a large backup of invented training data for the AC40 speed check:
 * 500 workouts and 8,000 working sets over two years.
 *
 *   node scripts/make-large-backup.ts <output.json>
 *
 * Restore it with More > Data. Write it outside the repository: the file must
 * not be committed. Self-contained, because Node does not resolve `@/`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import type {
  BaseRecord,
  Program,
  ProgramDay,
  ProgramExercise,
  Set,
  Settings,
  Workout,
  WorkoutExercise,
} from '../src/db/types.ts'

const WORKOUTS = 500
const SPAN_DAYS = 730
const MINUTE = 60_000
/** Working sets of a day's five exercises: 16 a workout. */
const SET_COUNTS = [4, 3, 3, 3, 3]

/** [exercise id, starting kg, kg gained over the program's run]. */
type Lift = [string, number, number]

const PUSH: Lift[] = [
  ['barbell-bench-press', 60, 25],
  ['incline-dumbbell-press', 22.5, 10],
  ['barbell-shoulder-press', 35, 15],
  ['cable-lateral-raise', 7.5, 5],
  ['rope-triceps-pushdown', 20, 12.5],
]
const PULL: Lift[] = [
  ['lat-pulldown', 50, 25],
  ['bent-over-barbell-row', 50, 25],
  ['face-pull', 20, 12.5],
  ['barbell-curl', 25, 15],
  ['hammer-curls', 10, 7.5],
]
const LEGS: Lift[] = [
  ['barbell-squat', 80, 40],
  ['barbell-deadlift', 90, 50],
  ['leg-press', 140, 80],
  ['seated-leg-curl', 35, 20],
  ['cable-crunch', 30, 20],
]

/** Oldest first; each is trained for a third of the workouts, then left. */
const PROGRAMS = [
  { id: 'large-program-1', name: 'Starter Split', state: 'deleted' },
  { id: 'large-program-2', name: 'Winter Block', state: 'archived' },
  { id: 'large-program-3', name: 'Push Pull Legs', state: 'active' },
] as const

const DAYS = [
  { name: 'Push', lifts: PUSH },
  { name: 'Pull', lifts: PULL },
  { name: 'Legs', lifts: LEGS },
]

const output = process.argv[2]
if (!output) {
  console.error('Usage: node scripts/make-large-backup.ts <output.json>')
  process.exit(1)
}

const catalog: { id: string }[] = JSON.parse(
  readFileSync(new URL('../src/exercises/exercises.json', import.meta.url), 'utf8'),
)
const known = new globalThis.Set(catalog.map((exercise) => exercise.id))
for (const [id] of DAYS.flatMap((day) => day.lifts)) {
  if (!known.has(id)) throw new Error(`Unknown exercise id: ${id}`)
}

/** Fixed-seed generator (mulberry32), so every run invents the same training. */
let seed = 20260101
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const between = (min: number, max: number) => min + Math.floor(random() * (max - min + 1))

/** 6 p.m. local, `daysAgo` days before today. */
function evening(daysAgo: number): number {
  const date = new Date()
  date.setDate(date.getDate() - daysAgo)
  date.setHours(18, 0, 0, 0)
  return date.getTime()
}

const record = (id: string, at: number, deletedAt: number | null = null): BaseRecord => ({
  id,
  createdAt: at,
  updatedAt: at,
  deletedAt,
})

const programs: Program[] = []
const programDays: ProgramDay[] = []
const programExercises: ProgramExercise[] = []
const workouts: Workout[] = []
const workoutExercises: WorkoutExercise[] = []
const sets: Set[] = []

const targetsOf = (slot: number) => ({
  workingSets: SET_COUNTS[slot],
  repMin: 6,
  repMax: 12,
  rirTarget: 1,
  restSeconds: 150,
  warmupSetCount: slot === 0 ? 1 : 0,
})

/** Days before today of each workout: evenly spread, ending yesterday. */
const daysAgo = (index: number) =>
  1 + Math.round(((WORKOUTS - 1 - index) * (SPAN_DAYS - 1)) / (WORKOUTS - 1))

let first = 0
for (const [p, { id: programId, name, state }] of PROGRAMS.entries()) {
  const end = Math.round((WORKOUTS * (p + 1)) / PROGRAMS.length)
  const count = end - first
  const createdAt = evening(daysAgo(first) + 1)
  const deletedAt = state === 'deleted' ? evening(daysAgo(end - 1)) : null
  const done = count % DAYS.length
  const dayId = (d: number) => `${programId}-day-${d + 1}`

  programs.push({
    ...record(programId, createdAt, deletedAt),
    name,
    isActive: state === 'active',
    isArchived: state === 'archived',
    currentDayIndex: done,
    completedDayIds: DAYS.slice(0, done).map((_, d) => dayId(d)),
    currentCycleIndex: Math.floor(count / DAYS.length),
    targetCycleCount: Math.floor(count / DAYS.length) + 8,
  })
  for (const [d, day] of DAYS.entries()) {
    programDays.push({
      ...record(dayId(d), createdAt, deletedAt),
      programId,
      orderIndex: d,
      name: day.name,
    })
    for (const [slot, [exerciseId]] of day.lifts.entries()) {
      programExercises.push({
        ...record(`${dayId(d)}-exercise-${slot + 1}`, createdAt, deletedAt),
        programDayId: dayId(d),
        orderIndex: slot,
        exerciseRef: { source: 'db', exerciseId },
        ...targetsOf(slot),
      })
    }
  }

  for (let index = first; index < end; index++) {
    const inRun = index - first
    const d = inRun % DAYS.length
    const workoutId = `large-workout-${index + 1}`
    const startedAt = evening(daysAgo(index)) + between(-60, 60) * MINUTE
    const duration = between(45, 80) * MINUTE
    const finishedAt = startedAt + duration
    workouts.push({
      ...record(workoutId, finishedAt),
      programId,
      programDayId: dayId(d),
      programName: name,
      cycleIndexAtTime: Math.floor(inRun / DAYS.length),
      name: DAYS[d].name,
      startedAt,
      finishedAt,
      status: 'finished',
    })

    for (const [slot, [exerciseId, start, gain]] of DAYS[d].lifts.entries()) {
      const workoutExerciseId = `${workoutId}-exercise-${slot + 1}`
      workoutExercises.push({
        ...record(workoutExerciseId, finishedAt),
        workoutId,
        orderIndex: slot,
        exerciseRef: { source: 'db', exerciseId },
        targetsSnapshot: targetsOf(slot),
      })
      const weight = Math.round((start + (gain * inRun) / count) / 2.5) * 2.5
      const warmups = slot === 0 ? 1 : 0
      for (let n = 0; n < warmups + SET_COUNTS[slot]; n++) {
        const warmup = n < warmups
        const completedAt = startedAt + Math.round((duration * (slot * 5 + n + 1)) / 26)
        sets.push({
          ...record(`${workoutExerciseId}-set-${n + 1}`, completedAt),
          workoutExerciseId,
          orderIndex: n,
          type: warmup ? 'warmup' : 'working',
          weight: warmup ? Math.round(weight / 5) * 2.5 : weight,
          reps: warmup ? 10 : between(6, 12),
          rir: warmup ? 0 : between(0, 3),
          rirIsPlus: false,
          completedAt,
        })
      }
    }
  }
  first = end
}

const exportedAt = Date.now()
/** DEFAULT_SETTINGS of src/db/repos/settings.ts. */
const settings: Settings = {
  ...record('settings', exportedAt),
  id: 'settings',
  defaultRir: 0,
  defaultRestSeconds: 180,
  defaultWarmupSetCount: 2,
  unit: 'kg',
  theme: 'system',
  weekStartsOn: 'mon',
  dashboardWidgets: [],
  backup: {},
  sync: { autoSyncEnabled: false, lastPulledAt: {} },
}

writeFileSync(
  output,
  JSON.stringify({
    format: 'ledger-backup',
    schemaVersion: 1,
    exportedAt,
    appName: 'Ledger',
    tables: {
      customExercises: [],
      exerciseMeta: [],
      programs,
      programDays,
      programExercises,
      workouts,
      workoutExercises,
      sets,
      bodyMetrics: [],
      photos: [],
      settings: [settings],
    },
  }),
)

const working = sets.filter((set) => set.type === 'working').length
process.stdout.write(
  `Wrote ${output}: ${workouts.length} workouts, ${working} working sets, ` +
    `${sets.length - working} warm-up sets, ${programs.length} programs.\n`,
)
