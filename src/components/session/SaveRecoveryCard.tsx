import { useRef } from 'react'
import { RecoveryCard } from '@/components/session/RecoveryCard'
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
  const focusedId = useSessionStore((state) => state.focusedExerciseId)
  const cardRef = useRef<HTMLDivElement>(null)
  const before = useRef<HTMLElement | null>(null)

  if (!issue) return null

  const retrying = issue.status === 'retrying'
  const { label, workoutExerciseId, exerciseRef } = issue.edit
  const name =
    exerciseRef && workoutExerciseId !== focusedId ? ` for ${exerciseName(exerciseRef)}` : ''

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
    <RecoveryCard
      ref={cardRef}
      className={className}
      title={retrying ? `Saving ${inSentence(label)}${name}…` : `${label}${name} didn’t save`}
      body={retrying ? 'Keep this workout open.' : 'Your edit is still here. Retry before finishing.'}
      buttonLabel={retrying ? 'Saving…' : 'Retry save'}
      busy={retrying}
      onFocus={(event) => {
        if (event.relatedTarget) before.current = event.relatedTarget as HTMLElement
      }}
      onRetry={() => void retry()}
    />
  )
}
