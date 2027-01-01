/**
 * What a finished workout changed in its program day (LG-085). Pure: no Dexie,
 * no repo.
 */
import type { ExerciseRef, ProgramExercise, Set as SetRecord, WorkoutExercise } from '@/db/types'
import { TARGET_LIMITS } from '@/programs/limits'
import { isCountedSet } from '@/workouts/model'

/** An earlier exercise of the workout: where an added one goes in the day. */
type Anchor = { programExerciseId?: string; exerciseRef: ExerciseRef }

/** In `sets` and `remove`, `exerciseRef` is the exercise the program row has now. */
export type DayChange =
  | { kind: 'swap'; programExerciseId: string; from: ExerciseRef; to: ExerciseRef }
  | { kind: 'sets'; programExerciseId: string; exerciseRef: ExerciseRef; from: number; to: number }
  | {
      kind: 'add'
      exerciseRef: ExerciseRef
      workingSets: number
      repMin: number
      repMax: number
      /** Nearest first. */
      after: Anchor[]
    }
  | {
      kind: 'remove'
      programExerciseId: string
      exerciseRef: ExerciseRef
      /** The program row's `updatedAt` as Finish read it. */
      rowUpdatedAt: number
    }

const exerciseKey = (ref: ExerciseRef) => `${ref.source}:${ref.exerciseId}`

const sameExercise = (a: ExerciseRef, b: ExerciseRef) => exerciseKey(a) === exerciseKey(b)

const clamp = (value: number, { min, max }: { min: number; max: number }) =>
  Math.min(max, Math.max(min, value))

/**
 * `rows` are all exercise rows of the workout with all their sets, deleted ones
 * included and unchecked sets not yet dropped. `programRows` are the live rows
 * of the program day, in order. A planned row or set is one stamped with
 * `startedAt`: whatever was added during the workout carries a later time.
 */
export function findDayChanges(
  startedAt: number,
  rows: { exercise: WorkoutExercise; sets: SetRecord[] }[],
  programRows: ProgramExercise[],
): DayChange[] {
  const ordered = [...rows].sort((a, b) => a.exercise.orderIndex - b.exercise.orderIndex)
  const planned = ordered.filter(({ exercise }) => exercise.createdAt === startedAt)
  const originalOf = (exercise: WorkoutExercise) => exercise.swappedFrom ?? exercise.exerciseRef

  const unmatched = [...programRows]
  const matches = new Map<string, ProgramExercise>()
  for (const { exercise } of planned) {
    const index = unmatched.findIndex((row) => sameExercise(row.exerciseRef, originalOf(exercise)))
    if (index >= 0) matches.set(exercise.id, unmatched.splice(index, 1)[0])
  }

  const removed = planned.filter(({ exercise }) => exercise.deletedAt != null)
  const removedKeys = new Set(removed.map(({ exercise }) => exerciseKey(originalOf(exercise))))
  const live = ordered.filter(({ exercise }) => exercise.deletedAt == null)
  const addedAgain = new Set<string>()
  const changes: DayChange[] = []

  for (const [index, { exercise, sets }] of live.entries()) {
    if (exercise.createdAt === startedAt) {
      const row = matches.get(exercise.id)
      if (!row) continue
      if (!sameExercise(exercise.exerciseRef, originalOf(exercise))) {
        changes.push({
          kind: 'swap',
          programExerciseId: row.id,
          from: row.exerciseRef,
          to: exercise.exerciseRef,
        })
      }
      const working = sets.filter((set) => set.type === 'working')
      const start = working.filter((set) => set.createdAt === startedAt).length
      const count = working.filter((set) => set.deletedAt == null).length
      const to = Math.min(count, TARGET_LIMITS.sets.max)
      if (count > 0 && count !== start && row.workingSets === start && to !== start) {
        changes.push({
          kind: 'sets',
          programExerciseId: row.id,
          exerciseRef: row.exerciseRef,
          from: start,
          to,
        })
      }
    } else if (removedKeys.has(exerciseKey(exercise.exerciseRef))) {
      addedAgain.add(exerciseKey(exercise.exerciseRef))
    } else {
      const reps = sets.filter(isCountedSet).map((set) => set.reps)
      if (reps.length === 0) continue
      changes.push({
        kind: 'add',
        exerciseRef: exercise.exerciseRef,
        workingSets: clamp(reps.length, TARGET_LIMITS.sets),
        repMin: clamp(Math.min(...reps), TARGET_LIMITS.reps),
        repMax: clamp(Math.max(...reps), TARGET_LIMITS.reps),
        after: live
          .slice(0, index)
          .reverse()
          .map(({ exercise: earlier }) => ({
            programExerciseId: matches.get(earlier.id)?.id,
            exerciseRef: earlier.exerciseRef,
          })),
      })
    }
  }

  const gone = removed
    .filter(({ exercise }) => !addedAgain.has(exerciseKey(originalOf(exercise))))
    .map(({ exercise }) => matches.get(exercise.id))
  for (const row of programRows) {
    if (!gone.includes(row)) continue
    changes.push({
      kind: 'remove',
      programExerciseId: row.id,
      exerciseRef: row.exerciseRef,
      rowUpdatedAt: row.updatedAt,
    })
  }
  return changes
}
