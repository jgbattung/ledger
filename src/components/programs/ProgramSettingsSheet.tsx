import { useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  CirclePause,
  Copy,
  NotebookText,
  Pencil,
  Repeat,
  Trash2,
} from 'lucide-react'
import { DayOrderSheet } from '@/components/programs/DayOrderSheet'
import { ConfirmSheet } from '@/components/ui/confirm-sheet'
import { SheetRow, SheetStepperRow } from '@/components/ui/sheet-row'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { TextFieldSheet } from '@/components/ui/text-field-sheet'
import { programs } from '@/db/repos'
import { TARGET_LIMITS } from '@/programs/limits'
import { cycleProgress } from '@/programs/model'
import type { ProgramDraft } from '@/programs/model'
import { selectIsDirty, useProgramDraftStore } from '@/stores/programDraftStore'

type Panel = 'name' | 'notes' | 'dayOrder' | 'archive' | 'delete' | null

/**
 * Program settings drawer. Name and notes edit the draft; deactivate, archive,
 * restore and delete are immediate repo operations that keep the draft's
 * persisted flags in sync without marking it dirty.
 */
export function ProgramSettingsSheet({
  open,
  onOpenChange,
  draft,
  onLeave,
  onError,
  onPendingChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  draft: ProgramDraft
  /** Called after archive/delete: the editor has nothing left to show. */
  onLeave: () => void
  /** Reports a failed lifecycle action (message) or clears the error (null). */
  onError: (message: string | null) => void
  /** Reports whether a lifecycle action is in flight, so the editor footer can lock. */
  onPendingChange: (pending: boolean) => void
}) {
  const [panel, setPanel] = useState<Panel>(null)
  const [pending, setPending] = useState(false)
  // A ref guards re-entry synchronously: two taps can land before React re-renders.
  const inFlight = useRef(false)
  const dirty = useProgramDraftStore(selectIsDirty)
  const store = useProgramDraftStore.getState
  const saved = !draft.isNew
  const { settingsLabel, nouns } = cycleProgress({ currentCycleIndex: 0 }, draft.days.length)

  const openPanel = (next: Panel) => {
    onOpenChange(false)
    setPanel(next)
  }

  const settle = () => {
    inFlight.current = false
    setPending(false)
    onPendingChange(false)
  }

  /**
   * Single-flight runner for lifecycle actions; `action` throws on failure.
   * Navigating actions (archive, delete) leave the editor on success, the rest
   * close the drawer.
   */
  const run = async (action: () => Promise<void>, failureMessage: string, navigates: boolean) => {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    onPendingChange(true)
    onError(null)
    try {
      await action()
    } catch {
      onError(failureMessage)
      onOpenChange(false)
      settle()
      return
    }
    if (navigates) {
      store().reset()
      onLeave()
      return
    }
    onOpenChange(false)
    settle()
  }

  const archive = () =>
    run(
      async () => {
        // Pending edits are saved first so archiving never silently drops them.
        if (dirty) await store().commit()
        await programs.archive(draft.id)
      },
      "Couldn't archive. Try again.",
      true,
    )

  const remove = () =>
    run(() => programs.softDeleteCascade(draft.id), "Couldn't delete. Try again.", true)

  const deactivate = () =>
    run(
      async () => {
        await programs.deactivate(draft.id)
        store().applyPersistedFlags({ isActive: false })
      },
      "Couldn't deactivate. Try again.",
      false,
    )

  const restore = () =>
    run(
      async () => {
        await programs.unarchive(draft.id)
        store().applyPersistedFlags({ isArchived: false })
      },
      "Couldn't restore. Try again.",
      false,
    )

  const deleteCopy = `${draft.isActive ? "It's your active program, so it'll be deactivated. " : ''}Workouts you've already logged from it stay in your history.`

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent aria-describedby={undefined} className="max-h-[85svh] overflow-y-auto">
          <SheetHeader className="py-1.5 pr-1 pl-4">
            <SheetTitle className="text-[15px]">Program settings</SheetTitle>
          </SheetHeader>
          <SheetRow icon={Pencil} label="Name" value={draft.name} onClick={() => openPanel('name')} />
          <SheetRow
            icon={NotebookText}
            label="Notes"
            value={draft.notes ?? ''}
            onClick={() => openPanel('notes')}
          />
          <SheetStepperRow
            icon={Repeat}
            label={settingsLabel}
            value={draft.targetCycleCount ?? 0}
            min={0}
            max={TARGET_LIMITS.cycles.max}
            step={1}
            formatValue={(value) => (value === 0 ? 'Off' : String(value))}
            decrementLabel={`Decrease number of ${nouns}`}
            incrementLabel={`Increase number of ${nouns}`}
            onValueChange={(value) => store().setTargetCycleCount(value || undefined)}
          />
          <SheetRow
            icon={ArrowUpDown}
            label="Day order"
            value={`${draft.days.length} ${draft.days.length === 1 ? 'day' : 'days'}`}
            disabled={draft.days.length < 2}
            onClick={() => openPanel('dayOrder')}
          />
          <SheetRow icon={Copy} label="Duplicate program" soon />
          {saved && draft.isActive ? (
            <SheetRow
              icon={CirclePause}
              label="Deactivate program"
              disabled={pending}
              onClick={() => void deactivate()}
            />
          ) : null}
          {saved && draft.isArchived ? (
            <SheetRow
              icon={ArchiveRestore}
              label="Restore program"
              disabled={pending}
              onClick={() => void restore()}
            />
          ) : null}
          {saved && !draft.isArchived ? (
            <SheetRow
              icon={Archive}
              label="Archive program"
              disabled={pending}
              onClick={() => {
                if (draft.isActive) openPanel('archive')
                else void archive()
              }}
            />
          ) : null}
          {saved ? (
            <SheetRow
              icon={Trash2}
              label="Delete program"
              danger
              disabled={pending}
              onClick={() => openPanel('delete')}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <TextFieldSheet
        open={panel === 'name'}
        onOpenChange={(next) => !next && setPanel(null)}
        title="Program name"
        label="Name"
        initialValue={draft.name}
        submitLabel="Save"
        onSubmit={(name) => store().setName(name)}
      />
      <TextFieldSheet
        open={panel === 'notes'}
        onOpenChange={(next) => !next && setPanel(null)}
        title="Program notes"
        label="Notes"
        initialValue={draft.notes ?? ''}
        multiline
        submitLabel="Save"
        onSubmit={(notes) => store().setNotes(notes)}
      />
      <DayOrderSheet
        open={panel === 'dayOrder'}
        onOpenChange={(next) => !next && setPanel(null)}
        days={draft.days}
      />
      <ConfirmSheet
        open={panel === 'archive'}
        onOpenChange={(next) => !next && setPanel(null)}
        tone="neutral"
        title={`Archive ${draft.name}?`}
        description="It's your active program, so it'll be deactivated. You can restore it later."
        confirmLabel="Archive program"
        cancelLabel="Keep it"
        onConfirm={() => {
          setPanel(null)
          void archive()
        }}
      />
      <ConfirmSheet
        open={panel === 'delete'}
        onOpenChange={(next) => !next && setPanel(null)}
        tone="destructive"
        title={`Delete ${draft.name}?`}
        description={deleteCopy}
        confirmLabel="Delete program"
        cancelLabel="Keep it"
        onConfirm={() => {
          setPanel(null)
          void remove()
        }}
      />
    </>
  )
}
