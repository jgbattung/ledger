// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseBackup } from '@/db/backup/backupFile'
import { db } from '@/db/ledger'
import {
  dataTransfer,
  StaleRestoreError,
  WorkoutInProgressError,
  workouts,
  type BackupSnapshot,
} from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { BaseRecord } from '@/db/types'
import { addCopy, LAUNCH_BACKUPS, removeRows, rowOf, type BackupFile, type Row } from '@/test/launchBackups'

/** In Node, fake-indexeddb stores real Blobs, so photo bytes are compared too. */

const CLOCK = 1_800_000_000_000
const { finished, paused } = LAUNCH_BACKUPS

const encodeBlob = async (blob: Blob) => ({
  $blob: { type: blob.type, base64: Buffer.from(await blob.arrayBuffer()).toString('base64') },
})

/** Every row of every table, the outbox included, with photos as a backup file writes them. */
async function readDatabase(): Promise<Record<string, Row[]>> {
  const tables: Record<string, Row[]> = {}
  for (const table of db.tables) tables[table.name] = await table.toArray()
  for (const row of tables.photos) {
    for (const [key, value] of Object.entries(row)) if (value instanceof Blob) row[key] = await encodeBlob(value)
  }
  return tables
}

const read = (file: BackupFile) => parseBackup(JSON.stringify(file), dataTransfer.schema())

/** The rows go in as given: no repo, so no revision and no outbox marks. */
async function storeRows(file: BackupFile) {
  for (const [name, rows] of Object.entries(read(file).tables)) await db.table<BaseRecord>(name).bulkAdd(rows)
}

/** The state of the database that a restore must still find, as an export returns it. */
const currentState = async () => (await dataTransfer.exportSnapshot()).state

/** The file to restore: other rows than the phone's, with a paused workout. */
function incoming(change: (file: BackupFile) => void = () => {}): BackupFile {
  const file = paused()
  rowOf(file, 'programs', 'block').name = 'From the file'
  change(file)
  return file
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(CLOCK)
  await resetDb()
})

afterEach(() => vi.useRealTimers())

