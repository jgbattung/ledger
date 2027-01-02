/**
 * Record shapes for the `ledger` Dexie database (PRD §3). Every synced
 * record mixes in `BaseRecord` (client UUID id, ms-epoch timestamps, soft
 * delete). Weights are always plain `number` in kg - unit conversion is a
 * display-boundary concern, not a data-layer one (PRD §3.13).
 */

import type { Equipment, Mechanic, Muscle } from '@/exercises/types'

/** Reference to an exercise, which may live in the Ledger-owned read-only
 * JSON catalog (`source: 'db'`, LG-047 - curated dataset, permanent IDs)
 * or in the user's `customExercises` table. */
export type ExerciseRef = {
  source: 'db' | 'custom'
  exerciseId: string
}

/** Fields present on every synced (non-syncState) record. */
export type BaseRecord = {
  id: string
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export type WorkoutStatus = 'in_progress' | 'finished' | 'discarded'
export type SetType = 'warmup' | 'working'
export type BodyMetricType = 'bodyweight' | 'custom'
export type PhotoPose = 'front' | 'side' | 'back'
export type Unit = 'kg' | 'lb'
export type Theme = 'light' | 'dark' | 'system'
export type WeekStart = 'mon' | 'sun'

export type CustomExercise = BaseRecord & {
  name: string
  primaryMuscles: Muscle[]
  secondaryMuscles: Muscle[]
  equipmentTag?: Equipment
  mechanic?: Mechanic
  notes?: string
  /** Only `true` is stored; absent means Bilateral. */
  unilateral?: boolean
}

export type ExerciseMeta = BaseRecord & {
  source: ExerciseRef['source']
  exerciseId: string
  isFavorite: boolean
  lastUsed?: {
    weight: number
    reps: number
    unit: Unit
    at: number
  }
}

export type Program = BaseRecord & {
  name: string
  notes?: string
  isActive: boolean
  isArchived: boolean
  currentDayIndex: number
  /** ids of days done in the current pass (LG-021). Absent = none. */
  completedDayIds?: string[]
  /** Completed rotations (full passes). Advances only in the programs repo (LG-024). */
  currentCycleIndex: number
  /** Planned number of cycles/weeks; absent = no target (LG-024). */
  targetCycleCount?: number
}

export type ProgramDay = BaseRecord & {
  programId: string
  orderIndex: number
  name: string
  /** @deprecated derived via isRestDay(); never written (Q8) */
  isRestDay?: boolean
  notes?: string
}

export type ProgramExercise = BaseRecord & {
  programDayId: string
  orderIndex: number
  exerciseRef: ExerciseRef
  /** Targets stay blank until set in LG-052's drawer (Q9). */
  workingSets?: number
  repMin?: number
  repMax?: number
  rirTarget?: number
  restSeconds?: number
  warmupSetCount?: number
  notes?: string
}

export type Workout = BaseRecord & {
  programId?: string
  programDayId?: string
  name: string
  startedAt: number
  finishedAt?: number
  status: WorkoutStatus
  notes?: string
  cycleIndexAtTime?: number
  /** Program name at start time (snapshot; history never reads live program rows). */
  programName?: string
  /** Epoch ms the current pause began; null or absent while the clock runs (LG-011). */
  pausedAt?: number | null
  /** Total ms of closed pauses; excluded from the workout's duration (LG-011). */
  pausedMs?: number
}

/** Program targets copied onto a workout exercise at start (LOG-5). */
export type TargetsSnapshot = {
  workingSets?: number
  repMin?: number
  repMax?: number
  rirTarget?: number
  restSeconds?: number
  warmupSetCount?: number
  notes?: string
}

export type WorkoutExercise = BaseRecord & {
  workoutId: string
  orderIndex: number
  exerciseRef: ExerciseRef
  notes?: string
  targetsSnapshot?: TargetsSnapshot
  swappedFrom?: ExerciseRef
}

export type Set = BaseRecord & {
  workoutExerciseId: string
  orderIndex: number
  type: SetType
  weight: number
  reps: number
  rir: number
  rirIsPlus: boolean
  partialReps?: number
  unilateral?: {
    leftWeight: number
    leftReps: number
    rightWeight: number
    rightReps: number
    leftPartialReps?: number
    rightPartialReps?: number
  }
  completedAt?: number
}

export type BodyMetric = BaseRecord & {
  type: BodyMetricType
  customName?: string
  value: number
  measuredAt: number
}

export type Photo = BaseRecord & {
  pose: PhotoPose
  takenAt: number
  blob: Blob
  thumbnailBlob?: Blob
}

/** One Dashboard widget below today's card (LG-072); each type at most once. */
export type WidgetConfig =
  | { type: 'consistency' | 'volume' | 'records' | 'muscles' | 'recent' | 'bodyweight' }
  | { type: 'exercise'; exerciseRef: ExerciseRef }

/** Never exported. `generation` changes on erase and restore, `revision` on every user edit. */
export type LocalRevision = { generation: string | null; revision: number }

export type Settings = BaseRecord & {
  id: 'settings'
  defaultRir: number
  defaultRestSeconds: number
  defaultWarmupSetCount: number
  unit: Unit
  theme: Theme
  weekStartsOn: WeekStart
  dashboardWidgets: WidgetConfig[]
  /** When the layout was first changed. The defaults show while it is unset. */
  dashboardCustomizedAt?: number
  backup: {
    lastExportAt?: number
    reminderSnoozedUntil?: number
  }
  sync: {
    autoSyncEnabled: boolean
    lastSyncedAt?: number
    /** The server position this device has downloaded up to, by account. */
    lastPulledAt: Record<string, number>
  }
  /** This phone's local revision. Absent until the first edit of a row made before it existed. */
  device?: { generation: string; revision: number }
}

/** Local-only outbox row for the future sync engine (M7). Never replicated,
 * never soft-deleted, and carries no id/timestamps/deletedAt of its own. */
export type SyncStateRow = {
  table: string
  recordId: string
  dirtyAt: number
  /**
   * The row's last real edit, set only when sync moved `updatedAt` past it.
   * Without it, the edit time is `updatedAt`.
   */
  editedAt?: number
  /**
   * Absent: waiting to upload, with an edit the account does not have.
   * `yields`: waiting, but only for a repair or a first sync.
   * `sent`: not waiting, kept only to remember `editedAt`.
   */
  state?: 'yields' | 'sent'
}
