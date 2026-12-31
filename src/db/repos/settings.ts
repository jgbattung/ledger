import { db } from '@/db/ledger'
import { now } from '@/db/ids'
import { DEFAULT_SETTINGS, SETTINGS_ID } from '@/db/repos/settingsRow'
import { ensureSettingsRow, markDirty } from '@/db/repos/syncState'
import type { Settings } from '@/db/types'

/** True when a preference or the dashboard layout was changed from the defaults. */
export function isCustomized(row: Settings): boolean {
  const ignored = ['id', 'backup', 'sync']
  return (
    row.dashboardCustomizedAt !== undefined ||
    Object.entries(DEFAULT_SETTINGS).some(
      ([key, value]) =>
        !ignored.includes(key) && JSON.stringify(row[key as keyof Settings]) !== JSON.stringify(value),
    )
  )
}

/** Changes `backup` on the freshly read row, so another tab's value survives. */
function patchBackup(
  change: (backup: Settings['backup']) => Settings['backup'],
): Promise<Settings['backup']> {
  return db.transaction('rw', db.settings, async () => {
    const row = await db.settings.get(SETTINGS_ID)
    if (!row) return {}
    const backup = change(row.backup)
    await db.settings.update(SETTINGS_ID, { backup })
    return backup
  })
}

/**
 * `settings` is a single row keyed by the literal id 'settings'. It is
 * never soft-deleted, so it does not use the shared createRepo factory.
 */
export const settings = {
  async get(): Promise<Settings | undefined> {
    return db.settings.get(SETTINGS_ID)
  },

  async getOrInit(): Promise<Settings> {
    const existing = await db.settings.get(SETTINGS_ID)
    if (existing) return existing

    return db.transaction('rw', db.settings, db.syncState, ensureSettingsRow)
  },

  async update(patch: Partial<Omit<Settings, 'id' | 'createdAt'>>): Promise<void> {
    const {
      id: _id,
      createdAt: _createdAt,
      device: _device,
      ...safePatch
    } = patch as Partial<Settings>

    await db.transaction('rw', db.settings, db.syncState, async () => {
      await ensureSettingsRow()
      await db.settings.update(SETTINGS_ID, { ...safePatch, updatedAt: now() })
      await markDirty('settings', SETTINGS_ID)
    })
  },

  /**
   * Records an export date, keeping the later of the stored and new one.
   * Device bookkeeping, not an edit: no `updatedAt`, outbox mark or revision.
   * Writes nothing on an erased phone, so an old date cannot land on it.
   */
  async recordExport(exportedAt: number): Promise<Settings['backup']> {
    return patchBackup((backup) => ({
      ...backup,
      lastExportAt: Math.max(backup.lastExportAt ?? exportedAt, exportedAt),
    }))
  },

  /** Hides the backup reminder until `until`. Bookkeeping, like `recordExport`. */
  async snoozeReminder(until: number): Promise<Settings['backup']> {
    return patchBackup((backup) => ({ ...backup, reminderSnoozedUntil: until }))
  },
}
