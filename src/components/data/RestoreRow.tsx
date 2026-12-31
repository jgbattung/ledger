import { useRef, useState, type ChangeEvent } from 'react'
import { flushSync } from 'react-dom'
import { format } from 'date-fns'
import { ChevronRight } from 'lucide-react'
import { ConfirmSheet } from '@/components/ui/confirm-sheet'
import { FieldError } from '@/components/ui/field-error'
import { APP_NAME } from '@/config/app'
import { BackupFileError, backupCounts, parseBackup, type BackupCounts } from '@/db/backup/backupFile'
import {
  dataTransfer,
  WorkoutInProgressError,
  type BackupSnapshot,
  type DestinationState,
} from '@/db/repos'
import { useInProgressWorkout } from '@/stores/useInProgressWorkout'

const COUNT_LABELS: [keyof BackupCounts, string][] = [
  ['workouts', 'Workouts'],
  ['sets', 'Sets'],
  ['programs', 'Programs'],
  ['customExercises', 'Custom exercises'],
  ['bodyMetrics', 'Body metrics'],
  ['photos', 'Photos'],
]

const WORKOUT_IN_PROGRESS = 'Finish or discard your workout first'

const REFUSALS: Record<BackupFileError['kind'], string> = {
  foreign: `This file isn't a ${APP_NAME} backup.`,
  damaged: 'This copy is damaged. Choose an older one or a backup file.',
  newer: `A newer version of ${APP_NAME} created this backup.`,
}

/** Replaces all data with a backup file, after a preview (design-system 20). */
export function RestoreRow() {
  const { workout } = useInProgressWorkout()
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Set while the preview is open, with the state of the phone it was opened on. */
  const [pick, setPick] = useState<{ snapshot: BackupSnapshot; expected: DestinationState } | null>(
    null,
  )
  /** Kept after closing, so the sheet keeps its content while it slides out. */
  const [preview, setPreview] = useState<{ exportedAt: number; counts: BackupCounts } | null>(null)
  const [restoring, setRestoring] = useState(false)
  const pendingRef = useRef(false)
  const rowRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const pickFile = () => {
    setError(null)
    if (workout) setError(WORKOUT_IN_PROGRESS)
    else inputRef.current?.click()
  }

  const openBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // So picking the same file again fires another change.
    event.target.value = ''
    if (!file) return
    setOpening(true)
    try {
      const parsed = parseBackup(await file.text(), dataTransfer.schema())
      const { state } = await dataTransfer.inspectDestination()
      // The sheet returns focus to whatever had it, so the row needs it back first.
      flushSync(() => setOpening(false))
      rowRef.current?.focus()
      setPreview({ exportedAt: parsed.exportedAt, counts: backupCounts(parsed) })
      setPick({ snapshot: parsed, expected: state })
    } catch (cause) {
      setError(cause instanceof BackupFileError ? REFUSALS[cause.kind] : "Couldn't open that file. Try again.")
      setOpening(false)
    }
  }

  const restore = async () => {
    if (!pick || pendingRef.current) return
    pendingRef.current = true
    setRestoring(true)
    try {
      await dataTransfer.restoreSnapshot(pick.snapshot, pick.expected)
      // Still pending: the page is going away. Never reload after a failure.
      window.location.reload()
    } catch (cause) {
      setError(
        cause instanceof WorkoutInProgressError
          ? WORKOUT_IN_PROGRESS
          : "Couldn't restore this backup. Your data wasn't changed.",
      )
      setPick(null)
      setRestoring(false)
      pendingRef.current = false
    }
  }

  return (
    <div>
      <button
        ref={rowRef}
        type="button"
        disabled={opening}
        onClick={pickFile}
        className="flex min-h-touch-primary w-full items-center justify-between gap-4 py-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="min-w-0">
          <span className="block text-base">Restore from backup</span>
          <span className="mt-0.5 block text-sm text-muted-foreground">
            {opening ? 'Opening backup…' : 'Replaces all current data'}
          </span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        aria-label="Backup file"
        hidden
        onChange={(event) => void openBackup(event)}
      />
      <FieldError message={error} alert className="mt-0 pb-3" />

      <ConfirmSheet
        open={pick !== null}
        onOpenChange={(open) => {
          if (!open && !pendingRef.current) setPick(null)
        }}
        title="Restore this backup?"
        description={
          preview
            ? `Exported ${format(preview.exportedAt, 'MMM d, yyyy, h:mm a')}. This replaces everything on this phone.`
            : ''
        }
        confirmLabel={restoring ? 'Restoring…' : 'Replace my data'}
        cancelLabel="Cancel"
        tone="destructive"
        pending={restoring}
        onConfirm={() => void restore()}
      >
        {preview && (
          <dl>
            {COUNT_LABELS.map(([key, label]) => (
              <div key={key} className="flex justify-between gap-4 border-t border-border py-2 text-sm">
                <dt>{label}</dt>
                <dd className="font-medium tabular-nums">{preview.counts[key].toLocaleString('en-US')}</dd>
              </div>
            ))}
          </dl>
        )}
      </ConfirmSheet>
    </div>
  )
}
