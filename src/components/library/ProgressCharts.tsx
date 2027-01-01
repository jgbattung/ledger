import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { format } from 'date-fns'
import {
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  usePlotArea,
  useXAxisScale,
  useYAxisScale,
  type LabelProps,
  type TooltipContentProps,
} from 'recharts'
import type { Set as SetRecord, Unit } from '@/db/types'
import { formatE1rm } from '@/workouts/e1rm'
import { e1rmSeries, setPoints, type E1rmPoint, type ProgressSession, type SetPoint } from '@/workouts/progress'
import { formatRecordWeight, type SessionTopSet } from '@/workouts/records'
import { formatVolume } from '@/workouts/summary'
import { formatWeight, toDisplay, unitLabel } from '@/workouts/units'

export const rirText = (set: SetRecord) => `RIR ${set.rirIsPlus ? '6+' : set.rir}`

/** "100 kg × 6" or "BW × 12", through the one BW rule. */
export function setText(set: SetRecord, unit: Unit): string {
  const weight = formatRecordWeight(set.weight, unit)
  return `${weight.value}${weight.unit ? ` ${weight.unit}` : ''} × ${set.reps}`
}

export const axisTick = { fontSize: 12, fill: 'var(--muted-foreground)' }

/** A y domain padded around the data, never below zero. */
const pad = (lo: number, hi: number, min: number): [number, number] => {
  const margin = Math.max((hi - lo) * 0.2, min)
  return [Math.max(0, lo - margin), hi + margin]
}

const paddedDomain = ([lo, hi]: readonly [number, number]) => pad(lo, hi, 1)

export const tipBox = 'rounded-lg border border-border bg-popover px-3 py-2 text-sm tabular-nums shadow-md'

type ChartPoint = { label: string; weight: number; reps: number; session: SessionTopSet }

function ChartTip({ active, payload, unit }: Partial<TooltipContentProps<number, string>> & { unit: Unit }) {
  if (!active || !payload?.length) return null
  const { session } = payload[0].payload as ChartPoint
  return (
    <div className={tipBox}>
      <p className="text-[13px] text-muted-foreground">{format(session.workout.startedAt, 'EEE d MMM')}</p>
      <p className="font-semibold">
        {setText(session.set, unit)} <span className="font-normal text-muted-foreground">· {rirText(session.set)}</span>
      </p>
      <p className="text-[13px] text-muted-foreground">
        e1RM {session.e1rm === null ? '—' : `${formatE1rm(session.e1rm, unit)} ${unitLabel(unit)}`}
      </p>
    </div>
  )
}

