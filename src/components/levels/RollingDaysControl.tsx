import type { RollingDays } from '@/workouts/analytics'
import { cn } from '@/lib/utils'

const OPTIONS: RollingDays[] = [7, 10, 14, 28]

/** The N of the rolling view: native radios drawn as separate pills. */
export function RollingDaysControl({
  days,
  onDaysChange,
}: {
  days: RollingDays
  onDaysChange: (days: RollingDays) => void
}) {
  return (
    <div role="radiogroup" aria-label="Days" className="mt-2 flex gap-2">
      {OPTIONS.map((option) => (
        <label
          key={option}
          className={cn(
            'relative inline-flex min-h-touch-min items-center rounded-full border border-border px-2.5 text-sm font-medium whitespace-nowrap min-[384px]:px-3.5',
            'has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50',
            option === days && 'bg-foreground text-background',
          )}
        >
          {/* Covers the pill, so the whole pill is the tap target. */}
          <input
            type="radio"
            name="rolling-days"
            className="absolute inset-0 appearance-none rounded-full outline-none"
            checked={option === days}
            onChange={() => onDaysChange(option)}
          />
          {option} days
        </label>
      ))}
    </div>
  )
}
