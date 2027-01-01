import type { Table } from 'dexie'
import { db } from '@/db/ledger'
import { newId, now } from '@/db/ids'
import { createRepo } from '@/db/repos/base'
import { customExercises } from '@/db/repos/customExercises'
import { programs } from '@/db/repos/programs'
import { markDirty } from '@/db/repos/syncState'
import { findDayChanges, type DayChange } from '@/programs/dayChanges'
import { planEdit, type WorkoutEditDraft } from '@/workouts/edit'
import { BLANK_SET, isCountedSet, prefillFor, toTargetsSnapshot } from '@/workouts/model'
import { warmupCount, warmupSetFields } from '@/workouts/warmups'
import type { ExerciseRef, Set as SetRecord, Workout, WorkoutExercise } from '@/db/types'

const baseRepo = createRepo<Workout>(db.workouts, 'workouts')

export class WorkoutInProgressError extends Error {
  constructor() {
    super('A workout is already in progress')
    this.name = 'WorkoutInProgressError'
  }
}

export type WorkoutSession = {
  workout: Workout
  exercises: { exercise: WorkoutExercise; sets: SetRecord[]; warmups: SetRecord[] }[]
}

export type { WorkoutEditDraft }

export type CycleRunStats = {
  workouts: number
  workingSets: number
  volumeKg: number
  firstStartedAt: number | null
  lastFinishedAt: number | null
}

export type ExerciseHistoryEntry = { workout: Workout; sets: SetRecord[] }

export type ExerciseHistoryByExercise = { exerciseRef: ExerciseRef; history: ExerciseHistoryEntry[] }

const byOrder = <T extends { orderIndex: number }>(a: T, b: T) => a.orderIndex - b.orderIndex

const sameExercise = (a: ExerciseRef, b: ExerciseRef) =>
  a.source === b.source && a.exerciseId === b.exerciseId

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const group = groups.get(keyOf(row))
    if (group) group.push(row)
    else groups.set(keyOf(row), [row])
  }
  return groups
}

/**
 * Counted sets (`isCountedSet`) of non-deleted exercises in finished,
 * non-deleted workouts. Workouts come newest first; per workout, an
 * exercise that appears twice has its sets concatenated in exercise order.
 * Workouts where no matching exercise logged anything are skipped.
 */
async function loadCounted(
  match: (ref: ExerciseRef) => boolean,
): Promise<{ workout: Workout; byExercise: Map<string, { exerciseRef: ExerciseRef; sets: SetRecord[] }> }[]> {
  const finished = (await db.workouts.where('status').equals('finished').toArray())
    .filter((row) => row.deletedAt == null)
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
  const loaded = []
  for (const workout of finished) {
    const exercises = (await db.workoutExercises.where('workoutId').equals(workout.id).toArray())
      .filter((row) => row.deletedAt == null && match(row.exerciseRef))
      .sort(byOrder)
    const byExercise = new Map<string, { exerciseRef: ExerciseRef; sets: SetRecord[] }>()
    for (const exercise of exercises) {
      const rows = (await db.sets.where('workoutExerciseId').equals(exercise.id).toArray())
        .filter(isCountedSet)
        .sort(byOrder)
      if (rows.length === 0) continue
      const key = `${exercise.exerciseRef.source}:${exercise.exerciseRef.exerciseId}`
      const group = byExercise.get(key) ?? { exerciseRef: exercise.exerciseRef, sets: [] }
      group.sets.push(...rows)
      byExercise.set(key, group)
    }
    if (byExercise.size > 0) loaded.push({ workout, byExercise })
  }
  return loaded
}

const exerciseKey = (ref: ExerciseRef) => `${ref.source}:${ref.exerciseId}`

function groupByExercise(loaded: Awaited<ReturnType<typeof loadCounted>>): ExerciseHistoryByExercise[] {
  const groups = new Map<string, ExerciseHistoryByExercise>()
  for (const { workout, byExercise } of loaded) {
    for (const [key, { exerciseRef, sets }] of byExercise) {
      const group = groups.get(key) ?? { exerciseRef, history: [] }
      group.history.push({ workout, sets })
      groups.set(key, group)
    }
  }
  return [...groups.values()]
}

