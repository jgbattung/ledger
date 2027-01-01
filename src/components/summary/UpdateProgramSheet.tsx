import { useState } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmSheet } from '@/components/ui/confirm-sheet'
import { FieldError } from '@/components/ui/field-error'
import { programs } from '@/db/repos'
import type { ExerciseRef, ProgramExercise } from '@/db/types'
import { applyDayChanges, type DayChange } from '@/programs/dayChanges'
import { exerciseName } from '@/programs/model'

const FAILED = "Couldn't update the program. Try again."

export type UpdateProgramOffer = {
  dayId: string
  dayName: string
  /** The live rows of the day, as loaded for the offer. */
  rows: ProgramExercise[]
  changes: DayChange[]
}

const setsLabel = (count: number) => `${count} ${count === 1 ? 'set' : 'sets'}`

const targetLabel = (sets: number, repMin: number, repMax: number) =>
  `${setsLabel(sets)} of ${repMin === repMax ? repMin : `${repMin}-${repMax}`}`

/**
 * The targets a swap row states as kept, which the write then requires. None
 * when a set row of its own states the sets, or the day's row lacks some.
 */
function statedTargets(programExerciseId: string, { rows, changes }: UpdateProgramOffer) {
  if (
    changes.some(
      (change) => change.kind === 'sets' && change.programExerciseId === programExerciseId,
    )
  ) {
    return undefined
  }
  const row = rows.find((candidate) => candidate.id === programExerciseId)
  if (row?.workingSets == null || row.repMin == null || row.repMax == null) return undefined
  const { workingSets, repMin, repMax } = row
  return { workingSets, repMin, repMax }
}

/** The row's name and what saving it does, given what else is picked. */
function describe(
  change: DayChange,
  offer: UpdateProgramOffer,
  isPicked: (change: DayChange) => boolean,
): { title: string; detail: string } {
  const named = (ref: ExerciseRef, detail: string) => ({ title: exerciseName(ref), detail })

  switch (change.kind) {
    case 'swap': {
      const replaces = `Replaces ${exerciseName(change.from)}`
      const kept = statedTargets(change.programExerciseId, offer)
      return named(
        change.to,
        kept
          ? `${replaces}, same ${targetLabel(kept.workingSets, kept.repMin, kept.repMax)}`
          : replaces,
      )
    }
    case 'sets': {
      const swap = offer.changes.find(
        (other) => other.kind === 'swap' && other.programExerciseId === change.programExerciseId,
      )
      const ref = swap?.kind === 'swap' && isPicked(swap) ? swap.to : change.exerciseRef
      return named(ref, `${setsLabel(change.to)} instead of ${change.from}`)
    }
    case 'add':
      return named(
        change.exerciseRef,
        `Added, ${targetLabel(change.workingSets, change.repMin, change.repMax)}`,
      )
    case 'remove':
      return named(change.exerciseRef, 'Removed from this day')
  }
}

/**
 * Asks which changes of a finished workout the program day keeps (LG-085).
 * Every change starts ticked. `onDismiss` is Not now or closing; `onUpdated`
 * follows a stored write, and `onFailed` reloads the day after a refused one.
 */
export function UpdateProgramSheet({
  offer,
  open,
  onDismiss,
  onUpdated,
  onFailed,
}: {
  offer: UpdateProgramOffer
  open: boolean
  onDismiss: () => void
  onUpdated: () => void
  /** Resolves once `offer` holds the day as it is now. Never rejects. */
  onFailed: () => Promise<void>
}) {
  const { dayId, dayName, rows, changes } = offer
  const [unticked, setUnticked] = useState<ReadonlySet<number>>(new Set())
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  const picks = changes.filter((_, index) => !unticked.has(index))
  const isPicked = (change: DayChange) => picks.includes(change)
  const { problem } = applyDayChanges(rows, picks)
  // A stale pick says nothing here: the write refuses it and shows the failed message.
  const message =
    problem?.kind === 'twice'
      ? `${exerciseName(problem.exerciseRef)} would be on this day twice. Change your picks.`
      : problem?.kind === 'empty'
        ? `${dayName} needs at least one exercise. Change your picks.`
        : failed
          ? FAILED
          : null

  const toggle = (index: number) => {
    if (pending) return
    const next = new Set(unticked)
    if (!next.delete(index)) next.add(index)
    setUnticked(next)
    setFailed(false)
  }

  const save = async () => {
    if (problem?.kind === 'twice' || problem?.kind === 'empty') return
    setPending(true)
    setFailed(false)
    try {
      await programs.updateDay(
        dayId,
        picks.map((pick) =>
          pick.kind === 'swap'
            ? { ...pick, shownTargets: statedTargets(pick.programExerciseId, offer) }
            : pick,
        ),
      )
      onUpdated()
    } catch {
      // The rows must state the current targets before the next tap confirms them.
      await onFailed()
      setFailed(true)
      setPending(false)
    }
  }

  return (
    <ConfirmSheet
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onDismiss()
      }}
      title={`Update ${dayName} with ${changes.length === 1 ? 'this change' : 'these changes'}?`}
      description="Only this day changes. Past workouts stay as they are."
      confirmLabel="Update program"
      cancelLabel="Not now"
      tone="neutral"
      onConfirm={() => void save()}
      pending={pending}
      confirmDisabled={picks.length === 0}
      className="mx-auto max-h-[78svh] max-w-[560px]"
      message={<FieldError message={message} alert className="mt-0" />}
    >
      {/* -my-2 takes back the sheet's own padding: the rules meet the title and buttons. */}
      <ul className="-my-2 divide-y divide-border border-y border-border">
        {changes.map((change, index) => {
          const { title, detail } = describe(change, offer, isPicked)
          return (
            <li key={index}>
              <Checkbox
                size="block"
                className="py-2.5"
                label={title}
                description={detail}
                checked={!unticked.has(index)}
                onCheckedChange={() => toggle(index)}
              />
            </li>
          )
        })}
      </ul>
    </ConfirmSheet>
  )
}
