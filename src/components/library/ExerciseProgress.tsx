import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format } from 'date-fns'
import { ArrowDown, ArrowUp, ChevronRight, Equal, Pause, TrendingUp } from 'lucide-react'
import { AllSetsChart, E1rmChart, TopSetChart, VolumeChart, rirText, setText } from '@/components/library/ProgressCharts'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { workouts } from '@/db/repos'
import type { ExerciseHistoryEntry } from '@/db/repos'
import type { ExerciseRef, Unit } from '@/db/types'
import { workoutPath } from '@/lib/paths'
import { useUnit } from '@/settings/SettingsProvider'
import { formatE1rm } from '@/workouts/e1rm'
import {
  REP_MAX_ROWS,
  computeRecords,
  formatRecordDate,
  formatRecordWeight,
  progressStatus,
  type RecordSource,
  type SessionTopSet,
} from '@/workouts/records'
import { isBodyweight, progressSessions, type ProgressSession } from '@/workouts/progress'
import { toDisplay, unitLabel } from '@/workouts/units'

const rowLink =
  'outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50'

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
            ? `No new best e1RM in the last 3 sessions. Best ${formatE1rm(status.best.e1rm!, unit)} ${unitLabel(unit)} on ${format(status.best.workout.startedAt, 'd MMM')}.`
            : 'New best e1RM within the last 3 sessions.'}
        </span>
      </p>
    </div>
  )
}

type Mode = 'top' | 'e1rm' | 'all' | 'volume'

const MODES: { value: Mode; label: string }[] = [
  { value: 'top', label: 'Top set' },
  { value: 'e1rm', label: 'e1RM' },
  { value: 'all', label: 'All sets' },
  { value: 'volume', label: 'Volume' },
]

function modeCaption(mode: Mode, unit: Unit, bodyweight: boolean): string {
  const label = unitLabel(unit)
  switch (mode) {
    case 'top':
      return 'First working set of each session'
    case 'e1rm':
      return bodyweight ? 'Estimated from the top set and its RIR' : `Estimated from the top set and its RIR, ${label}`
    case 'all':
      return bodyweight
        ? 'Every working set, in reps. Top sets are highlighted.'
        : `Every working set, weight in ${label}. Top sets are highlighted.`
    case 'volume':
      return bodyweight
        ? 'Total reps for all working sets, per session'
        : `Weight × reps for all working sets, ${label} per session`
  }
}

function ChartMessage({ children }: { children: string }) {
  return <p className="px-4 py-7 text-center text-sm text-muted-foreground">{children}</p>
}

/** The four-way switch over one history (ANA-7); the chosen mode lives in `?mode=`. */
function ProgressChart({ sessions, unit }: { sessions: ProgressSession[]; unit: Unit }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const param = searchParams.get('mode')
  const mode: Mode = param === 'e1rm' || param === 'all' || param === 'volume' ? param : 'top'
  const bodyweight = isBodyweight(sessions)

  const select = (next: Mode) => {
    setSearchParams(
      (params) => {
        const updated = new URLSearchParams(params)
        if (next === 'top') updated.delete('mode')
        else updated.set('mode', next)
        return updated
      },
      { replace: true },
    )
  }

  const chart = () => {
    if (mode === 'e1rm' && sessions.every((s) => s.e1rm === null)) {
      return <ChartMessage>No e1RM for this exercise. It needs a weighted set of 12 reps or fewer.</ChartMessage>
    }
    if (sessions.length < 2) return <ChartMessage>Charts start with your second session.</ChartMessage>
    switch (mode) {
      case 'top':
        return <TopSetChart sessions={sessions} unit={unit} />
      case 'e1rm':
        return <E1rmChart sessions={sessions} unit={unit} />
      case 'all':
        return <AllSetsChart sessions={sessions} unit={unit} bodyweight={bodyweight} />
      case 'volume':
        return <VolumeChart sessions={sessions} unit={unit} bodyweight={bodyweight} />
    }
  }

  return (
    <section>
      <div className="px-4 pt-4">
        <SegmentedControl aria-label="Chart" value={mode} onValueChange={select} options={MODES} />
        <p className="mt-3 mb-2 text-[13px] text-muted-foreground">{modeCaption(mode, unit, bodyweight)}</p>
      </div>
      {chart()}
    </section>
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
    e1rm === null ? 'no e1RM' : `e1RM ${formatE1rm(e1rm, unit)} ${unitLabel(unit)}`,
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
            {session.e1rm === null ? '—' : formatE1rm(session.e1rm, unit)}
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

/** Progress charts, sessions, heaviest weight and the 1-12 rep-max grid of one exercise (LG-026; design-system 18). */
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
    const sessions = progressSessions(entries)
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
      <ProgressChart sessions={sessions} unit={unit} />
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
