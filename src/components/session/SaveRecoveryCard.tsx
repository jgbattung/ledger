import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { exerciseName } from '@/programs/model'
import { useSessionStore } from '@/stores/sessionStore'

/** "Saving set 1…" reads as one sentence; "L/R" is a name and stays capital. */
const inSentence = (label: string) =>
  label.startsWith('L/R') ? label : label.charAt(0).toLowerCase() + label.slice(1)

/**
 * The alert for a workout edit that is not saved yet (design-system 10u).
 * Renders nothing while every edit is saved. After a successful retry it hands
 * focus back to whatever had it before Retry, unless focus has moved on.
 */
export function SaveRecoveryCard({ className }: { className?: string }) {
  const issue = useSessionStore((state) => state.saveIssue)
  const exercise = useSessionStore((state) => {
    const id = state.saveIssue?.edit.workoutExerciseId
    if (!id || id === state.focusedExerciseId) return undefined
    return state.exercises.find((entry) => entry.exercise.id === id)?.exercise
  })
  const cardRef = useRef<HTMLDivElement>(null)
  const before = useRef<HTMLElement | null>(null)

  if (!issue) return null

  const retrying = issue.status === 'retrying'
  const name = exercise ? ` for ${exerciseName(exercise.exerciseRef)}` : ''
  const { label } = issue.edit

  const retry = async () => {
    const card = cardRef.current
    if (!(await useSessionStore.getState().retrySave())) return
    const target = before.current
    if (!target?.isConnected) return
    // A removed or disabled button leaves focus on the body, or on the sheet around it.
    const active = document.activeElement
    if (!active || active === document.body || card?.contains(active) || active.contains(target)) {
      target.focus()
    }
  }

  return (
    <div className={cn('shrink-0', className)}>
      <div
        ref={cardRef}
        role="alert"
        className="rounded-lg border border-warning-tint-border bg-warning-tint p-3.5"
      >
        <p className="text-base font-semibold break-words">
          {retrying ? `Saving ${inSentence(label)}${name}…` : `${label}${name} didn’t save`}
        </p>
        <p className="mt-1 text-sm">
          {retrying ? 'Keep this workout open.' : 'Your edit is still here. Retry before finishing.'}
        </p>
        <Button
          type="button"
          disabled={retrying}
          onFocus={(event) => {
            if (event.relatedTarget) before.current = event.relatedTarget as HTMLElement
          }}
          onClick={() => void retry()}
          className="mt-3 h-12 w-full text-base"
        >
          {retrying ? 'Saving…' : 'Retry save'}
        </Button>
      </div>
    </div>
  )
}
