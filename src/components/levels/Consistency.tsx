import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import { YearGrid } from '@/components/levels/YearGrid'
import type { WorkoutSession } from '@/db/repos'
import type { WeekStart } from '@/db/types'
import { workoutPath } from '@/lib/paths'
import { countOf, formatSets, workoutDays, workoutsPerWeek } from '@/workouts/analytics'
import { primaryMusclesOf, summarizeWorkout } from '@/workouts/summary'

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

function WorkoutRow({ session, now }: { session: WorkoutSession; now: number }) {
  const { workout } = session
  const { workingSets } = summarizeWorkout(session, primaryMusclesOf, now)
  return (
    <li>
      <Link
        to={workoutPath(workout.id)}
        className="grid min-h-14 grid-cols-[minmax(0,1fr)_16px] items-center gap-2.5 py-2.5 tabular-nums outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="truncate font-medium">{workout.name}</span>
          <span className="shrink-0 text-[13px] text-muted-foreground">
            {format(workout.startedAt, 'EEE d MMM')} · {countOf(workingSets, 'set')}
          </span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  )
}

/** "**3 workouts** this week · usually 4.1", here and on the Dashboard. */
export function ThisWeekLine({ thisWeek, usual }: ReturnType<typeof workoutsPerWeek>) {
  return (
    <>
      <span className="font-semibold text-foreground">{countOf(thisWeek, 'workout')}</span> this
      week{usual === null ? '' : ` · usually ${formatSets(usual)}`}
    </>
  )
}

type ConsistencyProps = {
  /** Finished workouts, oldest first. */
  sessions: WorkoutSession[]
  now: number
  weekStartsOn: WeekStart
}

/**
 * This week against the usual, one calendar year of workout days, and the
 * workouts of the selected day (design-system 23d).
 */
export function Consistency({ sessions, now, weekStartsOn }: ConsistencyProps) {
  const currentYear = new Date(now).getFullYear()
  const [year, setYear] = useState(currentYear)
  const [selected, setSelected] = useState<number>()
  const { thisWeek, usual } = useMemo(
    () => workoutsPerWeek(sessions, { weekStartsOn, now }),
    [sessions, weekStartsOn, now],
  )
  const byDay = useMemo(() => workoutDays(sessions), [sessions])
  const days = useMemo(() => [...byDay.keys()], [byDay])
  const firstYear = days.length ? Math.min(currentYear, new Date(days[0]).getFullYear()) : currentYear

  // Before a tap, the day of the year's latest workout; days are oldest first.
  const shown = selected ?? days.findLast((day) => new Date(day).getFullYear() === year)
  const rows = shown === undefined ? [] : [...(byDay.get(shown) ?? [])].reverse()
  const showYear = (next: number) => {
    setYear(next)
    setSelected(undefined)
  }

  return (
    <section id="consistency" className="scroll-mt-10">
      <h2 className="pt-7 pb-2 text-lg font-semibold">Consistency</h2>
      <p className="-mt-1.5 text-sm text-muted-foreground tabular-nums">
        <ThisWeekLine thisWeek={thisWeek} usual={usual} />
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
            onClick={() => showYear(year - 1)}
          />
          <YearArrow
            label="Next year"
            icon={ChevronRight}
            disabled={year >= currentYear}
            onClick={() => showYear(year + 1)}
          />
        </div>
      </div>
      <div className="rounded-lg border bg-card px-3.5 pt-4 pb-3.5">
        <YearGrid
          year={year}
          weekStartsOn={weekStartsOn}
          days={days}
          selected={selected}
          onSelect={setSelected}
        />
      </div>
      <ul>
        {rows.map((session) => (
          <WorkoutRow key={session.workout.id} session={session} now={now} />
        ))}
      </ul>
    </section>
  )
}