describe('dataTransfer.restoreSnapshot', () => {
  const stamp = (device: { generation: string; revision: number }) =>
    db.settings.update('settings', { device })

  /** As the previous build saves a program: no settings write, so no revision. */
  const renameAsPreviousBuild = async (at: number) => {
    const program = (await db.programs.get('block'))!
    await db.transaction('rw', db.programs, db.syncState, async () => {
      await db.programs.put({ ...program, name: 'Edited', updatedAt: at })
      await db.syncState.put({ table: 'programs', recordId: 'block', dirtyAt: at })
    })
  }

  /** The same photo with its first byte changed: same id, type and size. */
  const changePhotoByte = async (field: 'blob' | 'thumbnailBlob') => {
    const photo = (await db.photos.get('front'))!
    const bytes = new Uint8Array(await photo[field]!.arrayBuffer())
    bytes[0] ^= 1
    await db.photos.put({ ...photo, [field]: new Blob([bytes], { type: photo[field]!.type }) })
  }

  it.each<{
    when: string
    device?: false
    error?: typeof WorkoutInProgressError
    change: () => Promise<unknown>
  }>([
    {
      when: 'a workout was started',
      error: WorkoutInProgressError,
      change: async () => {
        await db.workouts.add(rowOf(paused(), 'workouts', 'w3') as never)
        await db.workoutExercises.add(rowOf(paused(), 'workoutExercises', 'e3') as never)
      },
    },
    { when: 'the revision moved', change: () => stamp({ generation: 'here', revision: 4 }) },
    { when: 'the generation changed', change: () => stamp({ generation: 'other', revision: 3 }) },
    { when: 'the previous build edited a program', change: () => renameAsPreviousBuild(CLOCK + 1) },
    { when: 'the previous build edited a program at a repeated clock value', change: () => renameAsPreviousBuild(CLOCK) },
    { when: 'the previous build replaced a photo', device: false, change: () => changePhotoByte('blob') },
    { when: 'the previous build replaced a thumbnail', device: false, change: () => changePhotoByte('thumbnailBlob') },
    { when: 'the phone was erased', change: () => db.transaction('rw', db.tables, () => Promise.all(db.tables.map((table) => table.clear()))) },
  ])('writes nothing when $when after the preview', async ({ device, error, change }) => {
    await storeRows(finished())
    if (device !== false) await stamp({ generation: 'here', revision: 3 })
    // Already waiting to sync, last written at this very clock value.
    await db.programs.update('block', { updatedAt: CLOCK })
    await db.syncState.put({ table: 'programs', recordId: 'block', dirtyAt: CLOCK })
    const expected = await currentState()
    await change()
    const before = await readDatabase()

    await expect(dataTransfer.restoreSnapshot(read(incoming()), expected)).rejects.toThrow(
      error ?? StaleRestoreError,
    )

    expect(await readDatabase()).toEqual(before)
  })

  it.each<{ file: string; tables: () => BackupFile }>([
    {
      file: 'a second active program',
      tables: () =>
        incoming((file) => {
          addCopy(file, 'programs', 'block', { id: 'second' })
          addCopy(file, 'programDays', 'a', { id: 'c', programId: 'second' })
        }),
    },
    { file: 'a finished workout with no finish time', tables: () => incoming((file) => delete rowOf(file, 'workouts', 'w0').finishedAt) },
    { file: 'a set that lost its check', tables: () => incoming((file) => delete rowOf(file, 'sets', 's0').completedAt) },
    {
      file: 'a workout in progress that lost its exercises',
      tables: () =>
        incoming((file) => {
          removeRows(file, 'workoutExercises', 'e3')
          removeRows(file, 'sets', 's4', 's5')
        }),
    },
    {
      file: 'a workout in progress with only a deleted exercise',
      tables: () => incoming((file) => (rowOf(file, 'workoutExercises', 'e3').deletedAt = 1)),
    },
    {
      file: 'a photo in place of a workout\'s targets',
      tables: () =>
        incoming((file) => (rowOf(file, 'workoutExercises', 'e0').targetsSnapshot = new Blob(['photo'], { type: 'image/jpeg' }))),
    },
    {
      file: 'a workout with an empty id',
      tables: () =>
        incoming((file) => {
          rowOf(file, 'workouts', 'w0').id = ''
          rowOf(file, 'workoutExercises', 'e0').workoutId = ''
        }),
    },
    {
      file: 'a program with every day already done',
      tables: () => incoming((file) => (rowOf(file, 'programs', 'block').completedDayIds = ['a', 'b'])),
    },
    {
      file: 'a workout on a day of another program',
      tables: () =>
        incoming((file) => {
          rowOf(file, 'programs', 'winter').deletedAt = null
          rowOf(file, 'programDays', 'winter-day').deletedAt = null
          rowOf(file, 'workouts', 'w3').programId = 'winter'
        }),
    },
    { file: 'a workout with a day but no program', tables: () => incoming((file) => delete rowOf(file, 'workouts', 'w3').programId) },
    {
      file: 'a workout from a cycle its program has not reached',
      tables: () => incoming((file) => (rowOf(file, 'workouts', 'w3').cycleIndexAtTime = 2)),
    },
  ])('writes nothing when the rows hold $file', async ({ tables }) => {
    await storeRows(finished())
    const expected = await currentState()
    const before = await readDatabase()
    // Straight to the transaction: the file reader would refuse these rows first.
    const { photos } = read(incoming()).tables
    const snapshot = { ...tables(), tables: { ...tables().tables, photos } } as unknown as BackupSnapshot

    await expect(dataTransfer.restoreSnapshot(snapshot, expected)).rejects.toThrow(
      'The backup rows are not valid',
    )

    expect(await readDatabase()).toEqual(before)
  })

  it('leaves every table and the outbox as they were when a write fails partway', async () => {
    await storeRows(finished())
    const expected = await currentState()
    const before = await readDatabase()
    const fail = () => {
      throw new Error('forced')
    }
    // Rows of other tables are already replaced when the photos are written.
    db.photos.hook('creating', fail)
    try {
      await expect(dataTransfer.restoreSnapshot(read(incoming()), expected)).rejects.toThrow('forced')
    } finally {
      db.photos.hook('creating').unsubscribe(fail)
    }

    expect(await readDatabase()).toEqual(before)
  })

  const FILE_DATES = { lastExportAt: 1_790_000_000_001, reminderSnoozedUntil: 1_790_000_000_002, lastSyncedAt: 1_790_000_000_003 }
  const OWN_DATES = { lastExportAt: 1_795_000_000_001, reminderSnoozedUntil: 1_795_000_000_002, lastSyncedAt: 1_795_000_000_003 }

  it.each([
    { phone: 'with its own backup dates', dates: OWN_DATES },
    { phone: 'that never made a backup', dates: undefined },
  ])('brings back every row and photo, and keeps the backup dates of a phone $phone', async ({ dates }) => {
    const { lastSyncedAt, ...backup } = dates ?? {}
    const sync = lastSyncedAt === undefined ? {} : { lastSyncedAt }
    await storeRows(finished())
    await db.settings.update('settings', {
      device: { generation: 'here', revision: 3 },
      backup,
      sync: { autoSyncEnabled: true, lastPulledAt: { sets: 9 }, ...sync },
    })
    await db.syncState.put({ table: 'programs', recordId: 'gone', dirtyAt: 1 })
    const file = incoming(({ tables: { settings: [row] } }) => {
      row.backup = { lastExportAt: FILE_DATES.lastExportAt, reminderSnoozedUntil: FILE_DATES.reminderSnoozedUntil }
      row.sync.lastSyncedAt = FILE_DATES.lastSyncedAt
    })

    await dataTransfer.restoreSnapshot(read(file), await currentState())

    const { syncState, settings, ...restored } = await readDatabase()
    const { settings: [fileSettings], ...fileTables } = file.tables
    const byId = (rows: Row[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
    for (const [table, rows] of Object.entries(fileTables)) expect(restored[table], table).toEqual(byId(rows))
    expect((await workouts.getInProgress())?.id).toBe('w3')

    // Strict, so a date left as an undefined key counts as filled in.
    expect(settings).toStrictEqual([
      {
        ...fileSettings,
        backup,
        sync: { autoSyncEnabled: false, lastPulledAt: {}, ...sync },
        device: { generation: expect.any(String), revision: 0 },
      },
    ])
    expect(settings[0].device.generation).not.toBe('here')

    const marks = syncState.map(({ table, recordId }) => `${table}/${recordId}`)
    const rows = Object.entries(file.tables).flatMap(([table, list]) => list.map(({ id }) => `${table}/${id}`))
    expect(marks.sort()).toEqual(rows.sort())
  })
})
