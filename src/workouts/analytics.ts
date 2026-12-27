import {
  differenceInCalendarDays,
  differenceInCalendarWeeks,
  startOfDay,
  startOfWeek,
  subDays,
  subWeeks,
} from 'date-fns'
import { ALL_MUSCLES } from '@/components/library/muscleGroups'
import type { ExerciseHistoryByExercise, WorkoutSession } from '@/db/repos'
import type { ExerciseRef, Set as SetRecord, WeekStart, Workout } from '@/db/types'
import { refKey } from '@/exercises/listing'
import type { Muscle } from '@/exercises/types'
import { isCountedSet } from '@/workouts/model'
import {
  addToRecords,
  compareRecords,
  type ExerciseRecords,
  type NewRecord,
} from '@/workouts/records'
import type { HeatStep } from '@/workouts/summary'

/**
 * Aggregations over finished sessions already read (`workouts.finishedSessions`).
 * Pure: no Dexie, no clock.
 */

const exerciseKey = (ref: ExerciseRef) => `${ref.source}:${ref.exerciseId}`

/**
 * Counted history per exercise, groups ordered by the most recently finished
 * workout that trained them, entries newest first. An exercise that appears
 * twice in a workout has its sets joined in exercise order.
 */
export function historyByExerciseFrom(sessions: WorkoutSession[]): ExerciseHistoryByExercise[] {
  const groups = new Map<string, ExerciseHistoryByExercise>()
  const newestFirst = [...sessions].sort(
    (a, b) => (b.workout.finishedAt ?? 0) - (a.workout.finishedAt ?? 0),
  )
  for (const { workout, exercises } of newestFirst) {
    for (const { exercise, sets } of exercises) {
      const counted = sets.filter(isCountedSet)
      if (counted.length === 0) continue
      const { exerciseRef } = exercise
      const key = exerciseKey(exerciseRef)
      const group = groups.get(key) ?? { exerciseRef, history: [] }
      const last = group.history.at(-1)
      if (last?.workout === workout) last.sets.push(...counted)
      else group.history.push({ workout, sets: counted })
      groups.set(key, group)
    }
  }
  return [...groups.values()]
}

export type RecentRecord = { exerciseRef: ExerciseRef; record: NewRecord; workout: Workout }

/**
 * The latest `limit` records, newest workout first and each workout's in the
 * summary's order. A set that is both the heaviest and a rep max is listed once,
 * as the heaviest. `sessions` are oldest first, and are gone through once,
 * comparing each workout with the bests so far.
 */
export function recentRecords(sessions: WorkoutSession[], limit: number): RecentRecord[] {
  const bests = new Map<string, ExerciseRecords | null>()
  const found: RecentRecord[][] = []
  for (const { workout, exercises } of sessions) {
    // Each exercise once, in workout order, with the sets of all its entries.
    const today = new Map<string, { exerciseRef: ExerciseRef; sets: SetRecord[] }>()
    for (const { exercise, sets } of exercises) {
      const key = refKey(exercise.exerciseRef)
      const logged = today.get(key)
      if (logged) logged.sets = logged.sets.concat(sets)
      else today.set(key, { exerciseRef: exercise.exerciseRef, sets })
    }

    const made: RecentRecord[] = []
    for (const [key, { exerciseRef, sets }] of today) {
      const before = bests.get(key) ?? null
      const entry = { workout, sets }
      const records = compareRecords(before, addToRecords(null, entry))
      const heaviest = records.find((record) => record.kind === 'heaviest')?.current.set.id
      for (const record of records) {
        if (record.kind === 'repMax' && record.current.set.id === heaviest) continue
        made.push({ exerciseRef, record, workout })
      }
      bests.set(key, addToRecords(before, entry))
    }
    found.push(made)
  }
  return found.reverse().flat().slice(0, limit)
}

/** The window of the weekly averages, in complete weeks. */
export type WeeksWindow = 4 | 8 | 12

/** The `?weeks=` parameter; absent or unknown is 4. */
export function parseWeeks(value: string | null): WeeksWindow {
  if (value === '8') return 8
  return value === '12' ? 12 : 4
}

/** Weekly set counts are shown, and judged, to one decimal. */
export const roundSets = (value: number) => Math.round(value * 10) / 10

/** "8.3", "12". */
export const formatSets = (value: number) => String(roundSets(value))

/** "1 set", "8.3 sets", "0 workouts": singular only when the number shown is 1. */
export function countOf(value: number, noun: 'set' | 'workout'): string {
  const shown = formatSets(value)
  return `${shown} ${noun}${shown === '1' ? '' : 's'}`
}

