import { format } from 'date-fns'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts'
import { axisTick, tipBox } from '@/components/library/ProgressCharts'
import { countOf, type RollingDays, type RollingVolume, type WeeksWindow } from '@/workouts/analytics'

const day = (at: number) => format(at, 'd MMM')

const dot = { fill: 'var(--series-weight)', stroke: 'var(--background)', strokeWidth: 2 }

function DayTip({
  active,
  payload,
  days,
}: Partial<TooltipContentProps<number, string>> & { days: RollingDays }) {
  if (!active || !payload?.length) return null
  const point = payload[0].payload as RollingVolume['series'][number]
  return (
    <div className={tipBox}>
      <p className="text-[13px] text-muted-foreground">{day(point.day)}</p>
      <p>
        <span className="font-semibold">{countOf(point.sets, 'set')}</span> in {days} days
      </p>
    </div>
  )
}

/**
 * The rolling value on every day of the window, today marked with a dot
 * (design-system 23e). Too many values to read out, so the label summarizes.
 */
export function RollingSetsChart({
  days,
  window,
  series,
}: {
  days: RollingDays
  window: WeeksWindow
  series: RollingVolume['series']
}) {
  const last = series.length - 1
  // Four labels counted back from today: every 7, 14 or 21 days.
  const step = (window / 4) * 7
  const ticks = series.filter((_, i) => (last - i) % step === 0).map((point) => point.day)
  const highest = Math.max(...series.map((point) => point.sets))

  return (
    <div
      // Recharts makes its layers focusable, so a tap would outline the plot.
      className="h-[180px] [&_g]:outline-none"
      role="img"
      aria-label={`Working sets in the last ${days} days, each day from ${day(series[0].day)} to ${day(series[last].day)}. First ${series[0].sets}, highest ${highest}, latest ${series[last].sets}.`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={series}
          margin={{ top: 10, right: 6, bottom: 0, left: 0 }}
          accessibilityLayer={false}
          role="presentation"
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis
            dataKey="day"
            ticks={ticks}
            // Moves today's label inwards instead of cutting it.
            interval="preserveEnd"
            tickFormatter={day}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            height={22}
          />
          <YAxis width={36} allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} />
          <Tooltip
            content={<DayTip days={days} />}
            cursor={{ stroke: 'var(--border)' }}
            isAnimationActive={false}
          />
          <Line
            dataKey="sets"
            stroke="var(--series-weight)"
            strokeWidth={2}
            dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) =>
              index === last ? (
                <circle key={index} cx={cx} cy={cy} r={4} {...dot} />
              ) : (
                <g key={index} />
              )
            }
            activeDot={{ r: 5, ...dot }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
