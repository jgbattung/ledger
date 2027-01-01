import { db } from '@/db/ledger'
import { createRepo } from '@/db/repos/base'
import type { CustomExercise, ExerciseRef } from '@/db/types'

export const customExercises = {
  ...createRepo<CustomExercise>(db.customExercises, 'customExercises'),

  /** Every row, soft-deleted included. Only the store's boot hydration
   * uses this: deleted exercises must keep resolving to their real name. */
  async listAll(): Promise<CustomExercise[]> {
    return db.customExercises.toArray()
  },

  /** True for a custom exercise set as Unilateral. Includes soft-deleted
   * rows: a saved program can still use a deleted exercise. */
  async isUnilateral(ref: ExerciseRef): Promise<boolean> {
    if (ref.source === 'db') return false
    return (await db.customExercises.get(ref.exerciseId))?.unilateral === true
  },
}