/** "Side delts". */
export const sentenceCase = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/** Body map step of a muscle's weekly sets: 0, under 5, under 10, 10 or more. */
export function weeklyLevel(value: number): HeatStep {
  const shown = roundSets(value)
  if (shown <= 0) return 0
  if (shown < 5) return 1
  return shown < 10 ? 2 : 3
}

/** The week-start setting as date-fns takes it. */
export const weekOptions = (weekStartsOn: WeekStart) =>
  ({ weekStartsOn: weekStartsOn === 'mon' ? 1 : 0 }) as const

/** Complete weeks since the first finished workout; `sessions` are oldest first. */
function completeWeeks(sessions: WorkoutSession[], weekStartsOn: WeekStart, now: number): number {
  if (sessions.length === 0) return 0
  const first = sessions[0].workout.startedAt
  return Math.max(0, differenceInCalendarWeeks(now, first, weekOptions(weekStartsOn)))
}

type MusclesOf = (ref: ExerciseRef) => Muscle[]

export type WeekVolume = {
  /** Local start of the week, ms. */
  start: number
  current: boolean
  /** Finished workouts. */
  workouts: number
  /** Each counted set once. */
  total: number
  byMuscle: Partial<Record<Muscle, number>>
  byExercise: { exerciseRef: ExerciseRef; sets: number }[]
}

/** Sets a week over the complete weeks, and sets in the current one. */
export type VolumeFigures = { average: number; soFar: number }

export type WeeklyVolume = {
  /** The complete weeks, oldest first, then the current week. */
  weeks: WeekVolume[]
  /** Complete weeks averaged; 0 in the first week. */
  fullWeeks: number
  total: VolumeFigures
  /** All muscles, in `ALL_MUSCLES` order. */
  muscles: ({ muscle: Muscle } & VolumeFigures)[]
}

/** The current week, always last, never enters the average. */
function figures(weeks: WeekVolume[], setsOf: (week: WeekVolume) => number): VolumeFigures {
  const full = weeks.slice(0, -1)
  const sum = full.reduce((total, week) => total + setsOf(week), 0)
  return { average: full.length ? sum / full.length : 0, soFar: setsOf(weeks[weeks.length - 1]) }
}

/**
 * Working sets per week, for the current week and the complete weeks before it,
 * at most `window` of them and none before the first finished workout. A set
 * counts once in the total and once for each primary muscle of its exercise.
 * `sessions` are oldest first.
 */
export function weeklyVolume(
  sessions: WorkoutSession[],
  {
    window,
    weekStartsOn,
    now,
    musclesOf,
  }: { window: WeeksWindow; weekStartsOn: WeekStart; now: number; musclesOf: MusclesOf },
): WeeklyVolume {
  const options = weekOptions(weekStartsOn)
  const fullWeeks = Math.min(window, completeWeeks(sessions, weekStartsOn, now))
  const thisWeek = startOfWeek(now, options)
  const weeks: WeekVolume[] = Array.from({ length: fullWeeks + 1 }, (_, index) => ({
    start: startOfWeek(subWeeks(thisWeek, fullWeeks - index), options).getTime(),
    current: index === fullWeeks,
    workouts: 0,
    total: 0,
    byMuscle: {},
    byExercise: [],
  }))
  const byStart = new Map(weeks.map((week) => [week.start, week]))

  for (const { workout, exercises } of sessions) {
    const week = byStart.get(startOfWeek(workout.startedAt, options).getTime())
    if (!week) continue
    week.workouts += 1
    for (const { exercise, sets } of exercises) {
      const count = sets.filter(isCountedSet).length
      if (count === 0) continue
      const { exerciseRef } = exercise
      week.total += count
      const key = exerciseKey(exerciseRef)
      const logged = week.byExercise.find((entry) => exerciseKey(entry.exerciseRef) === key)
      if (logged) logged.sets += count
      else week.byExercise.push({ exerciseRef, sets: count })
      for (const muscle of musclesOf(exerciseRef)) {
        week.byMuscle[muscle] = (week.byMuscle[muscle] ?? 0) + count
      }
    }
  }

  return {
    weeks,
    fullWeeks,
    total: figures(weeks, (week) => week.total),
    muscles: ALL_MUSCLES.map((muscle) => ({
      muscle,
      ...figures(weeks, (week) => week.byMuscle[muscle] ?? 0),
    })),
  }
}

export type MuscleVolume = VolumeFigures & {
  weeks: { start: number; current: boolean; sets: number }[]
  /** Every exercise that credited the muscle in any of the weeks. */
  exercises: ({ exerciseRef: ExerciseRef } & VolumeFigures)[]
}

