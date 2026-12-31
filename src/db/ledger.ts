import Dexie from 'dexie'
import type { Table } from 'dexie'
import type {
  BodyMetric,
  CustomExercise,
  ExerciseMeta,
  Photo,
  Program,
  ProgramDay,
  ProgramExercise,
  Set,
  Settings,
  SyncStateRow,
  Workout,
  WorkoutExercise,
} from '@/db/types'

const SCHEMA_VERSION = 1
// Dexie reserves ten native versions per logical schema version.
export const NATIVE_VERSION = SCHEMA_VERSION * 10

// Dexie retries VersionError without a version, then may patch the installed
// schema. Pin the actual open even if another tab upgraded after discovery.
const installedStorage = {
  open(name: string, version?: number) {
    if (version !== NATIVE_VERSION) {
      throw new DOMException('Unsupported database version', 'InvalidStateError')
    }
    const request = indexedDB.open(name, version)
    request.addEventListener('upgradeneeded', (event) => {
      // Only a fresh install is authorized to create the launch schema.
      if (event.oldVersion !== 0) {
        event.stopImmediatePropagation()
        request.transaction!.abort()
      }
    })
    return request
  },
  databases: () => indexedDB.databases(),
  deleteDatabase: (name: string) => indexedDB.deleteDatabase(name),
}

/**
 * The `ledger` Dexie database. Schema v1 declares every table from PRD
 * §3.2-3.12 plus the local-only `syncState` outbox (§3.14). `exercises`
 * (§3.1) is bundled read-only JSON, not a Dexie table (LG-004).
 *
 * Components never touch these tables directly - all access goes through
 * `src/db/repos/*`.
 */
export class Ledger extends Dexie {
  customExercises!: Table<CustomExercise, string>
  exerciseMeta!: Table<ExerciseMeta, string>
  programs!: Table<Program, string>
  programDays!: Table<ProgramDay, string>
  programExercises!: Table<ProgramExercise, string>
  workouts!: Table<Workout, string>
  workoutExercises!: Table<WorkoutExercise, string>
  sets!: Table<Set, string>
  bodyMetrics!: Table<BodyMetric, string>
  photos!: Table<Photo, string>
  settings!: Table<Settings, string>
  syncState!: Table<SyncStateRow, [string, string]>

  constructor() {
    super('ledger', { indexedDB: installedStorage })
    this.version(SCHEMA_VERSION).stores({
      customExercises: 'id, deletedAt',
      exerciseMeta: 'id, [source+exerciseId], deletedAt',
      programs: 'id, deletedAt',
      programDays: 'id, programId, deletedAt',
      programExercises: 'id, programDayId, deletedAt',
      workouts: 'id, status, startedAt, deletedAt',
      workoutExercises: 'id, workoutId, deletedAt',
      sets: 'id, workoutExerciseId, deletedAt',
      bodyMetrics: 'id, deletedAt',
      photos: 'id, deletedAt',
      settings: 'id',
      syncState: '[table+recordId], table',
    })
  }
}

export const db = new Ledger()
