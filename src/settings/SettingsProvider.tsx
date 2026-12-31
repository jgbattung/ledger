import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { settings as settingsRepo } from '@/db/repos'
import { STORAGE_KEYS } from '@/lib/storageKeys'
import type { Settings, Theme, Unit } from '@/db/types'

function readCachedTheme(): Theme {
  const stored = localStorage.getItem(STORAGE_KEYS.theme)
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system'
}

function resolveSystemTheme(): 'light' | 'dark' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/** The sRGB value of `--background` in `src/index.css`, per theme. */
const THEME_COLORS = { light: '#ffffff', dark: '#0a1016' }

/** Preferences only: backup dates and the revision have their own writers. */
type SettingsPatch = Partial<Omit<Settings, 'id' | 'createdAt' | 'backup' | 'sync' | 'device'>>

type SettingsContextValue = {
  settings: Settings | null
  updateSettings: (patch: SettingsPatch) => void
  recordExport: (exportedAt: number) => Promise<void>
  snoozeReminder: (until: number) => Promise<void>
  theme: Theme
  resolvedTheme: 'light' | 'dark'
  setTheme: (theme: Theme) => void
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [cachedTheme] = useState<Theme>(readCachedTheme)
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(resolveSystemTheme)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    settingsRepo.getOrInit().then((row) => {
      if (mountedRef.current) setSettings(row)
    })
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setSystemTheme(media.matches ? 'dark' : 'light')
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  // Pre-hydration: fall back to the localStorage cache so there is no
  // dark-mode flash. Once Dexie hydrates, settings.theme wins.
  const theme = settings ? settings.theme : cachedTheme
  const resolvedTheme = theme === 'system' ? systemTheme : theme

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolvedTheme === 'dark')
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', THEME_COLORS[resolvedTheme])
  }, [resolvedTheme])

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.theme, theme)
  }, [theme])

  const updateSettings = (patch: SettingsPatch) => {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev))
    void settingsRepo.update(patch)
  }

  const setTheme = (next: Theme) => updateSettings({ theme: next })

  const showBackup = (backup: Settings['backup']) =>
    setSettings((prev) => (prev ? { ...prev, backup } : prev))
  const recordExport = async (exportedAt: number) =>
    showBackup(await settingsRepo.recordExport(exportedAt))
  const snoozeReminder = async (until: number) =>
    showBackup(await settingsRepo.snoozeReminder(until))

  const value = useMemo(
    () => ({
      settings,
      updateSettings,
      recordExport,
      snoozeReminder,
      theme,
      resolvedTheme,
      setTheme,
    }),
    [settings, theme, resolvedTheme],
  )

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings() {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('useSettings must be used within a SettingsProvider')
  return ctx
}

export function useTheme() {
  const { theme, resolvedTheme, setTheme } = useSettings()
  return { theme, resolvedTheme, setTheme }
}

export function useUnit(): Unit {
  return useSettings().settings?.unit ?? 'kg'
}
