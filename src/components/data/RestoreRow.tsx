import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { format } from 'date-fns'
import { ChevronRight } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { ConfirmSheet } from '@/components/ui/confirm-sheet'
import { FieldError } from '@/components/ui/field-error'
import { APP_NAME } from '@/config/app'
import { BackupFileError, backupCounts, parseBackup, type BackupCounts } from '@/db/backup/backupFile'
import {
  dataTransfer,
  sameState,
  StaleRestoreError,
  WorkoutInProgressError,
  type BackupSnapshot,
  type DestinationState,
} from '@/db/repos'
import { useBackupExport } from '@/settings/useBackupExport'
import { useInProgressWorkout } from '@/stores/useInProgressWorkout'

const COUNT_LABELS: [keyof BackupCounts, string][] = [
  ['programs', 'Programs'],
  ['workouts', 'Workouts'],
  ['sets', 'Sets'],
  ['customExercises', 'Custom exercises'],
  ['bodyMetrics', 'Body metrics'],
  ['photos', 'Photos'],
]

/** The mockup's sheet width on a desktop. */
const SHEET_WIDTH = 'mx-auto max-w-[560px]'

/** Why nothing was replaced, shown under the row. */
const FAILURES = {
  workout: {
    title: 'Finish or discard your workout first',
    text: 'Your current workout is still open.',
  },
  damaged: {
    title: "Can't restore this copy",
    text: 'This copy is damaged. Choose an older one or a backup file.',
  },
  newer: { title: `Update ${APP_NAME} first`, text: `A newer version of ${APP_NAME} created this backup.` },
  foreign: { title: "Can't restore this copy", text: `This file isn't a ${APP_NAME} backup.` },
  unreadable: { title: "Can't open this file", text: 'Try again or choose another file.' },
  stale: {
    title: 'Your data changed',
    text: 'Something on this phone changed after you opened this backup. Choose the file again to continue.',
  },
  failed: { title: "Couldn't restore this backup", text: "Your data wasn't changed." },
}

/** One picked file, from its preview to the restore or the cancel. */
type Flow = { id: number; snapshot: BackupSnapshot; previewed: DestinationState }

type Preview = { flow: number; exportedAt: number; counts: BackupCounts }

