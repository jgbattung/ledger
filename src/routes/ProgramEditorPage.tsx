import { useEffect, useState } from 'react'
import { useBlocker, useLocation, useNavigate, useParams } from 'react-router-dom'
import { SlidersHorizontal } from 'lucide-react'
import { BackLink } from '@/components/BackLink'
import { DayTabs } from '@/components/programs/DayTabs'
import { dayPanelId, dayTabId } from '@/components/programs/dayIds'
import { DayActions } from '@/components/programs/DayActions'
import { DayExerciseList } from '@/components/programs/DayExerciseList'
import { DayNotes } from '@/components/programs/DayNotes'
import { ExerciseConfigSheet } from '@/components/programs/ExerciseConfigSheet'
import { ProgramSettingsSheet } from '@/components/programs/ProgramSettingsSheet'
import { ConfirmSheet } from '@/components/ui/confirm-sheet'
import { TextFieldSheet } from '@/components/ui/text-field-sheet'
import { FieldError } from '@/components/ui/field-error'
import { firstIncompleteExercise } from '@/programs/model'
import { selectIsDirty, useProgramDraftStore } from '@/stores/programDraftStore'
import { cn } from '@/lib/utils'

const FOOTER_BUTTON =
  'flex h-12 items-center justify-center rounded-md text-base font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:bg-muted disabled:text-muted-foreground'

const store = useProgramDraftStore.getState

/**
 * Full-screen program editor (new and existing). Edits an in-memory draft; Save
 * and Activate commit the whole tree in one transaction.
 */
