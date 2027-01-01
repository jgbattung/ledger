import { db } from '@/db/ledger'
import { now } from '@/db/ids'
import { createRepo } from '@/db/repos/base'
import { customExercises } from '@/db/repos/customExercises'
import { markDirty } from '@/db/repos/syncState'
import { workouts } from '@/db/repos/workouts'
import { canCheck, nextSetFields } from '@/workouts/model'
import type { Set as SetRecord } from '@/db/types'

const baseRepo = createRepo<SetRecord>(db.sets, 'sets')

export type SetFields = Partial<
  Pick<SetRecord, 'weight' | 'reps' | 'partialReps' | 'unilateral' | 'rir' | 'rirIsPlus' | 'completedAt'>
> & {
  /** Soft-deletes the row in the same transaction as the rest of its batch. */
  deletedAt?: number
}

async function liveSets(workoutExerciseId: string): Promise<SetRecord[]> {
  const rows = await db.sets.where('workoutExerciseId').equals(workoutExerciseId).toArray()
  return rows.filter((set) => set.deletedAt == null).sort((a, b) => a.orderIndex - b.orderIndex)
}

export type WarmupFields = Pick<SetRecord, 'weight' | 'reps'>

const LOGGED_FIELDS = [
  'weight',
  'reps',
  'partialReps',
  'unilateral',
  'rir',
  'rirIsPlus',
  'completedAt',
  'deletedAt',
] as const

/** Plain values by identity, `unilateral` by the values of its sides. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  return Object.keys({ ...left, ...right }).every((key) => left[key] === right[key])
}

/** True when the stored row already holds every patched field; `undefined` means "no such key". */
function isUnchanged(row: SetRecord, patch: SetFields): boolean {
  return Object.entries(patch).every(([key, value]) =>
    value === undefined ? !(key in row) : sameValue(row[key as keyof SetRecord], value),
  )
}

export const sets = {
  ...baseRepo,

  /** Live working sets of a workout exercise in order (warm-ups are separate). */
  async listByWorkoutExercise(workoutExerciseId: string): Promise<SetRecord[]> {
    return (await liveSets(workoutExerciseId)).filter((set) => set.type === 'working')
  },

  /**
   * Appends a working set. `orderIndex` is the last live index + 1 (never the
   * row count, which collides after a removal); weight and RIR are copied
   * from the previous row and reps start blank. When last session has a row
   * at the new position, weight and reps come from it instead (LIB-10).
   */
  async add(workoutExerciseId: string): Promise<SetRecord> {
    return db.transaction(
      'rw',
      [db.sets, db.workouts, db.workoutExercises, db.customExercises, db.settings, db.syncState],
      async () => {
        const existing = await sets.listByWorkoutExercise(workoutExerciseId)
        const exercise = await db.workoutExercises.get(workoutExerciseId)
        const previous = exercise
          ? await workouts.previousSets(exercise.exerciseRef, exercise.workoutId)
          : []
        const unilateral = exercise
          ? await customExercises.isUnilateral(exercise.exerciseRef)
          : false
        const fields = nextSetFields(existing, previous, unilateral)
        return baseRepo.create({ workoutExerciseId, ...fields })
      },
    )
  },

  /** Appends one warm-up row at the next warm-up orderIndex (its own sequence). */
  async addWarmup(workoutExerciseId: string, fields: WarmupFields): Promise<SetRecord> {
    return db.transaction('rw', [db.sets, db.settings, db.syncState], async () => {
      const warmups = (await liveSets(workoutExerciseId)).filter((set) => set.type === 'warmup')
      const last = warmups[warmups.length - 1]
      return baseRepo.create({
        workoutExerciseId,
        orderIndex: last ? last.orderIndex + 1 : 0,
        type: 'warmup',
        rir: 0,
        rirIsPlus: false,
        ...fields,
      })
    })
  },

  /** Writes only the logged fields of a set. */
  async patch(id: string, fields: SetFields): Promise<void> {
    await sets.patchMany([[id, fields]])
  },

  /**
   * Writes the logged fields of several sets in one transaction, so a batch
   * (an L/R toggle, a flush) never lands half-applied. A field passed as
   * `undefined` is removed from the row, not stored as an undefined key.
   * Checking a set needs at least one rep. A row that is missing, deleted or
   * already holds the values is left alone: no stamp, no sync mark.
   */
  async patchMany(entries: ReadonlyArray<readonly [string, SetFields]>): Promise<void> {
    if (entries.length === 0) return
    await db.transaction('rw', db.sets, db.settings, db.syncState, async () => {
      const timestamp = now()
      for (const [id, fields] of entries) {
        const patch: SetFields = {}
        for (const key of LOGGED_FIELDS) if (key in fields) (patch as Record<string, unknown>)[key] = fields[key]
        const row = await db.sets.get(id)
        if (!row || row.deletedAt != null) continue
        if (typeof patch.completedAt === 'number' && !canCheck({ ...row, ...patch })) {
          throw new Error('A set needs at least 1 rep to be checked')
        }
        if (isUnchanged(row, patch)) continue
        await db.sets.update(id, { ...patch, updatedAt: timestamp })
        await markDirty('sets', id)
      }
    })
  },

  /** Stamps or clears `completedAt`. Completing needs at least one rep. */
  async setCompleted(id: string, completed: boolean): Promise<void> {
    await db.transaction('rw', db.sets, db.settings, db.syncState, async () => {
      const set = await db.sets.get(id)
      if (!set || set.deletedAt != null) throw new Error('Set not found')
      if (completed && !canCheck(set)) throw new Error('A set needs at least 1 rep to be checked')
      const timestamp = now()
      const next = { ...set, updatedAt: timestamp }
      if (completed) next.completedAt = timestamp
      else delete next.completedAt
      await db.sets.put(next)
      await markDirty('sets', id)
    })
  },
}
