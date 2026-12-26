import { db } from '@/db/ledger'
import { now } from '@/db/ids'
import { workouts, WorkoutInProgressError } from '@/db/repos/workouts'
import type { BaseRecord, Settings } from '@/db/types'
import { STORAGE_KEYS } from '@/lib/storageKeys'

export type BackupSnapshot = {
  schemaVersion: number
  exportedAt: number
  /** Every user table by name, rows as stored. */
  tables: Record<string, BaseRecord[]>
}

export type BackupSchema = { schemaVersion: number; tableNames: string[] }

/** By exclusion, so a table added later is backed up without edits here. */
const userTables = () => db.tables.filter((table) => table.name !== 'syncState')

/** Whole-database operations: the backup read and restore (DATA-4) and the erase (DATA-6). */
export const dataTransfer = {
  /** What a backup file must match to be restored into this database. */
  schema(): BackupSchema {
    return { schemaVersion: db.verno, tableNames: userTables().map((table) => table.name) }
  },

  /**
   * Reads every user table at one point in time, soft-deleted rows included.
   * The settings row is returned with `lastExportAt` set to this export, so a
   * restored backup knows its own date. Writes nothing.
   */
  async exportSnapshot(): Promise<BackupSnapshot> {
    const stores = userTables()
    const tables: Record<string, BaseRecord[]> = {}

    await db.transaction('r', stores, async () => {
      for (const table of stores) tables[table.name] = await table.toArray()
    })

    const exportedAt = now()
    tables.settings = (tables.settings as Settings[]).map((row) => ({
      ...row,
      backup: { ...row.backup, lastExportAt: exportedAt },
    }))

    return { schemaVersion: db.verno, exportedAt, tables }
  },

  /**
   * Replaces every user table with the snapshot's rows in one transaction, so a
   * failure leaves the existing data as it was. The restored records are all
   * marked dirty, and sync starts over from no pulls.
   */
  async restoreSnapshot(snapshot: BackupSnapshot): Promise<void> {
    const restored = userTables().map((table) => {
      const rows = snapshot.tables[table.name]
      if (table.name !== 'settings') return { table, rows }
      return {
        table,
        rows: (rows as Settings[]).map((row) => ({
          ...row,
          sync: { ...row.sync, lastPulledAt: {} },
        })),
      }
    })
    const dirtyAt = now()
    const outbox = restored.flatMap(({ table, rows }) =>
      rows.map((row) => ({ table: table.name, recordId: row.id, dirtyAt })),
    )

    // Only Dexie calls inside, and no catch: any rejection must abort it all.
    await db.transaction('rw', db.tables, async () => {
      if (await workouts.getInProgress()) throw new WorkoutInProgressError()
      for (const table of db.tables) await table.clear()
      // `bulkAdd`, so a duplicate id fails instead of silently dropping a record.
      for (const { table, rows } of restored) await table.bulkAdd(rows)
      await db.syncState.bulkAdd(outbox)
    })
  },

  /**
   * Hard-deletes every row of every table in one transaction, then removes the
   * app's localStorage keys. A failed erase keeps both. Does not reload.
   */
  async eraseAll(): Promise<void> {
    await db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) await table.clear()
    })
    for (const key of Object.values(STORAGE_KEYS)) localStorage.removeItem(key)
  },
}
