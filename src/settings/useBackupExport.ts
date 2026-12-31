import { useRef, useState } from 'react'
import { backupFilename, serializeBackup } from '@/db/backup/backupFile'
import { dataTransfer } from '@/db/repos'
import { downloadFile } from '@/lib/download'
import { useSettings } from '@/settings/SettingsProvider'

/** Exports and downloads the full backup, then records when it happened. */
export function useBackupExport() {
  const { settings, recordExport } = useSettings()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  const exportBackup = async () => {
    if (!settings || pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      const snapshot = await dataTransfer.exportSnapshot()
      const file = await serializeBackup(snapshot)
      downloadFile(file, backupFilename(snapshot.exportedAt))
      // Only reached once the download has started, so a date that cannot be
      // stored is not an export failure.
      await recordExport(snapshot.exportedAt).catch(() => {})
    } catch {
      setError("Couldn't export your backup. Try again.")
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return { exportBackup, pending, error }
}
