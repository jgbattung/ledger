import { now } from '@/db/ids'
import type { Settings } from '@/db/types'

export const SETTINGS_ID = 'settings'

export const DEFAULT_SETTINGS: Omit<Settings, 'createdAt' | 'updatedAt' | 'deletedAt'> = {
  id: SETTINGS_ID,
  defaultRir: 0,
  defaultRestSeconds: 180,
  defaultWarmupSetCount: 2,
  unit: 'kg',
  theme: 'system',
  weekStartsOn: 'mon',
  dashboardWidgets: [],
  backup: {},
  sync: {
    autoSyncEnabled: false,
    lastPulledAt: {},
  },
}

export function newSettingsRow(): Settings {
  const timestamp = now()
  return { ...DEFAULT_SETTINGS, createdAt: timestamp, updatedAt: timestamp, deletedAt: null }
}