export const workouts = {
  ...baseRepo,

  async getInProgress(): Promise<Workout | undefined> {
    const rows = await db.workouts.where('status').equals('in_progress').toArray()
    return rows.find((row) => row.deletedAt == null)
  },

  /**
   * Starts a workout from a program day. Everything history needs is copied
   * at this moment (names, targets) so later program edits never reach it
   * (LOG-5). One transaction; one in-progress workout at a time.
   */
  async startFromProgramDay(programId: string, dayId: string): Promise<string> {
    return db.transaction(
      'rw',
      [
        db.programs,
        db.programDays,
        db.programExercises,
        db.workouts,
        db.workoutExercises,
        db.sets,
        db.customExercises,
        db.settings,
        db.syncState,
      ],
      async () => {
        const inProgress = await db.workouts.where('status').equals('in_progress').toArray()
        if (inProgress.some((row) => row.deletedAt == null)) throw new WorkoutInProgressError()

        const program = await db.programs.get(programId)
        if (!program || program.deletedAt != null) throw new Error('Program not found')
        if (program.isArchived) throw new Error('Archived programs cannot be started')
        const day = await db.programDays.get(dayId)
        if (!day || day.deletedAt != null || day.programId !== programId) {
          throw new Error('Day not found')
        }
        const sources = (await db.programExercises.where('programDayId').equals(dayId).toArray())
          .filter((row) => row.deletedAt == null)
          .sort(byOrder)
        if (sources.length === 0) throw new Error('A rest day cannot be started')

        const prefs = await db.settings.get('settings')
        const unit = prefs?.unit ?? 'kg'
        const defaultWarmups = prefs?.defaultWarmupSetCount ?? 2
        const timestamp = now()
        const workoutId = newId()
        await db.workouts.put({
          id: workoutId,
          createdAt: timestamp,
          updatedAt: timestamp,
          deletedAt: null,
          programId,
          programDayId: dayId,
          name: day.name,
          programName: program.name,
          cycleIndexAtTime: program.currentCycleIndex,
          startedAt: timestamp,
          status: 'in_progress',
        })
        await markDirty('workouts', workoutId)

        for (const [index, source] of sources.entries()) {
          const exerciseId = newId()
          await db.workoutExercises.put({
            id: exerciseId,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
            workoutId,
            orderIndex: index,
            exerciseRef: source.exerciseRef,
            targetsSnapshot: toTargetsSnapshot(source),
          })
          await markDirty('workoutExercises', exerciseId)

          const previous = await this.previousSets(source.exerciseRef, workoutId)
          const unilateral = await customExercises.isUnilateral(source.exerciseRef)
          let firstWeight = 0
          for (let setIndex = 0; setIndex < (source.workingSets ?? 1); setIndex += 1) {
            const setId = newId()
            const fill = prefillFor(previous, setIndex, unilateral)
            if (setIndex === 0) firstWeight = fill.weight
            await db.sets.put({
              id: setId,
              createdAt: timestamp,
              updatedAt: timestamp,
              deletedAt: null,
              workoutExerciseId: exerciseId,
              orderIndex: setIndex,
              type: 'working',
              ...BLANK_SET,
              ...fill,
            })
            await markDirty('sets', setId)
          }
          const count = warmupCount(toTargetsSnapshot(source), defaultWarmups)
          for (const fields of warmupSetFields(firstWeight, count, unit)) {
            const setId = newId()
            await db.sets.put({
              id: setId,
              createdAt: timestamp,
              updatedAt: timestamp,
              deletedAt: null,
              workoutExerciseId: exerciseId,
              ...fields,
            })
            await markDirty('sets', setId)
          }
        }
        return workoutId
      },
    )
  },

  /** The workout with its live exercises and live sets, in order. */
  async loadSession(id: string): Promise<WorkoutSession | undefined> {
    const workout = await baseRepo.get(id)
    if (!workout) return undefined
    const exerciseRows = (await db.workoutExercises.where('workoutId').equals(id).toArray())
      .filter((row) => row.deletedAt == null)
      .sort(byOrder)
    const exercises = await Promise.all(
      exerciseRows.map(async (exercise) => {
        const live = (await db.sets.where('workoutExerciseId').equals(exercise.id).toArray())
          .filter((set) => set.deletedAt == null)
          .sort(byOrder)
        return {
          exercise,
          sets: live.filter((set) => set.type !== 'warmup'),
          warmups: live.filter((set) => set.type === 'warmup'),
        }
      }),
    )
    return { workout, exercises }
  },

  /**
   * Every finished, non-deleted workout, oldest first, shaped as
   * `loadSession` shapes one. Each table is read once: a year of training is
   * thousands of exercises.
   */
  async finishedSessions(): Promise<WorkoutSession[]> {
    return db.transaction('r', [db.workouts, db.workoutExercises, db.sets], async () => {
      const finished = (await db.workouts.where('status').equals('finished').toArray())
        .filter((row) => row.deletedAt == null)
        .sort((a, b) => a.startedAt - b.startedAt)
      const exercisesByWorkout = groupBy(
        (await db.workoutExercises.toArray()).filter((row) => row.deletedAt == null).sort(byOrder),
        (row) => row.workoutId,
      )
      const setsByExercise = groupBy(
        (await db.sets.toArray()).filter((row) => row.deletedAt == null).sort(byOrder),
        (row) => row.workoutExerciseId,
      )
      return finished.map((workout) => ({
        workout,
        exercises: (exercisesByWorkout.get(workout.id) ?? []).map((exercise) => {
          const live = setsByExercise.get(exercise.id) ?? []
          return {
            exercise,
            sets: live.filter((set) => set.type !== 'warmup'),
            warmups: live.filter((set) => set.type === 'warmup'),
          }
        }),
      }))
    })
  },

  /**
   * Totals for a program's finished, non-deleted workouts logged in cycles
   * `fromCycle <= cycleIndexAtTime < toCycle`. Working sets are completed
   * `working` sets; volume is `weight * reps` (partial reps never add).
   * Read-only.
   */
  async cycleRunStats(programId: string, fromCycle: number, toCycle: number): Promise<CycleRunStats> {
    const finished = await db.workouts.where('status').equals('finished').toArray()
    const inRange = finished.filter(
      (row) =>
        row.deletedAt == null &&
        row.programId === programId &&
        row.cycleIndexAtTime != null &&
        row.cycleIndexAtTime >= fromCycle &&
        row.cycleIndexAtTime < toCycle,
    )
    const stats: CycleRunStats = {
      workouts: inRange.length,
      workingSets: 0,
      volumeKg: 0,
      firstStartedAt: null,
      lastFinishedAt: null,
    }
    for (const workout of inRange) {
      stats.firstStartedAt = Math.min(stats.firstStartedAt ?? workout.startedAt, workout.startedAt)
      const finishedAt = workout.finishedAt ?? workout.startedAt
      stats.lastFinishedAt = Math.max(stats.lastFinishedAt ?? finishedAt, finishedAt)
      const exercises = (await db.workoutExercises.where('workoutId').equals(workout.id).toArray())
        .filter((row) => row.deletedAt == null)
      for (const exercise of exercises) {
        const rows = await db.sets.where('workoutExerciseId').equals(exercise.id).toArray()
        for (const set of rows) {
          if (!isCountedSet(set)) continue
          stats.workingSets += 1
          stats.volumeKg += set.weight * set.reps
        }
      }
    }
    return stats
  },

  async setNotes(id: string, notes: string): Promise<void> {
    await baseRepo.update(id, { notes })
  },

  /**
   * Working sets of the newest finished workout that contains the exercise
   * (Previous column). Ignores discarded and in-progress workouts, soft
   * deleted rows and finished runs where the exercise logged nothing. With
   * `before`, only workouts finished earlier than that time count, so editing
   * an old workout compares against the session before it, not a later one.
   */
  async previousSets(
    exerciseRef: ExerciseRef,
    excludeWorkoutId: string,
    before?: number,
  ): Promise<SetRecord[]> {
    const finished = (await db.workouts.where('status').equals('finished').toArray())
      .filter(
        (row) =>
          row.deletedAt == null &&
          row.id !== excludeWorkoutId &&
          (before == null || (row.finishedAt ?? 0) < before),
      )
      .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
    for (const workout of finished) {
      const matches = (await db.workoutExercises.where('workoutId').equals(workout.id).toArray())
        .filter(
          (row) =>
            row.deletedAt == null &&
            row.exerciseRef.source === exerciseRef.source &&
            row.exerciseRef.exerciseId === exerciseRef.exerciseId,
        )
        .sort(byOrder)
      for (const match of matches) {
        const logged = (await db.sets.where('workoutExerciseId').equals(match.id).toArray())
          .filter((set) => set.deletedAt == null && set.type === 'working')
          .sort(byOrder)
        if (logged.length > 0) return logged
      }
    }
    return []
  },

  /**
   * Every logged set of the exercise, grouped by finished workout, newest
   * first (LIB-9). Checked working sets only (warm-ups are never shown), in order; an exercise
   * that appears twice in one workout has its sets concatenated in exercise
   * order. Workouts where it logged nothing are skipped.
   */
  async historyForExercise(exerciseRef: ExerciseRef): Promise<ExerciseHistoryEntry[]> {
    const history: ExerciseHistoryEntry[] = []
    for (const { workout, byExercise } of await loadCounted((ref) => sameExercise(ref, exerciseRef))) {
      for (const { sets } of byExercise.values()) history.push({ workout, sets })
    }
    return history
  },

  /**
   * Counted history of the given exercises only, grouped per exercise. Same
   * definition of a counted set as `historyForExercise`. Each group's entries
   * are newest first; groups are ordered by the most recently finished workout
   * that trained them.
   */
  async historyForExercises(refs: ExerciseRef[]): Promise<ExerciseHistoryByExercise[]> {
    const keys = new Set(refs.map(exerciseKey))
    return groupByExercise(await loadCounted((ref) => keys.has(exerciseKey(ref))))
  },

  /**
   * Finishes the workout and ticks its program day in one transaction: both are
   * stored or neither. Unchecked sets are dropped. A repeat on a finished
   * workout writes nothing; a discarded one is rejected. A removed day or
   * program does not stop the finish.
   * `targetReached` is true when this finish completed the program's target.
   * `programChanges` is what the workout changed in its program day, found
   * before the unchecked sets are dropped; empty when the day or program is
   * gone, and on a repeat.
   */
  async finish(id: string): Promise<{ targetReached: boolean; programChanges: DayChange[] }> {
    return db.transaction(
      'rw',
      [
        db.workouts,
        db.workoutExercises,
        db.sets,
        db.programs,
        db.programDays,
        db.programExercises,
        db.settings,
        db.syncState,
      ],
      async () => {
        const row = await db.workouts.get(id)
        if (!row || row.deletedAt != null) throw new Error('Workout not found')
        if (row.status === 'finished') return { targetReached: false, programChanges: [] }
        if (row.status === 'discarded') throw new Error('Workout was discarded')
        const timestamp = now()
        const exercises = await db.workoutExercises.where('workoutId').equals(id).toArray()
        const logged = []
        for (const exercise of exercises) {
          const rows = await db.sets.where('workoutExerciseId').equals(exercise.id).toArray()
          logged.push({ exercise, sets: rows })
        }

        const { programId, programDayId } = row
        let liveDay: { programId: string; dayId: string } | null = null
        let programChanges: DayChange[] = []
        if (programId && programDayId) {
          const program = await db.programs.get(programId)
          const day = await db.programDays.get(programDayId)
          if (
            program &&
            program.deletedAt == null &&
            day &&
            day.deletedAt == null &&
            day.programId === programId
          ) {
            liveDay = { programId, dayId: programDayId }
            const programRows = (
              await db.programExercises.where('programDayId').equals(programDayId).toArray()
            )
              .filter((source) => source.deletedAt == null)
              .sort(byOrder)
            programChanges = findDayChanges(row.startedAt, logged, programRows)
          }
        }

        for (const { exercise, sets } of logged) {
          if (exercise.deletedAt != null) continue
          for (const set of sets) {
            if (set.deletedAt != null || set.completedAt != null) continue
            await db.sets.update(set.id, { deletedAt: timestamp, updatedAt: timestamp })
            await markDirty('sets', set.id)
          }
        }
        await db.workouts.update(id, {
          status: 'finished',
          finishedAt: timestamp,
          updatedAt: timestamp,
          ...(row.pausedAt != null && {
            pausedMs: (row.pausedMs ?? 0) + Math.max(0, timestamp - row.pausedAt),
            pausedAt: null,
          }),
        })
        await markDirty('workouts', id)

        if (!liveDay) return { targetReached: false, programChanges }
        const { targetReached } = await programs.completeDay(liveDay.programId, liveDay.dayId)
        return { targetReached, programChanges }
      },
    )
  },

  /**
   * Saves an edited finished workout: the draft's difference from what is
   * stored, written in one transaction (`planEdit` decides the writes). Only
   * changed rows are written and marked dirty. Never touches the workout's
   * status, timing, program link or name, nor any `programs` row.
   */
  async saveEdit(workoutId: string, draft: WorkoutEditDraft): Promise<void> {
    await db.transaction(
      'rw',
      [db.workouts, db.workoutExercises, db.sets, db.settings, db.syncState],
      async () => {
        const workout = await db.workouts.get(workoutId)
        if (!workout || workout.deletedAt != null) throw new Error('Workout not found')
        if (workout.status !== 'finished') throw new Error('Workout is not finished')
        const stored = await workouts.loadSession(workoutId)
        if (!stored) throw new Error('Workout not found')

        const timestamp = now()
        for (const write of planEdit(stored, draft, workout.finishedAt ?? timestamp)) {
          const table = db[write.table] as Table<{ id: string } & Record<string, unknown>, string>
          if (write.op === 'create') {
            await table.put({
              ...write.row,
              createdAt: timestamp,
              updatedAt: timestamp,
              deletedAt: null,
            })
            await markDirty(write.table, write.row.id)
            continue
          }
          const row = await table.get(write.id)
          if (!row) throw new Error('Row not found')
          if (write.op === 'delete') {
            await table.put({ ...row, deletedAt: timestamp, updatedAt: timestamp })
          } else {
            const next: Record<string, unknown> = { ...row, ...write.fields, updatedAt: timestamp }
            for (const key of Object.keys(write.fields)) {
              if (next[key] === undefined) delete next[key]
            }
            await table.put(next as { id: string } & Record<string, unknown>)
          }
          await markDirty(write.table, write.id)
        }
      },
    )
  },

  /** Freezes the workout clock at `at`. No write unless in progress and running. */
  async pause(id: string, at: number): Promise<void> {
    await db.transaction('rw', db.workouts, db.settings, db.syncState, async () => {
      const row = await db.workouts.get(id)
      if (!row || row.deletedAt != null || row.status !== 'in_progress' || row.pausedAt != null) {
        return
      }
      await db.workouts.update(id, { pausedAt: at, updatedAt: now() })
      await markDirty('workouts', id)
    })
  },

  /** Unfreezes the clock at `at`, banking the closed pause. No write unless paused. */
  async resume(id: string, at: number): Promise<void> {
    await db.transaction('rw', db.workouts, db.settings, db.syncState, async () => {
      const row = await db.workouts.get(id)
      if (!row || row.deletedAt != null || row.status !== 'in_progress' || row.pausedAt == null) {
        return
      }
      await db.workouts.update(id, {
        pausedMs: (row.pausedMs ?? 0) + Math.max(0, at - row.pausedAt),
        pausedAt: null,
        updatedAt: now(),
      })
      await markDirty('workouts', id)
    })
  },

  /** Abandons an in-progress workout. No write otherwise. Never ticks the program day. */
  async discard(id: string): Promise<void> {
    await db.transaction('rw', db.workouts, db.settings, db.syncState, async () => {
      const row = await db.workouts.get(id)
      if (!row || row.deletedAt != null || row.status !== 'in_progress') return
      await db.workouts.update(id, { status: 'discarded', updatedAt: now() })
      await markDirty('workouts', id)
    })
  },
}
