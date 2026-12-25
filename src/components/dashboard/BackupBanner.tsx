import { differenceInCalendarDays } from 'date-fns'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field-error'
import { now } from '@/db/ids'
import { isBackupStale, lastBackedUpAt, WEEK_MS } from '@/settings/backupReminder'
import { useSettings } from '@/settings/SettingsProvider'
import { useBackupExport } from '@/settings/useBackupExport'

/** Warns on the Dashboard when nothing has backed the data up for a week (design-system 21). */
export function BackupBanner() {
  const { settings, updateSettings } = useSettings()
  const { exportBackup, pending, error } = useBackupExport()

  if (!settings || !isBackupStale(settings, now())) return null

  const snooze = () =>
    updateSettings({ backup: { ...settings.backup, reminderSnoozedUntil: now() + WEEK_MS } })

  return (
    <section
      aria-label="Backup reminder"
      className="mt-6 rounded-lg border border-warning-tint-border bg-warning-tint p-3.5"
    >
      <p className="text-sm font-semibold tabular-nums">
        No backup in {differenceInCalendarDays(now(), lastBackedUpAt(settings))} days
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        Your data only lives on this phone. Export a copy you can restore.
      </p>
      <div className="mt-3 flex gap-2">
        <Button
          className="h-touch-min flex-1 text-base"
          disabled={pending}
          onClick={() => void exportBackup()}
        >
          {pending ? 'Exporting…' : 'Export now'}
        </Button>
        {/* Off while exporting: the export rewrites `backup` and would drop the snooze. */}
        <Button
          variant="ghost"
          className="h-touch-min flex-1 text-base"
          disabled={pending}
          onClick={snooze}
        >
          Later
        </Button>
      </div>
      <FieldError alert message={error} />
    </section>
  )
}