/** Dual-axis by Ji's explicit override (PRD ANA-6): weight on the left, reps on the right. */
export function TopSetChart({ sessions, unit }: { sessions: SessionTopSet[]; unit: Unit }) {
  const data: ChartPoint[] = sessions.map((session) => ({
    label: format(session.workout.startedAt, 'd MMM'),
    weight: toDisplay(session.set.weight, unit),
    reps: session.set.reps,
    session,
  }))
  const bodyweightOnly = data.every((point) => point.weight === 0)

  return (
    <div className="px-4">
      <div className="flex items-center justify-between pb-2 text-[13px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-0.5 w-4 rounded-full bg-series-weight" />
          Weight ({unitLabel(unit)})
        </span>
        <span className="flex items-center gap-1.5">
          Reps
          <span aria-hidden="true" className="h-0.5 w-4 rounded-full bg-series-reps" />
        </span>
      </div>
      <div className="h-56" role="img" aria-label="Top set weight and reps for each session, oldest to newest">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
            <YAxis
              yAxisId="weight"
              orientation="left"
              width={40}
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              domain={bodyweightOnly ? [0, 1] : paddedDomain}
              ticks={bodyweightOnly ? [0] : undefined}
              tickFormatter={(value: number) => (bodyweightOnly && value === 0 ? 'BW' : String(Math.round(value * 10) / 10))}
            />
            <YAxis
              yAxisId="reps"
              orientation="right"
              width={32}
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              domain={paddedDomain}
            />
            <Tooltip content={<ChartTip unit={unit} />} cursor={{ stroke: 'var(--border)' }} />
            <Line
              yAxisId="weight"
              dataKey="weight"
              stroke="var(--series-weight)"
              strokeWidth={2}
              dot={{ r: 4, fill: 'var(--series-weight)', stroke: 'var(--background)', strokeWidth: 2 }}
              activeDot={{ r: 5, fill: 'var(--series-weight)', stroke: 'var(--background)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
            <Line
              yAxisId="reps"
              dataKey="reps"
              stroke="var(--series-reps)"
              strokeWidth={2}
              dot={{ r: 4, fill: 'var(--series-reps)', stroke: 'var(--background)', strokeWidth: 2 }}
              activeDot={{ r: 5, fill: 'var(--series-reps)', stroke: 'var(--background)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/* The one-axis charts of ANA-7: e1RM, all sets and volume, on a time scale. */

const day = (at: number) => format(at, 'd MMM')

const sessionCount = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`

const dateRange = (dates: number[]) => `${day(dates[0])} to ${day(dates[dates.length - 1])}`

export const timeAxis = (dates: number[]) => ({
  dataKey: 'at',
  type: 'number' as const,
  scale: 'time' as const,
  domain: ['dataMin', 'dataMax'] as ['dataMin', 'dataMax'],
  padding: { left: 12, right: 12 },
  ticks: [...new Set(dates)],
  interval: 'preserveStartEnd' as const,
  minTickGap: 24,
  tickFormatter: day,
  tick: axisTick,
  tickLine: false,
  axisLine: false,
})

/** The padded domain rounded out to round-numbered ticks, at most five or so. */
export function valueAxis(values: number[], integer = false) {
  const [lo, hi] = pad(Math.min(...values), Math.max(...values), 1)
  const magnitude = 10 ** Math.floor(Math.log10((hi - lo) / 4))
  const step = [1, 2, integer ? 5 : 2.5, 5, 10].map((m) => m * magnitude).find((s) => (hi - lo) / s <= 4)!
  const unit = integer ? Math.max(1, Math.ceil(step)) : step
  const bottom = Math.floor(lo / unit)
  const ticks = Array.from({ length: Math.ceil(hi / unit) - bottom + 1 }, (_, i) => Math.round((bottom + i) * unit * 100) / 100)
  return {
    width: 40,
    tick: axisTick,
    tickLine: false,
    axisLine: false,
    domain: [ticks[0], ticks[ticks.length - 1]],
    ticks,
    interval: 0 as const,
  }
}

export const seriesDot = { fill: 'var(--series-weight)', stroke: 'var(--background)', strokeWidth: 2 }

/** A dot on every point up to 14; above that only on the first, highest and latest. */
function lineDot(values: number[]) {
  const best = values.indexOf(Math.max(...values))
  return ({ cx, cy, index = 0 }: { cx?: number; cy?: number; index?: number }) =>
    values.length <= 14 || index === 0 || index === best || index === values.length - 1 ? (
      <circle key={index} cx={cx} cy={cy} r={4} {...seriesDot} />
    ) : (
      <g key={index} />
    )
}

type E1rmDatum = { at: number; value: number; point: E1rmPoint }

function E1rmTip({ active, payload, unit }: Partial<TooltipContentProps<number, string>> & { unit: Unit }) {
  if (!active || !payload?.length) return null
  const { at, point } = payload[0].payload as E1rmDatum
  return (
    <div className={tipBox}>
      <p className="text-[13px] text-muted-foreground">{format(at, 'EEE d MMM')}</p>
      <p className="font-semibold">{`e1RM ${formatE1rm(point.e1rm, unit)} ${unitLabel(unit)}`}</p>
      <p className="text-[13px] text-muted-foreground">{`${setText(point.set, unit)} · ${rirText(point.set)}`}</p>
    </div>
  )
}

export function E1rmChart({
  sessions,
  unit,
  compact = false,
}: {
  sessions: ProgressSession[]
  unit: Unit
  /** The Dashboard widget's size: shorter, no side padding and no printed values. */
  compact?: boolean
}) {
  const points = e1rmSeries(sessions)
  const data: E1rmDatum[] = points.map((point) => ({ at: point.workout.startedAt, value: toDisplay(point.e1rm, unit), point }))
  const dates = data.map((d) => d.at)
  const first = points[0]
  const latest = points[points.length - 1]
  const best = points.find((p) => p.best)!

  // A best close to an end point would collide with that end's label, so the end value goes below its dot.
  const near = (end: E1rmPoint) =>
    !best.first &&
    !best.latest &&
    Math.abs(best.workout.startedAt - end.workout.startedAt) <= 0.15 * (latest.workout.startedAt - first.workout.startedAt)

  const label = ({ viewBox, index = 0 }: LabelProps) => {
    const point = points[index]
    if (!point || !(point.first || point.best || point.latest)) return null
    const { x, y } = viewBox as { x: number; y: number }
    const below = (point.first && near(first)) || (point.latest && near(latest))
    const only = point.first && point.latest
    const anchor = only ? 'middle' : point.first ? 'start' : point.latest ? 'end' : 'middle'
    return (
      <text
        // The end anchors reach into the 12px side padding of the axis, so neither is cut.
        x={anchor === 'start' ? x - 8 : anchor === 'end' ? x + 10 : x}
        y={below ? y + 20 : y - 10}
        textAnchor={anchor}
        fontSize={12}
        fontWeight={500}
        fill="var(--foreground)"
        stroke="var(--background)"
        strokeWidth={4}
        paintOrder="stroke"
        className="tabular-nums"
      >
        {formatE1rm(point.e1rm, unit)}
      </text>
    )
  }

  const value = (p: E1rmPoint) => formatE1rm(p.e1rm, unit)

  return (
    <div className={compact ? undefined : 'px-4'}>
      <div
        // Recharts makes its layers focusable, so a tap would outline the plot.
        className={compact ? 'h-[130px] [&_g]:outline-none' : 'h-56'}
        role="img"
        aria-label={`e1RM in ${unitLabel(unit)} over ${sessionCount(points.length)}, ${dateRange(dates)}. First ${value(first)}, best ${value(best)}, latest ${value(latest)}.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={data}
            margin={{ top: compact ? 10 : 24, right: 0, bottom: 0, left: 0 }}
            accessibilityLayer={!compact}
            role={compact ? 'presentation' : undefined}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis {...timeAxis(dates)} />
            <YAxis {...valueAxis(data.map((d) => d.value))} />
            <Tooltip content={<E1rmTip unit={unit} />} cursor={{ stroke: 'var(--border)' }} />
            <Line
              dataKey="value"
              stroke="var(--series-weight)"
              strokeWidth={2}
              dot={lineDot(data.map((d) => d.value))}
              activeDot={{ r: 5, ...seriesDot }}
              isAnimationActive={false}
            >
              {compact ? null : <LabelList content={label} />}
            </Line>
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

type SetDatum = SetPoint & { y: number }
type Picked = { data: SetDatum[]; point: SetDatum; x: number; y: number; width: number }

/** The whole plot is the tap target: it picks the dot nearest to the pointer. */
function NearestDotArea({
  data,
  onPick,
  onLeave,
}: {
  data: SetDatum[]
  onPick: (picked: Picked) => void
  onLeave: () => void
}) {
  const area = usePlotArea()
  const xScale = useXAxisScale()
  const yScale = useYAxisScale()
  if (!area || !xScale || !yScale) return null

  const pick = (event: PointerEvent<SVGRectElement> | React.MouseEvent<SVGRectElement>) => {
    const box = event.currentTarget.ownerSVGElement!.getBoundingClientRect()
    const px = event.clientX - box.left
    const py = event.clientY - box.top
    let nearest: Picked | null = null
    let distance = Infinity
    for (const point of data) {
      const x = xScale(point.at)!
      const y = yScale(point.y)!
      const d = Math.hypot(x - px, y - py)
      if (d < distance) {
        distance = d
        nearest = { data, point, x, y, width: box.width }
      }
    }
    if (nearest) onPick(nearest)
  }

  return (
    <rect
      x={area.x}
      y={area.y}
      width={area.width}
      height={area.height}
      fill="transparent"
      onClick={pick}
      onPointerMove={pick}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') onLeave()
      }}
    />
  )
}

/** Above the dot, or below it when there is no room, and never past the chart's sides. */
function SetTip({ picked, unit }: { picked: Picked; unit: Unit }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const tip = ref.current!
    const above = picked.y - tip.offsetHeight - 10
    tip.style.top = `${above >= 0 ? above : picked.y + 10}px`
  }, [picked])
  const { point } = picked
  const shared = picked.data
    .filter((d) => d.at === point.at && d.y === point.y)
    .sort((a, b) => a.number - b.number)
  return (
    <div
      ref={ref}
      className={`pointer-events-none absolute z-10 whitespace-nowrap ${tipBox}`}
      style={{ left: picked.x, transform: `translateX(-${(picked.x / picked.width) * 100}%)` }}
    >
      {shared.map((d) => (
        <div key={d.set.id}>
          <p className="text-[13px] text-muted-foreground">{`${day(d.at)} · set ${d.number}`}</p>
          <p className="font-semibold">{`${setText(d.set, unit)} · ${rirText(d.set)}`}</p>
        </div>
      ))}
    </div>
  )
}

export function AllSetsChart({
  sessions,
  unit,
  bodyweight,
}: {
  sessions: ProgressSession[]
  unit: Unit
  bodyweight: boolean
}) {
  // Top sets last, so they are drawn over the others.
  const data: SetDatum[] = useMemo(
    () =>
      setPoints(sessions)
        .map((p) => ({ ...p, y: bodyweight ? p.set.reps : toDisplay(p.set.weight, unit) }))
        .sort((a, b) => Number(a.isTop) - Number(b.isTop)),
    [sessions, unit, bodyweight],
  )
  const [picked, setPicked] = useState<Picked | null>(null)
  // A pick made on other data is stale.
  const selected = picked?.data === data ? picked : null
  const dates = sessions.map((s) => s.workout.startedAt)
  const heaviest = Math.max(...data.map((d) => d.set.weight))
  const mostReps = Math.max(...data.map((d) => d.set.reps))
  const measure = bodyweight ? 'reps' : `weight in ${unitLabel(unit)}`
  const most = bodyweight ? `most reps ${mostReps}` : `heaviest ${formatWeight(heaviest, unit)}`

  const dot = (props: unknown) => {
    const { cx, cy, payload } = props as { cx: number; cy: number; payload: SetDatum }
    const on = selected !== null && selected.point.at === payload.at && selected.point.y === payload.y
    return (
      <circle
        cx={cx}
        cy={cy}
        r={payload.isTop ? 5 : 4}
        fill={payload.isTop ? 'var(--series-weight)' : 'var(--muted-foreground)'}
        stroke={on ? 'var(--foreground)' : 'var(--background)'}
        strokeWidth={2}
        pointerEvents="none"
      />
    )
  }

  return (
    <div className="px-4">
      <ul className="flex gap-4 pb-2 text-[13px] text-muted-foreground">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-series-weight" />
          Top set
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-muted-foreground" />
          Other sets
        </li>
      </ul>
      <div className="relative">
        <div
          className="h-56"
          role="img"
          aria-label={`Every working set, ${measure}, over ${sessionCount(sessions.length)}, ${dateRange(dates)}. ${data.length} ${data.length === 1 ? 'set' : 'sets'}, ${most}.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 8, right: 0, bottom: 0, left: 0 }} accessibilityLayer={false} role="presentation">
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis {...timeAxis(dates)} />
              <YAxis {...valueAxis(data.map((d) => d.y), bodyweight)} dataKey="y" type="number" />
              <NearestDotArea data={data} onPick={setPicked} onLeave={() => setPicked(null)} />
              <Scatter data={data} shape={dot} isAnimationActive={false} />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        {selected ? <SetTip picked={selected} unit={unit} /> : null}
      </div>
    </div>
  )
}

type VolumeDatum = { at: number; value: number; session: ProgressSession }

const repCount = (n: number) => `${n} ${n === 1 ? 'rep' : 'reps'}`

function VolumeTip({
  active,
  payload,
  unit,
  bodyweight,
}: Partial<TooltipContentProps<number, string>> & { unit: Unit; bodyweight: boolean }) {
  if (!active || !payload?.length) return null
  const { at, session } = payload[0].payload as VolumeDatum
  const sets = session.sets.length
  return (
    <div className={tipBox}>
      <p className="text-[13px] text-muted-foreground">{format(at, 'EEE d MMM')}</p>
      <p className="font-semibold">
        {bodyweight
          ? repCount(session.totalReps)
          : `${formatVolume(session.volumeKg, unit)} ${unitLabel(unit)} · ${sets} ${sets === 1 ? 'set' : 'sets'}`}
      </p>
    </div>
  )
}

export function VolumeChart({
  sessions,
  unit,
  bodyweight,
}: {
  sessions: ProgressSession[]
  unit: Unit
  bodyweight: boolean
}) {
  const data: VolumeDatum[] = sessions.map((session) => ({
    at: session.workout.startedAt,
    value: bodyweight ? session.totalReps : toDisplay(session.volumeKg, unit),
    session,
  }))
  const dates = data.map((d) => d.at)
  const value = (d: VolumeDatum) => (bodyweight ? repCount(d.value) : formatVolume(d.session.volumeKg, unit))
  const highest = data.reduce((top, d) => (d.value > top.value ? d : top))
  const measure = bodyweight ? 'Total reps' : `Volume in ${unitLabel(unit)}`

  return (
    <div className="px-4">
      <div
        className="h-56"
        role="img"
        aria-label={`${measure} per session, ${sessionCount(data.length)}, ${dateRange(dates)}. First ${value(data[0])}, highest ${value(highest)}, latest ${value(data[data.length - 1])}.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis {...timeAxis(dates)} />
            <YAxis
              {...valueAxis(data.map((d) => d.value), true)}
              width={46}
              tickFormatter={(v: number) => Math.round(v).toLocaleString('en-US')}
            />
            <Tooltip content={<VolumeTip unit={unit} bodyweight={bodyweight} />} cursor={{ stroke: 'var(--border)' }} />
            <Line
              dataKey="value"
              stroke="var(--series-weight)"
              strokeWidth={2}
              dot={lineDot(data.map((d) => d.value))}
              activeDot={{ r: 5, ...seriesDot }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
