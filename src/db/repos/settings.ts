import { db } from '@/db/ledger'
import { now } from '@/db/ids'
import { SETTINGS_ID } from '@/db/repos/settingsRow'
import { ensureSettingsRow, markDirty } from '@/db/repos/syncState'
import type { Settings } from '@/db/types'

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
}