/** One muscle's part of `weeklyVolume`; its exercises add up to its numbers. */
export function muscleVolume(
  volume: WeeklyVolume,
  muscle: Muscle,
  musclesOf: MusclesOf,
): MuscleVolume {
  const refs = new Map<string, ExerciseRef>()
  for (const week of volume.weeks) {
    for (const { exerciseRef } of week.byExercise) {
      if (musclesOf(exerciseRef).includes(muscle)) refs.set(exerciseKey(exerciseRef), exerciseRef)
    }
  }
  return {
    ...figures(volume.weeks, (week) => week.byMuscle[muscle] ?? 0),
    weeks: volume.weeks.map(({ start, current, byMuscle }) => ({
      start,
      current,
      sets: byMuscle[muscle] ?? 0,
    })),
    exercises: [...refs].map(([key, exerciseRef]) => ({
      exerciseRef,
      ...figures(
        volume.weeks,
        (week) => week.byExercise.find((entry) => exerciseKey(entry.exerciseRef) === key)?.sets ?? 0,
      ),
    })),
  }
}

/** The N of the rolling view. */
export type RollingDays = 7 | 10 | 14 | 28

export type RollingVolume = {
  /** Every day of the window, oldest first, today last: counted sets in the `days` days ending that day. */
  series: { day: number; sets: number }[]
  /** All muscles in `ALL_MUSCLES` order: sets in the last `days` days. */
  muscles: { muscle: Muscle; sets: number }[]
}

/**
 * Working sets over the last `days` calendar days, for every day of the last
 * `window` weeks. Sets count as in `weeklyVolume`; workouts older than the
 * window still count in its first days.
 */
export function rollingVolume(
  sessions: WorkoutSession[],
  {
    days,
    window,
    now,
    musclesOf,
  }: { days: RollingDays; window: WeeksWindow; now: number; musclesOf: MusclesOf },
): RollingVolume {
  const length = window * 7
  // Counted sets by age in calendar days, which days of 23 or 25 hours do not skew.
  const byAge = new Array<number>(length + days - 1).fill(0)
  const byMuscle: Partial<Record<Muscle, number>> = {}

  for (const { workout, exercises } of sessions) {
    const age = differenceInCalendarDays(now, workout.startedAt)
    if (age < 0 || age >= byAge.length) continue
    for (const { exercise, sets } of exercises) {
      const count = sets.filter(isCountedSet).length
      byAge[age] += count
      if (age >= days) continue
      for (const muscle of musclesOf(exercise.exerciseRef)) {
        byMuscle[muscle] = (byMuscle[muscle] ?? 0) + count
      }
    }
  }

  return {
    series: Array.from({ length }, (_, index) => {
      const age = length - 1 - index
      return {
        day: startOfDay(subDays(now, age)).getTime(),
        sets: byAge.slice(age, age + days).reduce((sum, count) => sum + count, 0),
      }
    }),
    muscles: ALL_MUSCLES.map((muscle) => ({ muscle, sets: byMuscle[muscle] ?? 0 })),
  }
}

/**
 * Finished workouts this week, and the usual number a week: the average of up to
 * the last 52 complete weeks, `null` before the first one is over.
 * `sessions` are oldest first.
 */
export function workoutsPerWeek(
  sessions: WorkoutSession[],
  { weekStartsOn, now }: { weekStartsOn: WeekStart; now: number },
): { thisWeek: number; usual: number | null } {
  const options = weekOptions(weekStartsOn)
  const weeks = Math.min(52, completeWeeks(sessions, weekStartsOn, now))
  const currentStart = startOfWeek(now, options)
  const usualStart = startOfWeek(subWeeks(currentStart, weeks), options)
  let thisWeek = 0
  let before = 0
  for (const { workout } of sessions) {
    const start = startOfWeek(workout.startedAt, options).getTime()
    if (start === currentStart.getTime()) thisWeek += 1
    else if (start >= usualStart.getTime() && start < currentStart.getTime()) before += 1
  }
  return { thisWeek, usual: weeks === 0 ? null : before / weeks }
}

/** The workouts of each trained day, keyed by the day's local start in ms. */
export function workoutDays(sessions: WorkoutSession[]): Map<number, WorkoutSession[]> {
  const days = new Map<number, WorkoutSession[]>()
  for (const session of sessions) {
    const day = startOfDay(session.workout.startedAt).getTime()
    const logged = days.get(day)
    if (logged) logged.push(session)
    else days.set(day, [session])
  }
  return days
}

/** The day fewest calendar days from the tapped one, the earlier on a tie. */
export function nearestDay(days: number[], tapped: number): number | undefined {
  const away = (day: number) => Math.abs(differenceInCalendarDays(day, tapped))
  return [...days].sort((a, b) => away(a) - away(b) || a - b)[0]
}