export function ProgramEditorPage() {
  const { programId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()

  const draft = useProgramDraftStore((s) => s.draft)
  const selectedDayId = useProgramDraftStore((s) => s.selectedDayId)
  const namePromptOpen = useProgramDraftStore((s) => s.namePromptOpen)
  const dirty = useProgramDraftStore(selectIsDirty)

  const [busy, setBusy] = useState(false)
  const [lifecyclePending, setLifecyclePending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // The exercise id is kept after the sheet closes so its content survives the
  // exit animation; `configOpen` is what actually shows it.
  const [configId, setConfigId] = useState<string | null>(null)
  const [configOpen, setConfigOpen] = useState(false)
  const [configNotice, setConfigNotice] = useState(false)

  // Leaving the editor with unsaved edits asks first. Navigating to the picker
  // (a child of the editor path) or to an exercise's info page (LG-006, Back
  // returns here) is never blocked. Leaving clean also drops the
  // draft so the next visit starts fresh.
  const basePath = programId ? `/programs/${programId}` : '/programs/new'
  const blocker = useBlocker(({ nextLocation }) => {
    const inside =
      nextLocation.pathname.startsWith(basePath) || nextLocation.pathname.startsWith('/exercises/')
    const dirtyNow = selectIsDirty(store())
    if (!inside && !dirtyNow) store().reset()
    return dirtyNow && !inside
  })

  // Keep a draft that already matches this route (the return from the picker);
  // otherwise start a new one or load the saved program. Unknown ids bounce.
  useEffect(() => {
    const { draft: current, startNew, load } = store()
    const matches = programId ? current?.id === programId : current?.isNew === true
    if (matches) return
    if (!programId) {
      startNew()
      return
    }
    let cancelled = false
    void load(programId).then((found) => {
      if (!found && !cancelled) navigate('/workout', { replace: true })
    })
    return () => {
      cancelled = true
    }
  }, [programId, navigate])

  const routeMatches = draft && (programId ? draft.id === programId : draft.isNew)
  if (!draft || !routeMatches) return <div className="min-h-full" aria-busy="true" />

  const day = draft.days.find((d) => d.id === selectedDayId) ?? draft.days[0]
  const showActivate = !draft.isActive && !draft.isArchived

  const goBack = () => {
    if (location.key !== 'default') navigate(-1)
    else navigate('/workout', { replace: true })
  }

  const openConfig = (exerciseId: string, notice: boolean) => {
    setConfigNotice(notice)
    setConfigId(exerciseId)
    setConfigOpen(true)
  }

  const finish = async (activate: boolean) => {
    // Activation needs sets and reps on every exercise: jump to the first gap
    // and open its drawer instead of committing. Save never checks.
    if (activate) {
      const gap = firstIncompleteExercise(draft)
      if (gap) {
        store().selectDay(gap.dayId)
        openConfig(gap.exerciseId, true)
        return
      }
    }
    setBusy(true)
    setError(null)
    try {
      await store().commit({ activate })
      store().reset()
      navigate('/workout', { replace: true })
    } catch {
      setError("Couldn't save. Try again.")
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 px-4">
        <header className="flex h-[52px] items-center gap-2">
          <BackLink onBack={goBack} label="Back" />
          <h1 className="min-w-0 flex-1 truncate text-center text-base font-semibold">
            {draft.name}
          </h1>
          <button
            type="button"
            aria-label="Program settings"
            onClick={() => setSettingsOpen(true)}
            className="flex size-touch-min shrink-0 items-center justify-end rounded-md text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <SlidersHorizontal className="size-5" aria-hidden="true" />
          </button>
        </header>

        <DayTabs
          days={draft.days}
          selectedId={day.id}
          onSelect={(id) => store().selectDay(id)}
          onAdd={() => store().addDay()}
        />

        <div
          key={day.id}
          role="tabpanel"
          id={dayPanelId(day.id)}
          aria-labelledby={dayTabId(day.id)}
          className="pb-6"
        >
          <DayActions
            day={day}
            isOnlyDay={draft.days.length === 1}
            onRename={(name) => store().renameDay(day.id, name)}
            onReorder={(ids) => store().reorderExercises(day.id, ids)}
            onDuplicate={() => store().duplicateDay(day.id)}
            onChangeToRest={() => store().changeDayToRest(day.id)}
            onRemove={() => store().removeDay(day.id)}
          />
          <DayNotes
            value={day.notes ?? ''}
            onChange={(value) => store().setDayNotes(day.id, value)}
          />
          <DayExerciseList
            day={day}
            addHref={`${basePath}/exercises?day=${day.id}`}
            onRemove={(exerciseId) => store().removeExercise(day.id, exerciseId)}
            onConfigure={(exerciseId) => openConfig(exerciseId, false)}
          />
        </div>
      </div>

      <footer className="sticky bottom-0 border-t border-border bg-background px-4 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        {error ? (
          <FieldError alert message={error} className="mt-0 pb-2" />
        ) : null}
        <div className={cn('grid gap-2.5', showActivate ? 'grid-cols-[1fr_1.25fr]' : 'grid-cols-1')}>
          <button
            type="button"
            disabled={busy || lifecyclePending || (!dirty && !draft.isNew)}
            onClick={() => void finish(false)}
            className={cn(
              FOOTER_BUTTON,
              showActivate
                ? 'bg-secondary text-secondary-foreground hover:bg-accent'
                : 'bg-primary text-primary-foreground hover:bg-primary/90',
            )}
          >
            Save
          </button>
          {showActivate ? (
            <button
              type="button"
              disabled={busy || lifecyclePending}
              onClick={() => void finish(true)}
              className={cn(FOOTER_BUTTON, 'bg-primary text-primary-foreground hover:bg-primary/90')}
            >
              Activate
            </button>
          ) : null}
        </div>
      </footer>

      <ProgramSettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        draft={draft}
        onLeave={() => navigate('/workout', { replace: true })}
        onError={setError}
        onPendingChange={setLifecyclePending}
      />

      <ExerciseConfigSheet
        open={configOpen}
        onOpenChange={setConfigOpen}
        exercise={day.exercises.find((e) => e.id === configId) ?? null}
        dayName={day.name}
        notice={configNotice ? 'Set sets and reps to activate this program.' : undefined}
        onSave={(targets) => {
          if (configId) store().updateExercise(day.id, configId, targets)
        }}
      />

      <ConfirmSheet
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open && blocker.state === 'blocked') blocker.reset()
        }}
        tone="destructive"
        title="Discard changes?"
        description="You have unsaved changes. Leaving now throws them away."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          store().reset()
          if (blocker.state === 'blocked') blocker.proceed()
        }}
      />

      <TextFieldSheet
        open={namePromptOpen}
        onOpenChange={(open) => {
          if (!open) store().closeNamePrompt()
        }}
        title="Name your program"
        label="Program name"
        submitLabel="Continue"
        onSubmit={(name) => store().setName(name)}
      />
    </div>
  )
}
