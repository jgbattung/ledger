import type { FocusEvent, Ref } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type RecoveryCardProps = {
  title: string
  body: string
  buttonLabel: string
  /** A retry is running: the button is disabled. */
  busy: boolean
  onRetry: () => void
  onFocus?: (event: FocusEvent<HTMLButtonElement>) => void
  ref?: Ref<HTMLDivElement>
  className?: string
}

/** The alert for a write that failed, with its Retry (design-system 10u). */
export function RecoveryCard({
  title,
  body,
  buttonLabel,
  busy,
  onRetry,
  onFocus,
  ref,
  className,
}: RecoveryCardProps) {
  return (
    <div className={cn('shrink-0', className)}>
      <div
        ref={ref}
        role="alert"
        className="rounded-lg border border-warning-tint-border bg-warning-tint p-3.5"
      >
        <p className="text-base font-semibold break-words">{title}</p>
        <p className="mt-1 text-sm">{body}</p>
        <Button
          type="button"
          disabled={busy}
          onFocus={onFocus}
          onClick={onRetry}
          className="mt-3 h-12 w-full text-base"
        >
          {buttonLabel}
        </Button>
      </div>
    </div>
  )
}
