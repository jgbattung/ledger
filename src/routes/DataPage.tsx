import { differenceInCalendarDays, format } from 'date-fns'
import { BackLink } from '@/components/BackLink'
import { RestoreRow } from '@/components/data/RestoreRow'
import { SettingsSection } from '@/components/SettingsSection'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field-error'
import { now } from '@/db/ids'
import { useSettings } from '@/settings/SettingsProvider'
import { useBackupExport } from '@/settings/useBackupExport'

const CARD_CLASS = 'mt-6 rounded-lg border border-border bg-card p-3.5'

/** Age in local calendar days; a date ahead of the clock reads "Today". */
function relativeDay(timestamp: number): string {
  const days = differenceInCalendarDays(now(), timestamp)
  if (days <= 0) return 'Today'
  return days === 1 ? 'Yesterday' : `${days} days ago`
}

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

export function DataPage() {
  const { settings } = useSettings()

  return (
    <div className="pt-6">
      <BackLink to="/more" label="Back to More" />
      <h1 className="text-2xl font-semibold">Data &amp; export</h1>

      {settings === null ? (
        <CardSkeleton />
      ) : (
        <BackupCard lastExportAt={settings.backup.lastExportAt} />
      )}

      <SettingsSection title="More exports">
        <RestoreRow />
      </SettingsSection>
    </div>
  )
}
