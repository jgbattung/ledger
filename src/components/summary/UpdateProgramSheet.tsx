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

/** The row's name and what saving it does, given what else is picked. */
function describe(
  change: DayChange,
  { rows, changes }: UpdateProgramOffer,
  isPicked: (change: DayChange) => boolean,
): { title: string; detail: string } {
  const swapOrSets = (kind: 'swap' | 'sets', programExerciseId: string) =>
    changes.find((other) => other.kind === kind && other.programExerciseId === programExerciseId)
  const named = (ref: ExerciseRef, detail: string) => ({ title: exerciseName(ref), detail })

  switch (change.kind) {
    case 'swap': {
      const replaces = `Replaces ${exerciseName(change.from)}`
      const row = rows.find((candidate) => candidate.id === change.programExerciseId)
      // A set row of its own states the sets; a row without targets has none to state.
      if (
        swapOrSets('sets', change.programExerciseId) ||
        row?.workingSets == null ||
        row.repMin == null ||
        row.repMax == null
      ) {
        return named(change.to, replaces)
      }
      return named(
        change.to,
        `${replaces}, same ${targetLabel(row.workingSets, row.repMin, row.repMax)}`,
      )
    }
    case 'sets': {
      const swap = swapOrSets('swap', change.programExerciseId)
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
 * follows a stored write.
 */
export function UpdateProgramSheet({
  offer,
  open,
  onDismiss,
  onUpdated,
}: {
  offer: UpdateProgramOffer
  open: boolean
  onDismiss: () => void
  onUpdated: () => void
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
      await programs.updateDay(dayId, picks)
      onUpdated()
    } catch {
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
