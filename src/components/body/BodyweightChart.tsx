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
import { entryDate, entryTime } from '@/body/bodyweight'
import { seriesDot, timeAxis, tipBox, valueAxis } from '@/components/library/ProgressCharts'
import { now } from '@/db/ids'
import type { BodyMetric, Unit } from '@/db/types'
import { cn } from '@/lib/utils'
import { formatWeight, toDisplay, unitLabel } from '@/workouts/units'

type Datum = { at: number; value: number; kg: number }

function EntryTip({
  active,
  payload,
  unit,
  allRange,
}: Partial<TooltipContentProps<number, string>> & { unit: Unit; allRange: boolean }) {
  if (!active || !payload?.length) return null
  const { at, kg } = payload[0].payload as Datum
  return (
    <div className={tipBox}>
      <p className="text-[13px] text-muted-foreground">{`${entryDate(at, now(), allRange)}, ${entryTime(at)}`}</p>
      <p className="font-semibold">{`${formatWeight(kg, unit)} ${unitLabel(unit)}`}</p>
    </div>
  )
}

/** One tick per calendar day, about four in all, counted back from the latest. */
function dayTicks(data: Datum[]): number[] {
  const days = [...new Map(data.map((d) => [format(d.at, 'yyyy-MM-dd'), d.at])).values()]
  const step = Math.ceil(days.length / 4)
  return days.filter((_, i) => (days.length - 1 - i) % step === 0)
}

/** The weight of every entry over time, two or more, oldest first (design-system 25). */
export function BodyweightChart({
  entries,
  unit,
  allRange = false,
  compact = false,
}: {
  entries: BodyMetric[]
  unit: Unit
  allRange?: boolean
  compact?: boolean
}) {
  const data: Datum[] = entries.map((entry) => ({
    at: entry.measuredAt,
    value: toDisplay(entry.value, unit),
    kg: entry.value,
  }))
  // The name is read from the plotted array, so it cannot differ from the line.
  const text = (kg: number) => formatWeight(kg, unit)
  const weights = data.map((d) => d.kg)
  const first = data[0]
  const latest = data[data.length - 1]
  const date = (at: number) => format(at, 'd MMM yyyy')
  const label = `Bodyweight in ${unitLabel(unit)}, ${data.length} entries, ${date(first.at)} to ${date(latest.at)}. First ${text(first.kg)}, lowest ${text(Math.min(...weights))}, highest ${text(Math.max(...weights))}, latest ${text(latest.kg)}.`

  return (
    // Recharts makes its layers focusable, so a tap would outline the plot.
    <div
      className={cn('[&_g]:outline-none', compact ? 'h-[130px]' : 'h-[200px]')}
      role="img"
      aria-label={label}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={data}
          margin={{ top: 10, right: 0, bottom: 0, left: 0 }}
          accessibilityLayer={false}
          role="presentation"
        >
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis {...timeAxis(dayTicks(data))} />
          <YAxis {...valueAxis(data.map((d) => d.value))} />
          <Tooltip
            content={<EntryTip unit={unit} allRange={allRange} />}
            cursor={{ stroke: 'var(--border)' }}
            isAnimationActive={false}
          />
          <Line
            dataKey="value"
            stroke="var(--series-weight)"
            strokeWidth={2}
            dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) =>
              data.length <= 14 || index === data.length - 1 ? (
                <circle key={index} cx={cx} cy={cy} r={4} {...seriesDot} />
              ) : (
                <g key={index} />
              )
            }
            activeDot={{ r: 5, ...seriesDot }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
