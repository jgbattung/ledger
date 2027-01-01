import { now } from '@/db/ids'
import type { Settings, WidgetConfig } from '@/db/types'
import { useSettings } from '@/settings/SettingsProvider'

export type WidgetType = WidgetConfig['type']

/** Every widget there is, in the order Add widget offers them. */
export const WIDGETS: Record<WidgetType, { title: string; description: string }> = {
  consistency: { title: 'Consistency', description: 'Your workout days this year' },
  volume: { title: 'Weekly volume', description: 'Sets a week, last 8 full weeks' },
  records: { title: 'Recent records', description: 'Your last 3 records' },
  bodyweight: { title: 'Bodyweight', description: 'Your last 3 months' },
  muscles: { title: 'Muscles trained', description: 'Body map of your last 4 full weeks' },
  recent: { title: 'Recent workouts', description: 'Your last 3 workouts' },
  /** The widget itself is titled with its exercise's name. */
  exercise: { title: 'Exercise progress', description: 'e1RM trend for an exercise you pick' },
}

const DEFAULT_LAYOUT: WidgetConfig[] = [{ type: 'consistency' }, { type: 'volume' }, { type: 'records' }]

/** Stored entries can come from a backup file, so nothing about them is assumed. */
function isWidget(entry: unknown): entry is WidgetConfig {
  if (typeof entry !== 'object' || entry === null) return false
  const { type, exerciseRef } = entry as { type?: unknown; exerciseRef?: unknown }
  if (typeof type !== 'string' || !Object.hasOwn(WIDGETS, type)) return false
  if (type !== 'exercise') return true
  if (typeof exerciseRef !== 'object' || exerciseRef === null) return false
  const { source, exerciseId } = exerciseRef as { source?: unknown; exerciseId?: unknown }
  return (source === 'db' || source === 'custom') && typeof exerciseId === 'string'
}

/** The widgets to show: the defaults until Ji has changed something, then what is stored. */
export function dashboardLayout(settings: Settings): WidgetConfig[] {
  if (settings.dashboardCustomizedAt === undefined) return DEFAULT_LAYOUT
  const stored: unknown[] = Array.isArray(settings.dashboardWidgets) ? settings.dashboardWidgets : []
  const seen = new Set<WidgetType>()
  return stored.filter(isWidget).filter(({ type }) => {
    if (seen.has(type)) return false
    seen.add(type)
    return true
  })
}

/** The layout, `null` until the settings are loaded, and the one way to change it. */
export function useDashboardLayout() {
  const { settings, updateSettings } = useSettings()
  const save = (next: WidgetConfig[]) =>
    updateSettings({
      dashboardWidgets: next,
      dashboardCustomizedAt: settings?.dashboardCustomizedAt ?? now(),
    })
  return { layout: settings ? dashboardLayout(settings) : null, save }
}
