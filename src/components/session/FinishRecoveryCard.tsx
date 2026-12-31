import { RecoveryCard } from '@/components/session/RecoveryCard'
import { useSessionStore } from '@/stores/sessionStore'

/**
 * The alert for a Finish whose commit failed (design-system 10u).
 * Renders nothing unless a finish failed or is being retried.
 */
export function FinishRecoveryCard({
  onRetry,
  className,
}: {
  onRetry: () => void
  className?: string
}) {
  const issue = useSessionStore((state) => state.finishIssue)

  if (!issue) return null

  const retrying = issue === 'retrying'
  return (
    <RecoveryCard
      className={className}
      title={retrying ? 'Finishing this workout…' : 'Couldn’t finish this workout'}
      body={
        retrying
          ? 'Keep this workout open.'
          : 'Your workout is still open. Your program is on the same day.'
      }
      buttonLabel={retrying ? 'Saving…' : 'Retry finish'}
      busy={retrying}
      onRetry={onRetry}
    />
  )
}
