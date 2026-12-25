import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Whether the browser has promised to keep the app's data (design-system 20).
 * Read from `navigator.storage` on open and never stored.
 */
export function StorageRow() {
  const supported =
    typeof navigator.storage?.persisted === 'function' &&
    typeof navigator.storage?.persist === 'function'
  const [persisted, setPersisted] = useState<boolean | null>(supported ? null : false)
  const [refused, setRefused] = useState(false)

  useEffect(() => {
    if (!supported) return
    navigator.storage.persisted().then(setPersisted, () => setPersisted(false))
  }, [supported])

  async function retry() {
    // Chrome refuses silently, so a "no" has to be said here.
    const granted = await navigator.storage.persist().catch(() => false)
    setPersisted(granted)
    setRefused(!granted)
  }

  let helper = 'The browser may clear it when space runs low'
  if (persisted) helper = 'Protected from browser cleanup'
  else if (refused) {
    helper = "Chrome didn't allow it yet. Installing the app or allowing notifications can help."
  }

  return (
    <div>
      <div
        aria-live="polite"
        className="flex min-h-touch-primary items-center justify-between gap-4 py-3"
      >
        <div>
          <p className="text-base">Storage</p>
          {persisted === null ? (
            <div className="mt-1 h-4 w-48 animate-pulse rounded-sm bg-muted" />
          ) : (
            <p className="mt-0.5 text-sm text-muted-foreground">{helper}</p>
          )}
        </div>
        {persisted === null ? (
          <div className="h-6 w-24 shrink-0 animate-pulse rounded-full bg-muted" />
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground">
            <span
              aria-hidden="true"
              className={cn('size-2 rounded-full', persisted ? 'bg-success' : 'bg-warning')}
            />
            {persisted ? 'Persisted' : 'Best-effort'}
          </span>
        )}
      </div>
      {supported && persisted === false && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => void retry()}
          className="mb-3 h-touch-min px-4 text-base"
        >
          Try again
        </Button>
      )}
    </div>
  )
}
