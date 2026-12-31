import { useRef, useState } from 'react'
import { backupFilename, serializeBackup } from '@/db/backup/backupFile'
import { dataTransfer, type DestinationState } from '@/db/repos'
import { downloadFile } from '@/lib/download'
import { useSettings } from '@/settings/SettingsProvider'

/**
 * Exports and downloads the full backup, then records when it happened.
 * `exportBackup` resolves to the state it exported once the download has
 * started, or to null when it did not run or failed. With `record: false` it
 * writes nothing: the safety copy before a restore.
 */
export function useBackupExport({ record = true }: { record?: boolean } = {}) {
  const { settings, recordExport } = useSettings()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  const exportBackup = async (): Promise<DestinationState | null> => {
    if (!settings || pendingRef.current) return null
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      const snapshot = await dataTransfer.exportSnapshot()
      const file = await serializeBackup(snapshot)
      downloadFile(file, backupFilename(snapshot.exportedAt))
      // Only reached once the download has started, so a date that cannot be
      // stored is not an export failure.
      if (record) await recordExport(snapshot.exportedAt).catch(() => {})
      return snapshot.state
    } catch {
      setError("Couldn't export your backup. Try again.")
      return null
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return { exportBackup, pending, error }
}
