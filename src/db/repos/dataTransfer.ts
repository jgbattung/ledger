import { db } from '@/db/ledger'
import { now } from '@/db/ids'
import type { BaseRecord, Settings } from '@/db/types'
import { STORAGE_KEYS } from '@/lib/storageKeys'

export type BackupSnapshot = {
  schemaVersion: number
  exportedAt: number
  /** Every user table by name, rows as stored. */
  tables: Record<string, BaseRecord[]>
}

/** Whole-database operations: the backup read (DATA-4) and the erase (DATA-6). */
export const dataTransfer = {
  /**
   * Reads every user table at one point in time, soft-deleted rows included.
   * The settings row is returned with `lastExportAt` set to this export, so a
   * restored backup knows its own date. Writes nothing.
   */
  async exportSnapshot(): Promise<BackupSnapshot> {
    // By exclusion, so a table added later is backed up without edits here.
    const userTables = db.tables.filter((table) => table.name !== 'syncState')
    const tables: Record<string, BaseRecord[]> = {}

    await db.transaction('r', userTables, async () => {
      for (const table of userTables) tables[table.name] = await table.toArray()
    })

    const exportedAt = now()
    tables.settings = (tables.settings as Settings[]).map((row) => ({
      ...row,
      backup: { ...row.backup, lastExportAt: exportedAt },
    }))

    return { schemaVersion: db.verno, exportedAt, tables }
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
