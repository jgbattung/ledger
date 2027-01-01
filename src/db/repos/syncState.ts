import { db } from '@/db/ledger'
import { newId, now } from '@/db/ids'
import { newSettingsRow, SETTINGS_ID } from '@/db/repos/settingsRow'
import type { Settings } from '@/db/types'

/**
 * Outbox and local revision helpers. `syncState` rows carry no
 * id/timestamps/deletedAt of their own - just `[table, recordId, dirtyAt]`.
 * All of them compose inside a caller-provided `db.transaction('rw', ...)`
 * scope; `markDirty` and `ensureSettingsRow` need `db.settings` in it too.
 */

/** Marks a record for the future sync engine (M7). Not an edit by itself. */
export function markOutbox(table: string, recordId: string) {
  return db.syncState.put({ table, recordId, dirtyAt: now() })
}

/** Advances the local revision; 0 when there is no settings row to stamp. */
function stampRevision() {
  return db.settings
    .where('id')
    .equals(SETTINGS_ID)
    .modify((row) => {
      row.device = {
        generation: row.device?.generation ?? newId(),
        revision: (row.device?.revision ?? 0) + 1,
      }
    })
}

/** The stored settings row, or a new default one with a fresh generation. */
export async function ensureSettingsRow(): Promise<Settings> {
  const existing = await db.settings.get(SETTINGS_ID)
  if (existing) return existing

  const record: Settings = { ...newSettingsRow(), device: { generation: newId(), revision: 0 } }
  await db.settings.add(record)
  await markOutbox('settings', SETTINGS_ID)
  return record
}

/**
 * Records one user edit: the outbox mark and the revision stamp. Every user
 * write calls it in its own transaction, so neither is stored without the data.
 */
export async function markDirty(table: string, recordId: string): Promise<void> {
  await markOutbox(table, recordId)
  if ((await stampRevision()) > 0) return
  // Another tab erased the phone and nothing has made the row again yet.
  await ensureSettingsRow()
  await stampRevision()
}

export function clearDirty(table: string, recordId: string) {
  return db.syncState.delete([table, recordId])
}
