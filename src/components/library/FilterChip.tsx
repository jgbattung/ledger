import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

type FilterChipProps = {
  /** The filter's name, shown while nothing is selected. */
  label: string
  /** The selected value as displayed, or null. */
  value: string | null
  onOpen: () => void
  onClear: () => void
}

/** Single-select filter chip (LIB-3): active chips show the selected value and
 * gain a clear (X) zone. Tapping the label zone opens the filter's sheet. */
export function FilterChip({ label, value, onOpen, onClear }: FilterChipProps) {
  const active = value !== null

  return (
    <div
      className={cn(
        'flex min-h-touch-min max-w-full shrink-0 items-center rounded-full text-sm font-medium',
        active
          ? 'bg-primary text-primary-foreground'
          : 'border border-border bg-background text-foreground',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          'flex min-w-0 items-center self-stretch rounded-full px-3 outline-none',
          'focus-visible:ring-[3px] focus-visible:ring-ring/50',
          // Covers the outline chip's 1px borders, so the tap target stays 44px.
          !active && '-my-px',
        )}
      >
        <span className="truncate">{value ?? label}</span>
      </button>
      {active ? (
        <button
          type="button"
          onClick={onClear}
          aria-label={`Clear ${label} filter`}
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-full outline-none',
            'focus-visible:ring-[3px] focus-visible:ring-ring/50',
          )}
        >
          <X className="size-4" />
        </button>
      ) : null}
    </div>
  )
}
