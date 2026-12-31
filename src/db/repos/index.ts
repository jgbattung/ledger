/**
 * Single import surface for repos - components go through `@/db/repos`,
 * never `@/db/ledger` tables directly.
 */
export { customExercises } from '@/db/repos/customExercises'
export { exerciseMeta } from '@/db/repos/exerciseMeta'
export { programs } from '@/db/repos/programs'
export type { ProgramTree } from '@/db/repos/programs'
export { programDays } from '@/db/repos/programDays'
export { programExercises } from '@/db/repos/programExercises'
export { workouts, WorkoutInProgressError } from '@/db/repos/workouts'
export type { CycleRunStats, ExerciseHistoryByExercise, ExerciseHistoryEntry, WorkoutEditDraft, WorkoutSession } from '@/db/repos/workouts'
export { workoutExercises } from '@/db/repos/workoutExercises'
export { sets } from '@/db/repos/sets'
export { bodyMetrics } from '@/db/repos/bodyMetrics'
export { photos } from '@/db/repos/photos'
export { dataTransfer, sameState, StaleRestoreError } from '@/db/repos/dataTransfer'
export type { BackupSchema, BackupSnapshot, DestinationState } from '@/db/repos/dataTransfer'
export { settings, isCustomized } from '@/db/repos/settings'
export type { LocalRevision } from '@/db/types'
export { markDirty, clearDirty } from '@/db/repos/syncState'