/** Replaces all data with a backup file, after a safety copy and a preview (design-system 20). */
export function RestoreRow() {
  const { workout } = useInProgressWorkout()
  const [opening, setOpening] = useState(false)
  const [outcome, setOutcome] = useState<keyof typeof FAILURES | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  /** Set by the restore that reloaded the page, and read once. */
  const [restored, setRestored] = useState<number | null>(
    () => location.state?.restoredWorkouts ?? null,
  )
  /** The open sheet. */
  const [step, setStep] = useState<'protect' | 'confirm' | null>(null)
  /** Kept after closing, so a sheet keeps its content while it slides out. */
  const [preview, setPreview] = useState<Preview | null>(null)
  const [restoring, setRestoring] = useState(false)
  /** Dropped when the flow ends: the previewed state can be large. */
  const flowRef = useRef<Flow | null>(null)
  const flowCount = useRef(0)
  const restoringRef = useRef(false)
  const rowRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const endFlow = (failure: keyof typeof FAILURES | null = null) => {
    flowRef.current = null
    setStep(null)
    setOutcome(failure)
  }

  // Both sheets leave focus alone while the flow goes on, so closing the first
  // one does not take it from the second.
  const returnFocus = (event: Event) => {
    event.preventDefault()
    if (!flowRef.current) rowRef.current?.focus()
  }

  useEffect(() => {
    // Cleared so that another reload does not say it again.
    if (restored !== null) void navigate('.', { replace: true, state: null })
  }, [restored, navigate])

  const pickFile = () => {
    setOutcome(null)
    setRestored(null)
    if (workout) setOutcome('workout')
    else inputRef.current?.click()
  }

  const openBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // So picking the same file again fires another change.
    event.target.value = ''
    if (!file) return
    setOpening(true)
    try {
      const snapshot = parseBackup(await file.text(), dataTransfer.schema())
      const { state, populated } = await dataTransfer.inspectDestination()
      // The row has focus again before a sheet takes it.
      flushSync(() => setOpening(false))
      rowRef.current?.focus()
      const id = (flowCount.current += 1)
      flowRef.current = { id, snapshot, previewed: state }
      setPreview({ flow: id, exportedAt: snapshot.exportedAt, counts: backupCounts(snapshot) })
      setStep(populated ? 'protect' : 'confirm')
    } catch (cause) {
      setOutcome(cause instanceof BackupFileError ? cause.kind : 'unreadable')
      setOpening(false)
    }
  }

  /** Whether the safety copy of this flow still counts. */
  const acceptCopy = (flow: number, exported: DestinationState) => {
    const current = flowRef.current
    // An export that outlived its flow never counts for a later pick.
    if (current?.id !== flow) return false
    if (sameState(exported, current.previewed)) return true
    endFlow('stale')
    return false
  }

  const restore = async () => {
    const flow = flowRef.current
    if (!flow || restoringRef.current) return
    restoringRef.current = true
    setRestoring(true)
    try {
      await dataTransfer.restoreSnapshot(flow.snapshot, flow.previewed)
    } catch (cause) {
      restoringRef.current = false
      setRestoring(false)
      if (cause instanceof WorkoutInProgressError) endFlow('workout')
      else endFlow(cause instanceof StaleRestoreError ? 'stale' : 'failed')
      return
    }
    // Still restoring: the page is going away. Never reload after a failure. The
    // count travels in the history entry, which outlives the reload.
    const restoredWorkouts = backupCounts(flow.snapshot).workouts
    await navigate('.', { replace: true, state: { restoredWorkouts } })
    window.location.reload()
  }

  const counts = preview && (
    <dl>
      {COUNT_LABELS.map(([key, label]) => (
        <div key={key} className="flex justify-between gap-4 border-t border-border py-2 text-sm">
          <dt>{label}</dt>
          <dd className="font-medium tabular-nums">{preview.counts[key].toLocaleString('en-US')}</dd>
        </div>
      ))}
    </dl>
  )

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
      {outcome && (
        <Notice
          role="alert"
          {...FAILURES[outcome]}
          action="Back"
          onClose={() => {
            setOutcome(null)
            rowRef.current?.focus()
          }}
        />
      )}

      {restored !== null && (
        <Notice
          role="status"
          title="Backup restored"
          text={`${restored.toLocaleString('en-US')} ${restored === 1 ? 'workout' : 'workouts'} restored.`}
          action="Done"
          focusAction
          onClose={() => {
            setRestored(null)
            rowRef.current?.focus()
          }}
        />
      )}

      {preview && (
        <SafetyCopySheet
          // A new pick starts over: no error, pending export or acknowledgement.
          key={preview.flow}
          open={step === 'protect'}
          onCancel={() => endFlow()}
          onExported={(exported) => acceptCopy(preview.flow, exported)}
          onKept={() => setStep('confirm')}
          onCloseAutoFocus={returnFocus}
        >
          {counts}
        </SafetyCopySheet>
      )}

      <ConfirmSheet
        open={step === 'confirm'}
        className={SHEET_WIDTH}
        onOpenChange={(open) => {
          if (!open && !restoringRef.current) endFlow()
        }}
        title={restoring ? 'Restoring…' : 'Restore this file?'}
        description={
          restoring
            ? `Keep ${APP_NAME} open until recovery finishes.`
            : preview
              ? `${format(preview.exportedAt, 'MMM d, yyyy')} at ${format(preview.exportedAt, 'h:mm a')}. This replaces all data on this phone.`
              : ''
        }
        confirmLabel={restoring ? 'Restoring…' : 'Replace my data'}
        // It sits where "I kept the file" was.
        confirmClassName="tap-guard"
        cancelLabel="Cancel"
        tone="destructive"
        pending={restoring}
        onConfirm={() => void restore()}
        onCloseAutoFocus={returnFocus}
      >
        {counts}
      </ConfirmSheet>
    </div>
  )
}

/** The export and acknowledgement a phone with data goes through first. */
function SafetyCopySheet({
  open,
  onCancel,
  onExported,
  onKept,
  onCloseAutoFocus,
  children,
}: {
  open: boolean
  onCancel: () => void
  /** True when the exported copy counts for this flow. */
  onExported: (exported: DestinationState) => boolean
  onKept: () => void
  onCloseAutoFocus: (event: Event) => void
  children: ReactNode
}) {
  const { exportBackup, pending, error } = useBackupExport({ record: false })
  const [exported, setExported] = useState(false)

  const exportCopy = async () => {
    const state = await exportBackup()
    if (state && onExported(state)) setExported(true)
  }

  return (
    <ConfirmSheet
      open={open}
      className={SHEET_WIDTH}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
      title="Save your current data first"
      description={
        exported
          ? 'Check the downloaded file before continuing.'
          : 'Export your current data and keep the file before replacing it.'
      }
      confirmLabel={exported ? 'I kept the file' : pending ? 'Exporting…' : 'Export backup'}
      cancelLabel="Cancel"
      tone="neutral"
      // Not `pending`: Cancel stays available while the export runs.
      confirmDisabled={pending}
      onConfirm={() => (exported ? onKept() : void exportCopy())}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      {children}
      <FieldError message={error} alert />
    </ConfirmSheet>
  )
}

/** The result of a restore, under its row. */
function Notice({
  role,
  title,
  text,
  action,
  focusAction,
  onClose,
}: {
  role: 'alert' | 'status'
  title: string
  text: string
  action: string
  focusAction?: boolean
  onClose: () => void
}) {
  return (
    <div role={role} className="pt-1 pb-3">
      <p className="text-base font-semibold">{title}</p>
      <p className="mt-0.5 text-sm text-muted-foreground">{text}</p>
      <Button
        type="button"
        autoFocus={focusAction}
        className="mt-3 h-12 w-full text-base"
        onClick={onClose}
      >
        {action}
      </Button>
    </div>
  )
}
