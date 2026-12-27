import type { MouseEvent } from 'react'
import { addDays, differenceInCalendarDays, eachDayOfInterval, format, startOfWeek } from 'date-fns'
import type { WeekStart } from '@/db/types'
import { nearestDay, weekOptions } from '@/workouts/analytics'

/** One unit is the pitch of a week column; a square takes 0.74 of it. */
const SQUARE = 0.74
const GAP = 1 - SQUARE

const MONTHS = Array.from({ length: 12 }, (_, month) => format(new Date(2026, month, 1), 'MMM'))

type YearGridProps = {
  year: number
  weekStartsOn: WeekStart
  /** Local starts of the days with a workout, ms; other years are left out. */
  days: number[]
  /** The outlined day. */
  selected?: number
  /** A tap anywhere on the grid picks the nearest workout day of the year. */
  onSelect?: (day: number) => void
}

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value))

/**
 * One calendar year as a square per day, a column per week (design-system 23d).
 * Drawn in units of a column, so it is as wide as its container without measuring.
 */
export function YearGrid({ year, weekStartsOn, days, selected, onSelect }: YearGridProps) {
  const first = new Date(year, 0, 1)
  const gridStart = startOfWeek(first, weekOptions(weekStartsOn))
  const trained = new Set(days.filter((day) => new Date(day).getFullYear() === year))
  const squares = eachDayOfInterval({ start: first, end: new Date(year, 11, 31) }).map((day) => {
    const index = differenceInCalendarDays(day, gridStart)
    return { day, column: Math.floor(index / 7), row: index % 7 }
  })
  const columns = squares[squares.length - 1].column + 1

  const perMonth = MONTHS.map(() => 0)
  for (const day of trained) perMonth[new Date(day).getMonth()] += 1
  const name = `Workout days in ${year}: ${trained.size}. ${MONTHS.map((month, i) => `${month} ${perMonth[i]}`).join(', ')}.`

  const select = ({ clientX, clientY, currentTarget }: MouseEvent<SVGSVGElement>) => {
    const box = currentTarget.getBoundingClientRect()
    const column = Math.floor(((clientX - box.left) / box.width) * (columns - GAP))
    const row = Math.floor(((clientY - box.top) / box.height) * (7 - GAP))
    const tapped = addDays(gridStart, clamp(column, columns - 1) * 7 + clamp(row, 6))
    const day = nearestDay([...trained], tapped.getTime())
    if (day !== undefined) onSelect?.(day)
  }

  return (
    <>
      <svg
        role="img"
        aria-label={name}
        viewBox={`0 0 ${columns - GAP} ${7 - GAP}`}
        onClick={select}
        className="block h-auto w-full touch-pan-y overflow-visible"
      >
        {squares.map(({ day, column, row }) => {
          const date = format(day, 'yyyy-MM-dd')
          const isTrained = trained.has(day.getTime())
          return (
            <rect
              key={date}
              data-day={date}
              data-trained={isTrained ? '' : undefined}
              x={column}
              y={row}
              width={SQUARE}
              height={SQUARE}
              rx={SQUARE * 0.2}
              className={isTrained ? 'fill-series-weight' : 'fill-[var(--day-off)]'}
              {...(day.getTime() === selected && {
                stroke: 'var(--foreground)',
                strokeWidth: 1.5,
                vectorEffect: 'non-scaling-stroke',
              })}
            />
          )
        })}
      </svg>
      <div
        aria-hidden="true"
        className="mt-2 flex justify-between text-[10px] leading-[14px] text-muted-foreground"
      >
        {MONTHS.map((month) => (
          <span key={month}>{month}</span>
        ))}
      </div>
    </>
  )
}
