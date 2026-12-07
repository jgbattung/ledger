import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import { ArrowDown, ArrowUp, ChevronRight, Equal, Pause, TrendingUp } from 'lucide-react'
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts'
import { workouts } from '@/db/repos'
import type { ExerciseHistoryEntry } from '@/db/repos'
import type { ExerciseRef, Set as SetRecord, Unit } from '@/db/types'
import { workoutPath } from '@/lib/paths'
import { useUnit } from '@/settings/SettingsProvider'
import {
  REP_MAX_ROWS,
  computeRecords,
  formatRecordDate,
  formatRecordWeight,
  progressStatus,
  topSetProgression,
  type RecordSource,
  type SessionTopSet,
} from '@/workouts/records'
import { toDisplay, unitLabel } from '@/workouts/units'

const rowLink =
  'outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50'

const rirText = (set: SetRecord) => `RIR ${set.rirIsPlus ? '6+' : set.rir}`

/** "100 kg × 6" or "BW × 12", through the one BW rule. */
function setText(set: SetRecord, unit: Unit): string {
  const weight = formatRecordWeight(set.weight, unit)
  return `${weight.value}${weight.unit ? ` ${weight.unit}` : ''} × ${set.reps}`
}

const e1rmText = (kg: number, unit: Unit) => toDisplay(kg, unit).toFixed(1)

function SectionHeading({ title, sub }: { title: string; sub?: string }) {
  return (
    <h2 className="px-4 pt-6 pb-1.5 text-lg font-semibold">
      {title}
      {sub ? <span className="ml-2 text-[13px] font-normal text-muted-foreground">{sub}</span> : null}
    </h2>
  )
}

function StatusBanner({ status, unit }: { status: NonNullable<ReturnType<typeof progressStatus>>; unit: Unit }) {
  const stalling = status.kind === 'stalling'
  const Icon = stalling ? Pause : TrendingUp
  return (
    <div className="mx-4 mt-4 flex min-h-12 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
      <Icon className={stalling ? 'size-5 shrink-0 text-warning' : 'size-5 shrink-0 text-success'} aria-hidden="true" />
      <p className="text-sm">
        <span className="font-semibold">{stalling ? 'Stalling' : 'Improving'}</span>{' '}
        <span className="text-muted-foreground">
          {stalling
            ? `No new best e1RM in the last 3 sessions. Best ${e1rmText(status.best.e1rm!, unit)} ${unitLabel(unit)} on ${format(status.best.workout.startedAt, 'd MMM')}.`
            : 'New best e1RM within the last 3 sessions.'}
        </span>
      </p>
    </div>
  )
}

type ChartPoint = { label: string; weight: number; reps: number; session: SessionTopSet }

function ChartTip({ active, payload, unit }: Partial<TooltipContentProps<number, string>> & { unit: Unit }) {
  if (!active || !payload?.length) return null
  const { session } = payload[0].payload as ChartPoint
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-sm tabular-nums shadow-md">
      <p className="text-[13px] text-muted-foreground">{format(session.workout.startedAt, 'EEE d MMM')}</p>
      <p className="font-semibold">
        {setText(session.set, unit)} <span className="font-normal text-muted-foreground">· {rirText(session.set)}</span>
      </p>
      <p className="text-[13px] text-muted-foreground">
        e1RM {session.e1rm === null ? '—' : `${e1rmText(session.e1rm, unit)} ${unitLabel(unit)}`}
      </p>
    </div>
  )
}

