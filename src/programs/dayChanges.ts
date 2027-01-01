/**
 * What a finished workout changed in its program day (LG-085). Pure: no Dexie,
 * no repo.
 */
import type { ExerciseRef, ProgramExercise, Set as SetRecord, WorkoutExercise } from '@/db/types'
import { TARGET_LIMITS } from '@/programs/limits'
import { isCountedSet } from '@/workouts/model'

/** An earlier exercise of the workout: where an added one goes in the day. */
type Anchor = { programExerciseId?: string; exerciseRef: ExerciseRef }

/** The targets a swap keeps. */
type Targets = Pick<ProgramExercise, 'workingSets' | 'repMin' | 'repMax'>

/** In `sets` and `remove`, `exerciseRef` is the exercise the program row has now. */
export type DayChange =
  | {
      kind: 'swap'
      programExerciseId: string
      from: ExerciseRef
      to: ExerciseRef
      /** Set by the sheet when its row states the kept targets; Finish leaves it out. */
      shownTargets?: Targets
    }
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

/** A row of the updated day: a program row, or the targets of a new one. */
export type DayRow =
  | ProgramExercise
  | (Pick<ProgramExercise, 'exerciseRef' | 'workingSets' | 'repMin' | 'repMax'> & { id?: undefined })

export type DayProblem =
  | { kind: 'stale' }
  | { kind: 'empty' }
  | { kind: 'twice'; exerciseRef: ExerciseRef }

/** True when the row a pick targets is still as the pick expects it. */
function stillFits(change: DayChange, dayRows: ProgramExercise[]): boolean {
  if (change.kind === 'add') return true
  const row = dayRows.find((candidate) => candidate.id === change.programExerciseId)
  if (!row) return false
  if (change.kind === 'swap') {
    // Only what the sheet stated: other edits of the row are kept by the swap.
    const shown = change.shownTargets
    return (
      sameExercise(row.exerciseRef, change.from) &&
      (!shown ||
        (row.workingSets === shown.workingSets &&
          row.repMin === shown.repMin &&
          row.repMax === shown.repMax))
    )
  }
  if (!sameExercise(row.exerciseRef, change.exerciseRef)) return false
  // A removal deletes the whole row, so any later edit of it counts.
  return change.kind === 'sets'
    ? row.workingSets === change.from
    : row.updatedAt === change.rowUpdatedAt
}

/**
 * The day after the picked changes, or why they cannot be saved. `dayRows` are
 * the live rows of the day, in order. The sheet and the write both use this.
 */
export function applyDayChanges(
  dayRows: ProgramExercise[],
  picks: DayChange[],
): { rows: DayRow[]; problem?: undefined } | { rows?: undefined; problem: DayProblem } {
  if (!picks.every((pick) => stillFits(pick, dayRows))) return { problem: { kind: 'stale' } }

  const rows: DayRow[] = dayRows.flatMap((row) => {
    let next = row
    for (const pick of picks) {
      if (pick.kind === 'add' || pick.programExerciseId !== row.id) continue
      if (pick.kind === 'remove') return []
      next =
        pick.kind === 'swap'
          ? { ...next, exerciseRef: pick.to }
          : { ...next, workingSets: pick.to }
    }
    return [next]
  })

  // In workout order, so an addition placed earlier can anchor the next one.
  for (const pick of picks) {
    if (pick.kind !== 'add') continue
    let at = 0
    for (const anchor of pick.after) {
      let index = rows.findIndex(
        (row) => row.id != null && row.id === anchor.programExerciseId,
      )
      if (index < 0) {
        index = rows.findIndex((row) => sameExercise(row.exerciseRef, anchor.exerciseRef))
      }
      if (index >= 0) {
        at = index + 1
        break
      }
    }
    const { exerciseRef, workingSets, repMin, repMax } = pick
    rows.splice(at, 0, { exerciseRef, workingSets, repMin, repMax })
  }

  if (rows.length === 0) return { problem: { kind: 'empty' } }
  const seen = new Set<string>()
  for (const { exerciseRef } of rows) {
    if (seen.has(exerciseKey(exerciseRef))) return { problem: { kind: 'twice', exerciseRef } }
    seen.add(exerciseKey(exerciseRef))
  }
  return { rows }
}
