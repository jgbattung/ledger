import { format } from 'date-fns'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts'
import { axisTick, tipBox } from '@/components/library/ProgressCharts'
import { cn } from '@/lib/utils'
import { countOf, formatSets, roundSets } from '@/workouts/analytics'

export type ChartWeek = { start: number; current: boolean; sets: number; workouts?: number }

const day = (at: number) => format(at, 'd MMM')

function WeekTip({ active, payload }: Partial<TooltipContentProps<number, string>>) {
  if (!active || !payload?.length) return null
  const { start, current, sets, workouts } = payload[0].payload as ChartWeek
  return (
    <div className={tipBox}>
      <p className="text-[13px] text-muted-foreground">
        Week of {day(start)}
        {current ? ' (so far)' : ''}
      </p>
      <p>
        <span className="font-semibold">{countOf(sets, 'set')}</span>
        {workouts === undefined ? null : (
          <span className="text-muted-foreground"> · {countOf(workouts, 'workout')}</span>
        )}
      </p>
    </div>
  )
}

/**
 * One bar per week, the current one last and lighter, with the average of the
 * complete weeks as a dashed line when one is given (design-system 23). The
 * label says every value.
 */
export function WeeklySetsChart({
  label,
  weeks,
  average,
  className,
}: {
  label: string
  weeks: ChartWeek[]
  average?: number
  /** Can replace the 180px height. */
  className?: string
}) {
  const data = weeks.map((week) => ({
    ...week,
    fill: week.current ? 'var(--series-now)' : 'var(--series-weight)',
  }))
  // Every nth week counted back from "Now", at most four labels.
  const step = Math.ceil(weeks.length / 4)
  const ticks = weeks.filter((_, i) => (weeks.length - 1 - i) % step === 0).map((week) => week.start)
  const current = weeks[weeks.length - 1].start
  const showAverage = average !== undefined && roundSets(average) > 0
  const values = weeks
    .map((week) => `${week.current ? 'this week so far' : day(week.start)}: ${week.sets}`)
    .join(', ')

  return (
    <div
      // Recharts makes its layers focusable, so a tap would outline the plot.
      className={cn('h-[180px] [&_g]:outline-none', className)}
      role="img"
      aria-label={`${label}. ${values}.${showAverage ? ` Average ${formatSets(average)}.` : ''}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          // The average's name needs the room above the plot.
          margin={{ top: average === undefined ? 10 : 20, right: 6, bottom: 0, left: 0 }}
          barCategoryGap={1}
          accessibilityLayer={false}
          role="presentation"
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="start"
            ticks={ticks}
            interval={0}
            tickFormatter={(at: number) => (at === current ? 'Now' : day(at))}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            height={22}
          />
          <YAxis
            width={36}
            allowDecimals={false}
            // The grid drops lines it measures as too close, without the tick font size.
            interval={0}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip content={<WeekTip />} cursor={false} isAnimationActive={false} />
          <Bar dataKey="sets" maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          {showAverage && (
            <ReferenceLine
              y={average}
              stroke="var(--muted-foreground)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
              // Named above the plot, clear of the bars.
              label={({ viewBox }: { viewBox?: unknown }) => {
                const { x, width } = viewBox as { x: number; width: number }
                return (
                  <text x={x + width} y={12} textAnchor="end" {...axisTick} className="tabular-nums">
                    Average {formatSets(average)}
                  </text>
                )
              }}
            />
          )}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