/** Dual-axis by Ji's explicit override (PRD ANA-6): weight on the left, reps on the right. */
function TopSetChart({ sessions, unit }: { sessions: SessionTopSet[]; unit: Unit }) {
  const data: ChartPoint[] = sessions.map((session) => ({
    label: format(session.workout.startedAt, 'd MMM'),
    weight: toDisplay(session.set.weight, unit),
    reps: session.set.reps,
    session,
  }))
  const bodyweightOnly = data.every((point) => point.weight === 0)
  const pad = (lo: number, hi: number, min: number): [number, number] => {
    const margin = Math.max((hi - lo) * 0.2, min)
    return [Math.max(0, lo - margin), hi + margin]
  }
  const axisTick = { fontSize: 12, fill: 'var(--muted-foreground)' }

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
              domain={bodyweightOnly ? [0, 1] : ([lo, hi]: readonly [number, number]) => pad(lo, hi, 1)}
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
              domain={([lo, hi]: readonly [number, number]) => pad(lo, hi, 1)}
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

/** The stored kg change in the display unit, rounded to one decimal. */
const displayChange = (change: number, unit: Unit) => Math.round(toDisplay(change, unit) * 10) / 10

function ChangeText({ change, unit }: { change: number | null; unit: Unit }) {
  if (change === null) return null
  const rounded = displayChange(change, unit)
  const Icon = rounded > 0 ? ArrowUp : rounded < 0 ? ArrowDown : Equal
  return (
    <span className="inline-flex items-center gap-0.5 text-[13px] text-muted-foreground">
      <Icon className="size-3" aria-hidden="true" />
      {rounded > 0 ? '+' : ''}
      {rounded.toFixed(1)}
    </span>
  )
}

/** Spoken form of a session row: the visible measurements, which the link's label would otherwise replace. */
function sessionLabel({ workout, set, e1rm, change, newBest }: SessionTopSet, unit: Unit): string {
  const parts = [
    `Open workout, ${workout.name}, ${format(workout.startedAt, 'EEE d MMM')}`,
    setText(set, unit),
    rirText(set),
    e1rm === null ? 'no e1RM' : `e1RM ${e1rmText(e1rm, unit)} ${unitLabel(unit)}`,
  ]
  if (change !== null) {
    const rounded = displayChange(change, unit)
    parts.push(
      rounded === 0 ? 'no change' : `${rounded > 0 ? 'up' : 'down'} ${Math.abs(rounded).toFixed(1)} ${unitLabel(unit)}`,
    )
  }
  if (newBest) parts.push('new best')
  return parts.join(', ')
}

function SessionRow({ session, unit }: { session: SessionTopSet; unit: Unit }) {
  const { workout, set } = session
  return (
    <li className="border-b border-border first:border-t">
      <Link
        to={workoutPath(workout.id)}
        aria-label={sessionLabel(session, unit)}
        className={`grid min-h-14 grid-cols-[56px_minmax(0,1fr)_auto_16px] items-center gap-2.5 px-4 py-2 tabular-nums ${rowLink}`}
      >
        <span className="text-[13px] text-muted-foreground">{format(workout.startedAt, 'd MMM')}</span>
        <span className="min-w-0">
          <span className="block truncate text-base font-medium">{setText(set, unit)}</span>
          <span className="block text-[13px] text-muted-foreground">{rirText(set)}</span>
        </span>
        <span className="text-right">
          <span className="block text-base font-semibold">
            {session.e1rm === null ? '—' : e1rmText(session.e1rm, unit)}
          </span>
          <span className="flex items-center justify-end gap-1.5">
            {session.newBest ? <span className="text-[13px] font-medium">new best</span> : null}
            <ChangeText change={session.change} unit={unit} />
          </span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  )
}

function HeaviestRow({ source, unit }: { source: RecordSource; unit: Unit }) {
  const weight = formatRecordWeight(source.set.weight, unit)
  return (
    <div className="border-y border-border">
      <Link
        to={workoutPath(source.workout.id)}
        className={`grid grid-cols-[minmax(0,1fr)_auto_16px] items-center gap-2.5 px-4 py-3 tabular-nums ${rowLink}`}
      >
        <span className="min-w-0">
          <span className="text-[22px] font-semibold">{weight.value}</span>
          {weight.unit ? <span className="ml-1 text-sm font-medium text-muted-foreground">{weight.unit}</span> : null}
          <span className="ml-1.5 text-base font-medium">× {source.set.reps}</span>
        </span>
        <span className="text-[13px] text-muted-foreground">{formatRecordDate(source.workout.startedAt)}</span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
      </Link>
    </div>
  )
}

const gridCols = 'grid grid-cols-[44px_88px_minmax(0,1fr)_16px] items-center gap-2 px-4'

function RepMaxGrid({ rows, unit }: { rows: (RecordSource | null)[]; unit: Unit }) {
  return (
    <div>
      <div
        aria-hidden="true"
        className={`${gridCols} border-b border-border pb-1.5 text-xs font-medium tracking-wider text-muted-foreground uppercase`}
      >
        <span>Reps</span>
        <span>Weight</span>
        <span>Set</span>
        <span />
      </div>
      <ul>
        {rows.map((source, index) => {
          const reps = index + 1
          if (!source) {
            return (
              <li key={reps} className={`${gridCols} min-h-11 border-b border-border tabular-nums`}>
                <span className="text-[15px] font-semibold">{reps}</span>
                <span className="text-muted-foreground" aria-hidden="true">
                  —
                </span>
                <span className="sr-only">{reps} reps: no set yet</span>
                <span />
              </li>
            )
          }
          const weight = formatRecordWeight(source.set.weight, unit)
          return (
            <li key={reps} className="border-b border-border">
              <Link
                to={workoutPath(source.workout.id)}
                className={`${gridCols} min-h-11 tabular-nums ${rowLink}`}
              >
                <span className="text-[15px] font-semibold">{reps}</span>
                <span className="text-base font-medium">
                  {weight.value}
                  {weight.unit ? <span className="ml-1 text-sm text-muted-foreground">{weight.unit}</span> : null}
                </span>
                <span className="truncate text-[13px] text-muted-foreground">
                  {setText(source.set, unit)} · {formatRecordDate(source.workout.startedAt)}
                </span>
                <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Top-set e1RM progression, heaviest weight and the 1-12 rep-max grid of one exercise (LG-026; design-system 18). */
export function ExerciseProgress({ exerciseRef }: { exerciseRef: ExerciseRef }) {
  const [entries, setEntries] = useState<ExerciseHistoryEntry[] | null>(null)
  const unit = useUnit()
  const { source, exerciseId } = exerciseRef

  useEffect(() => {
    let cancelled = false
    void workouts.historyForExercise({ source, exerciseId }).then((loaded) => {
      if (!cancelled) setEntries(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [source, exerciseId])

  const derived = useMemo(() => {
    if (entries === null) return null
    const records = computeRecords(entries)
    if (!records) return { records: null }
    const sessions = topSetProgression(entries)
    return { records, sessions, status: progressStatus(sessions) }
  }, [entries])

  if (derived === null) return null

  if (!derived.records) {
    return (
      <div className="px-4 pt-16 text-center">
        <p className="text-lg font-semibold">No progress yet</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Log a working set of this exercise and its progress shows up here.
        </p>
      </div>
    )
  }

  const { records, sessions, status } = derived
  return (
    <div className="pb-8">
      {status ? <StatusBanner status={status} unit={unit} /> : null}
      {sessions.length >= 2 ? (
        <section>
          <SectionHeading title="Top set" sub="first working set of each session" />
          <TopSetChart sessions={sessions} unit={unit} />
        </section>
      ) : null}
      <section>
        <SectionHeading title="Sessions" sub={`newest first · e1RM in ${unitLabel(unit)}`} />
        <ul>
          {[...sessions].reverse().map((session) => (
            <SessionRow key={session.workout.id} session={session} unit={unit} />
          ))}
        </ul>
      </section>
      <section>
        <SectionHeading title="Heaviest weight" />
        <HeaviestRow source={records.heaviest} unit={unit} />
      </section>
      <section>
        <SectionHeading title="Rep maxes" sub={`best weight for at least N reps, 1-${REP_MAX_ROWS}`} />
        <RepMaxGrid rows={records.repMaxes} unit={unit} />
      </section>
    </div>
  )
}
