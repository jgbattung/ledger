import Dexie from 'dexie'
import { tablesAreValid } from '@/db/backup/validateTables'
import { db } from '@/db/ledger'
import { newId, now } from '@/db/ids'
import { isCustomized, settings } from '@/db/repos/settings'
import { workouts, WorkoutInProgressError } from '@/db/repos/workouts'
import type { BaseRecord, LocalRevision, Settings } from '@/db/types'
import { withAccountLock } from '@/lib/accountLock'
import { STORAGE_KEYS } from '@/lib/storageKeys'

export type BackupSnapshot = {
  schemaVersion: number
  exportedAt: number
  /** Every user table by name, rows as stored. */
  tables: Record<string, BaseRecord[]>
}

export type BackupSchema = { schemaVersion: number; tableNames: string[] }

/** What a restore would replace. In memory only: never stored, never exported. */
export type DestinationState = LocalRevision & { content: string }

/** The phone changed after the preview that a restore was confirmed on. */
export class StaleRestoreError extends Error {
  constructor() {
    super('The data changed after the restore preview')
  }
}

type Tables = Record<string, BaseRecord[]>

/** By exclusion, so a table added later is backed up without edits here. */
const userTables = () => db.tables.filter((table) => table.name !== 'syncState')

const userTableNames = () => userTables().map((table) => table.name)

/** Every user table's rows in key order. Call inside a transaction over them. */
async function readUserTables(): Promise<Tables> {
  const tables: Tables = {}
  for (const table of userTables()) tables[table.name] = await table.toArray()
  return tables
}

/** A Blob as its type and the SHA-256 of its bytes, so photos are not held twice. */
async function blobMark(blob: Blob): Promise<[string, string]> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
  return [blob.type, hex.join('')]
}

async function comparable(table: string, row: BaseRecord): Promise<object> {
  // `device` is compared on its own; `backup` is bookkeeping a restore keeps.
  const { device: _device, backup: _backup, ...fields } = row as BaseRecord & Partial<Settings>
  const kept: object = table === 'settings' ? fields : row
  const entries = Object.entries(kept).map(async ([key, value]: [string, unknown]) => [
    key,
    value instanceof Blob ? await blobMark(value) : value,
  ])
  return Object.fromEntries(await Promise.all(entries))
}

/**
 * The revision, and the stored rows themselves: a tab running the previous
 * build edits and restores without stamping, and its timestamps can repeat.
 * No Dexie call, so it can run under `Dexie.waitFor`.
 */
async function buildState(tables: Tables): Promise<DestinationState> {
  const content = await Promise.all(
    Object.entries(tables).map(async ([name, rows]) => [
      name,
      await Promise.all(rows.map((row) => comparable(name, row))),
    ]),
  )
  const device = (tables.settings[0] as Settings | undefined)?.device
  return {
    generation: device?.generation ?? null,
    revision: device?.revision ?? 0,
    content: JSON.stringify(content),
  }
}

export const sameState = (a: DestinationState, b: DestinationState) =>
  a.generation === b.generation && a.revision === b.revision && a.content === b.content

/** Whole-database operations: the backup read and restore (DATA-4) and the erase (DATA-6). */
export const dataTransfer = {
  /** What a backup file must match to be restored into this database. */
  schema(): BackupSchema {
    return { schemaVersion: db.verno, tableNames: userTableNames() }
  },

  /** The state a restore preview is confirmed against, and whether anything would be lost. */
  async inspectDestination(): Promise<{ state: DestinationState; populated: boolean }> {
    await settings.getOrInit()
    const tables = await db.transaction('r', userTables(), readUserTables)
    const populated = Object.entries(tables).some(([name, rows]) =>
      name === 'settings' ? (rows as Settings[]).some(isCustomized) : rows.length > 0,
    )
    return { state: await buildState(tables), populated }
  },

  /**
   * Reads every user table at one point in time, soft-deleted rows included.
   * The settings row is returned without `device` and with `lastExportAt` set
   * to this export, so a restored backup knows its own date. A backup holds no
   * sync position. A row that sync moved is dated with its last real edit, or a
   * restore would make the move count as a later one. `state` is what was read,
   * for the restore that the export protects. Writes nothing.
   */
  async exportSnapshot(): Promise<BackupSnapshot & { state: DestinationState }> {
    const [tables, marks] = await db.transaction('r', db.tables, async () => [
      await readUserTables(),
      await db.syncState.toArray(),
    ] as const)
    const state = await buildState(tables)

    const exportedAt = now()
    tables.settings = (tables.settings as Settings[]).map(({ device: _device, ...row }) => ({
      ...row,
      backup: { ...row.backup, lastExportAt: exportedAt },
      sync: { ...row.sync, lastPulledAt: {} },
    }))
    for (const { table, recordId, editedAt } of marks) {
      if (editedAt === undefined) continue
      tables[table] = tables[table].map((row) =>
        row.id === recordId ? { ...row, updatedAt: editedAt } : row,
      )
    }

    return { schemaVersion: db.verno, exportedAt, tables, state }
  },

  /**
   * Replaces every user table with the snapshot's rows in one transaction, so a
   * failure leaves the existing data as it was. It refuses unless the phone
   * still matches `expected`. This phone's backup and sync dates stay as they
   * are, the restored records are all marked dirty and sync starts over.
   */
  async restoreSnapshot(snapshot: BackupSnapshot, expected: DestinationState): Promise<void> {
    // Only Dexie calls inside, and no catch: any rejection must abort it all.
    await db.transaction('rw', db.tables, async () => {
      if (await workouts.getInProgress()) throw new WorkoutInProgressError()
      const stored = await readUserTables()
      const current = stored.settings[0] as Settings | undefined
      // `waitFor` keeps the transaction and its lock while the photos are hashed.
      if (!current || !sameState(await Dexie.waitFor(buildState(stored)), expected)) {
        throw new StaleRestoreError()
      }
      if (!tablesAreValid(snapshot.tables, userTableNames())) {
        throw new Error('The backup rows are not valid')
      }

      const { lastSyncedAt } = current.sync
      const restored = userTables().map((table) => {
        const rows = snapshot.tables[table.name]
        if (table.name !== 'settings') return { table, rows }
        return {
          table,
          rows: (rows as Settings[]).map((row): Settings => {
            const { lastSyncedAt: _fromFile, ...sync } = row.sync
            return {
              ...row,
              backup: current.backup,
              sync: {
                ...sync,
                lastPulledAt: {},
                ...(lastSyncedAt !== undefined && { lastSyncedAt }),
              },
              device: { generation: newId(), revision: 0 },
            }
          }),
        }
      })
      const dirtyAt = now()

      for (const table of db.tables) await table.clear()
      // `bulkAdd`, so a duplicate id fails instead of silently dropping a record.
      for (const { table, rows } of restored) await table.bulkAdd(rows)
      await db.syncState.bulkAdd(
        restored.flatMap(({ table, rows }) =>
          rows.map((row) => ({ table: table.name, recordId: row.id, dirtyAt })),
        ),
      )
    })
  },

  /**
   * Hard-deletes every row of every table in one transaction, then removes the
   * app's localStorage keys. A failed erase keeps both. Does not reload.
   * Holds the account lock throughout, so that no tab can store a cloud session
   * between the two.
   */
  async eraseAll(): Promise<void> {
    await withAccountLock(async () => {
      await db.transaction('rw', db.tables, async () => {
        for (const table of db.tables) await table.clear()
      })
      for (const key of Object.values(STORAGE_KEYS)) localStorage.removeItem(key)
    })
  },
}
