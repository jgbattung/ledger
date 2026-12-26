import type { Settings } from '@/db/types'

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** When the data was last safe: the latest export or sync, else the first launch. */
export function lastBackedUpAt(settings: Settings): number {
  return Math.max(
    settings.createdAt,
    settings.backup.lastExportAt ?? 0,
    settings.sync.lastSyncedAt ?? 0,
  )
}

/** More than 7 days since then (exactly 7 is not stale), and no active snooze. */
export function isBackupStale(settings: Settings, now: number): boolean {
  return (
    now - lastBackedUpAt(settings) > WEEK_MS && (settings.backup.reminderSnoozedUntil ?? 0) <= now
  )
}
