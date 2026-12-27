import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import { YearGrid } from '@/components/levels/YearGrid'
import type { WorkoutSession } from '@/db/repos'
import type { WeekStart } from '@/db/types'
import { countOf, formatSets, workoutDays, workoutsPerWeek } from '@/workouts/analytics'

function YearArrow({
  label,
  icon: Icon,
  disabled,
  onClick,
}: {
  label: string
  icon: LucideIcon
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-touch-min place-items-center rounded-md outline-none enabled:hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-30"
    >
      <Icon className="size-5" aria-hidden="true" />
    </button>
  )
}

type ConsistencyProps = {
  /** Finished workouts, oldest first. */
  sessions: WorkoutSession[]
  now: number
  weekStartsOn: WeekStart
}

/** This week against the usual, and one calendar year of workout days (design-system 23d). */
export function Consistency({ sessions, now, weekStartsOn }: ConsistencyProps) {
  const currentYear = new Date(now).getFullYear()
  const [year, setYear] = useState(currentYear)
  const { thisWeek, usual } = useMemo(
    () => workoutsPerWeek(sessions, { weekStartsOn, now }),
    [sessions, weekStartsOn, now],
  )
  const days = useMemo(() => [...workoutDays(sessions).keys()], [sessions])
  const firstYear = days.length ? Math.min(currentYear, new Date(days[0]).getFullYear()) : currentYear

  return (
    <section>
      <h2 className="pt-7 pb-2 text-lg font-semibold">Consistency</h2>
      <p className="-mt-1.5 text-sm text-muted-foreground tabular-nums">
        <span className="font-semibold text-foreground">{countOf(thisWeek, 'workout')}</span> this
        week{usual === null ? '' : ` · usually ${formatSets(usual)}`}
      </p>
      <div className="mt-2 flex min-h-touch-min items-center justify-between gap-3">
        <span aria-live="polite" className="text-[22px] font-semibold tabular-nums">
          {year}
        </span>
        <div className="-mr-3 flex">
          <YearArrow
            label="Previous year"
            icon={ChevronLeft}
            disabled={year <= firstYear}
            onClick={() => setYear(year - 1)}
          />
          <YearArrow
            label="Next year"
            icon={ChevronRight}
            disabled={year >= currentYear}
            onClick={() => setYear(year + 1)}
          />
        </div>
      </div>
      <div className="rounded-lg border bg-card px-3.5 pt-4 pb-3.5">
        <YearGrid year={year} weekStartsOn={weekStartsOn} days={days} />
      </div>
    </section>
  )
}
