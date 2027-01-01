import { useRef, useState } from 'react'
import { format } from 'date-fns'
import { Download } from 'lucide-react'
import { cloudControlsVisible } from '@/cloud/config'
import { BackLink } from '@/components/BackLink'
import { CloudBackupSection } from '@/components/data/CloudBackupSection'
import { EraseRow } from '@/components/data/EraseRow'
import { RestoreRow } from '@/components/data/RestoreRow'
import { StorageRow } from '@/components/data/StorageRow'
import { SettingsSection } from '@/components/SettingsSection'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field-error'
import { buildSetsCsv, setsCsvFilename } from '@/db/backup/setsCsv'
import { now } from '@/db/ids'
import { workouts } from '@/db/repos'
import { downloadFile } from '@/lib/download'
import { exerciseName } from '@/programs/model'
import { useSettings } from '@/settings/SettingsProvider'
import { useBackupExport } from '@/settings/useBackupExport'
import { relativeDay } from '@/lib/format'

const CARD_CLASS = 'mt-6 rounded-lg border border-border bg-card p-3.5'

/** Backup status card (design-system 20). */
function BackupCard({ lastExportAt }: { lastExportAt: number | undefined }) {
  const { exportBackup, pending, error } = useBackupExport()

  return (
    <div className={CARD_CLASS}>
      <p className="text-xs font-medium text-muted-foreground">Last backup</p>
      <div aria-live="polite">
        <p className="text-xl font-semibold tabular-nums">
          {lastExportAt === undefined ? 'Never' : relativeDay(lastExportAt)}
        </p>
        <p className="text-sm text-muted-foreground tabular-nums">
          {lastExportAt === undefined
            ? 'No backup yet'
            : `${format(lastExportAt, 'MMM d, yyyy')} · Full backup, can be restored`}
        </p>
      </div>
      <Button
        type="button"
        disabled={pending}
        onClick={() => void exportBackup()}
        className="mt-3 h-12 w-full text-base"
      >
        {pending ? 'Exporting…' : 'Export backup'}
      </Button>
      <FieldError message={error} alert />
    </div>
  )
}

function CardSkeleton() {
  return (
    <div className={CARD_CLASS}>
      <div className="h-4 w-20 animate-pulse rounded-sm bg-muted" />
      <div className="mt-2 h-6 w-32 animate-pulse rounded-sm bg-muted" />
      <div className="mt-2 h-4 w-56 animate-pulse rounded-sm bg-muted" />
      <div className="mt-3 h-12 animate-pulse rounded-md bg-muted" />
    </div>
  )
}

/** Sets as a spreadsheet file (design-system 20). Not a backup: writes no settings. */
function ExportSetsRow() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  const exportSets = async () => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      const csv = buildSetsCsv(await workouts.finishedSessions(), exerciseName)
      downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), setsCsvFilename(now()))
    } catch {
      setError("Couldn't export your sets. Try again.")
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <div>
      <button
        type="button"
        disabled={pending}
        onClick={() => void exportSets()}
        className="flex min-h-touch-primary w-full items-center justify-between gap-4 py-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="min-w-0">
          <span className="block text-base">Export sets as CSV</span>
          <span className="mt-0.5 block text-sm text-muted-foreground">
            {pending ? 'Exporting…' : 'For spreadsheets. Not a backup'}
          </span>
        </span>
        <Download className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      <FieldError message={error} alert className="mt-0 pb-3" />
    </div>
  )
}

export function DataPage() {
  const { settings } = useSettings()

  return (
    <div className="pt-6">
      <BackLink to="/more" label="Back to More" />
      <h1 className="text-2xl font-semibold">
        Data &amp; export{cloudControlsVisible && ' · TEST'}
      </h1>

      {settings === null ? (
        <CardSkeleton />
      ) : (
        <BackupCard lastExportAt={settings.backup.lastExportAt} />
      )}

      {cloudControlsVisible && <CloudBackupSection />}

      <SettingsSection title="More exports">
        <ExportSetsRow />
        <RestoreRow />
      </SettingsSection>
      <SettingsSection title="Storage">
        <StorageRow />
      </SettingsSection>
      {settings !== null && <EraseRow lastExportAt={settings.backup.lastExportAt} />}
    </div>
  )
}
