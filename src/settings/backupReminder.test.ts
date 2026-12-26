import { describe, expect, it } from 'vitest'
import type { Settings } from '@/db/types'
import { isBackupStale } from '@/settings/backupReminder'

const NOW = new Date('2026-12-26T09:30:00Z').getTime()
const DAY_MS = 24 * 60 * 60 * 1000
const SEVEN_DAYS_AGO = NOW - 7 * DAY_MS
const LONG_AGO = NOW - 30 * DAY_MS

/** Stale by default: first launch, last export and last sync are all 30 days old. */
function settingsWith({
  createdAt = LONG_AGO,
  lastExportAt = LONG_AGO,
  lastSyncedAt = LONG_AGO,
  reminderSnoozedUntil,
}: {
  createdAt?: number
  lastExportAt?: number
  lastSyncedAt?: number
  reminderSnoozedUntil?: number
} = {}): Settings {
  return {
    id: 'settings',
    defaultRir: 0,
    defaultRestSeconds: 180,
    defaultWarmupSetCount: 0,
    unit: 'kg',
    theme: 'system',
    weekStartsOn: 'mon',
    dashboardWidgets: [],
    backup: { lastExportAt, reminderSnoozedUntil },
    sync: { autoSyncEnabled: false, lastSyncedAt, lastPulledAt: {} },
    createdAt,
    updatedAt: LONG_AGO,
    deletedAt: null,
  }
}

describe('isBackupStale', () => {
  it.each(['createdAt', 'lastExportAt', 'lastSyncedAt'] as const)(
    'counts 7 days from %s when it is the latest, and is stale one millisecond later',
    (source) => {
      expect(isBackupStale(settingsWith({ [source]: SEVEN_DAYS_AGO }), NOW)).toBe(false)
      expect(isBackupStale(settingsWith({ [source]: SEVEN_DAYS_AGO - 1 }), NOW)).toBe(true)
    },
  )

  it('is not stale while a snooze is active, and is again once it ends', () => {
    expect(isBackupStale(settingsWith({ reminderSnoozedUntil: NOW + 1 }), NOW)).toBe(false)
    expect(isBackupStale(settingsWith({ reminderSnoozedUntil: NOW }), NOW)).toBe(true)
  })
})
