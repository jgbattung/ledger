import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { Consistency } from '@/components/levels/Consistency'
import { RecordsList } from '@/components/levels/RecordsList'
import { RollingDaysControl } from '@/components/levels/RollingDaysControl'
import { RollingSetsChart } from '@/components/levels/RollingSetsChart'
import { WeeklySetsChart } from '@/components/levels/WeeklySetsChart'
import { WeeksControl } from '@/components/levels/WeeksControl'
import { MuscleLegend, MuscleMap } from '@/components/summary/MuscleMap'
import { SegmentedControl } from '@/components/ui/segmented-control'
import type { WorkoutSession } from '@/db/repos'
import type { Muscle } from '@/exercises/types'
import { musclePath } from '@/lib/paths'
import { useScrollRestore } from '@/lib/useScrollRestore'
import { useSettings } from '@/settings/SettingsProvider'
import {
  countOf,
  formatSets,
  historyByExerciseFrom,
  parseWeeks,
  rollingVolume,
  roundSets,
  sentenceCase,
  weeklyLevel,
  weeklyVolume,
  type RollingDays,
  type WeeklyVolume,
  type WeeksWindow,
} from '@/workouts/analytics'
import { primaryMusclesOf, type MuscleLevels } from '@/workouts/summary'
import { useFinishedSessions } from '@/workouts/useFinishedSessions'

type MuscleValue = { muscle: Muscle; value: number }

const VIEWS = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'rolling', label: 'Rolling' },
] as const

/** Most first; ties keep `ALL_MUSCLES` order. */
const ranked = (values: MuscleValue[]) =>
  values.filter((row) => row.value > 0).sort((a, b) => roundSets(b.value) - roundSets(a.value))

/** "Lats, upper back" */
const nameList = (names: string[]) => sentenceCase(names.join(', '))

function ByMuscle({ rows, weeks }: { rows: MuscleValue[]; weeks: WeeksWindow }) {
  if (rows.length === 0) return null
  const top = rows[0].value
  return (
    <ul className="border-t border-border">
      {rows.map(({ muscle, value }) => (
        <li key={muscle} className="border-b border-border">
          <Link
            to={musclePath(muscle, weeks)}
            className="grid min-h-touch-min grid-cols-[96px_minmax(0,1fr)_34px_16px] items-center gap-2.5 py-1 tabular-nums outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
          >
            <span className="text-sm font-medium">{sentenceCase(muscle)}</span>
            <span
              aria-hidden="true"
              className="h-2 rounded-r bg-series-weight"
              style={{ width: `${(value / top) * 100}%` }}
            />
            <span className="text-right text-sm font-semibold">{formatSets(value)}</span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** The map, the volume (weekly or rolling) and the muscle ranking, once a set counts. */
function Volume({
  volume,
  weeks,
  sessions,
  now,
}: {
  volume: WeeklyVolume
  weeks: WeeksWindow
  sessions: WorkoutSession[]
  now: number
}) {
  const [view, setView] = useState<(typeof VIEWS)[number]['value']>('weekly')
  const [days, setDays] = useState<RollingDays>(7)
  const { fullWeeks, total, muscles } = volume
  // No complete week yet: this week's sets stand in for the averages.
  const firstWeek = fullWeeks === 0
  const rolling = useMemo(
    () =>
      view === 'rolling' && !firstWeek
        ? rollingVolume(sessions, { days, window: weeks, now, musclesOf: primaryMusclesOf })
        : null,
    [view, firstWeek, sessions, days, weeks, now],
  )
  const values = muscles.map((row) => ({
    muscle: row.muscle,
    value: firstWeek ? row.soFar : row.average,
  }))
  const valueOf = new Map(values.map((row) => [row.muscle, row.value]))
  const levels: MuscleLevels = Object.fromEntries(
    values.map((row) => [row.muscle, weeklyLevel(row.value)]),
  )
  // What By muscle and the lines under it list; the map keeps the weekly values.
  const listed = rolling
    ? rolling.muscles.map((row) => ({ muscle: row.muscle, value: row.sets }))
    : values
  const thisWeekOnly =
    firstWeek || rolling
      ? []
      : ranked(
          muscles
            .filter((row) => row.average === 0)
            .map((row) => ({ muscle: row.muscle, value: row.soFar })),
        )
  const untrained = rolling
    ? rolling.muscles.filter((row) => row.sets === 0)
    : muscles.filter((row) => row.average === 0 && row.soFar === 0)
  // The series ends today, so its last value is the current one.
  const latest = rolling?.series[rolling.series.length - 1].sets

  return (
    <>
      {firstWeek ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Averages start after your first full week.
        </p>
      ) : (
        <WeeksControl weeks={weeks} />
      )}

      <MuscleMap
        levels={levels}
        showViewLabels
        figureClassName="h-[300px]"
        className="mt-3"
        linkOf={(muscle) => ({
          to: musclePath(muscle, weeks),
          label: `${sentenceCase(muscle)}, ${countOf(valueOf.get(muscle)!, 'set')} ${firstWeek ? 'this week' : 'a week'}`,
        })}
      />
      <MuscleLegend
        className="mt-3"
        labels={['Under 5', '5-9', firstWeek ? '10+ sets this week' : '10+ sets a week']}
      />
      <p className="mt-1.5 text-center text-[13px] text-muted-foreground">
        {firstWeek
          ? 'Sets so far this week'
          : `Average sets a week, last ${fullWeeks === 1 ? 'full week' : `${fullWeeks} full weeks`}`}
        . Tap a muscle for detail.
      </p>

      <section id="volume" className="scroll-mt-10">
        <SectionHeading title="Volume">working sets</SectionHeading>
        {!firstWeek && (
          <SegmentedControl
            aria-label="Volume view"
            value={view}
            onValueChange={setView}
            options={VIEWS}
          />
        )}
        {firstWeek ? (
          <p className="mt-1 mb-3 tabular-nums">
            <span className="text-xl font-semibold">{total.soFar}</span>{' '}
            <span className="text-sm text-muted-foreground">
              {total.soFar === 1 ? 'set' : 'sets'} so far this week
            </span>
          </p>
        ) : rolling ? (
          <>
            <RollingDaysControl days={days} onDaysChange={setDays} />
            <p className="mt-3 mb-1.5 tabular-nums">
              <span className="text-xl font-semibold">{latest}</span>{' '}
              <span className="text-sm text-muted-foreground">
                {latest === 1 ? 'set' : 'sets'} in the last {days} days
              </span>
            </p>
            <RollingSetsChart days={days} window={weeks} series={rolling.series} />
          </>
        ) : (
          <>
            <p className="mt-3 mb-1.5 tabular-nums">
              <span className="text-xl font-semibold">{formatSets(total.average)}</span>{' '}
              <span className="text-sm text-muted-foreground">
                {formatSets(total.average) === '1' ? 'set' : 'sets'} a week on average ·{' '}
                {total.soFar} so far this week
              </span>
            </p>
            <WeeklySetsChart
              label="Working sets a week"
              weeks={volume.weeks.map((week) => ({
                start: week.start,
                current: week.current,
                sets: week.total,
                workouts: week.workouts,
              }))}
              average={total.average}
            />
          </>
        )}

        <h3 className="pt-4 pb-1 text-base font-semibold">By muscle</h3>
        <ByMuscle rows={ranked(listed)} weeks={weeks} />
        {thisWeekOnly.length > 0 && (
          <p className="pt-2.5 text-[13px]">
            <span className="text-muted-foreground">This week only:</span>{' '}
            {nameList(thisWeekOnly.map((row) => `${row.muscle} ${row.value}`))}
          </p>
        )}
        {untrained.length > 0 && (
          <p
            className={`text-[13px] text-muted-foreground ${thisWeekOnly.length > 0 ? 'pt-1' : 'pt-2.5'}`}
          >
            No sets: {nameList(untrained.map((row) => row.muscle))}
          </p>
        )}
      </section>
    </>
  )
}

function SectionHeading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <h2 className="pt-7 pb-2 text-lg font-semibold">
      {title}
      <span className="ml-2 text-[13px] font-normal text-muted-foreground">{children}</span>
    </h2>
  )
}

/** Weekly volume per muscle, then every trained exercise (design-system 23). */
export function LevelsPage() {
  const data = useFinishedSessions()
  const { settings } = useSettings()
  const [searchParams] = useSearchParams()
  const weeks = parseWeeks(searchParams.get('weeks'))
  const column = useRef<HTMLDivElement>(null)

  const groups = useMemo(() => (data ? historyByExerciseFrom(data.sessions) : null), [data])
  const weekStartsOn = settings?.weekStartsOn
  const volume = useMemo(
    () =>
      data && weekStartsOn
        ? weeklyVolume(data.sessions, {
            window: weeks,
            weekStartsOn,
            now: data.now,
            musclesOf: primaryMusclesOf,
          })
        : null,
    [data, weekStartsOn, weeks],
  )
  useScrollRestore(column, volume !== null)

  return (
    <div ref={column} className="mx-auto max-w-2xl pt-6">
      <h1 className="text-2xl font-semibold">Levels</h1>
      {!data || !groups || !weekStartsOn || !volume ? null : groups.length === 0 ? (
        <>
          <MuscleMap levels={{}} showViewLabels figureClassName="h-[260px]" className="mt-6" />
          <div className="pt-5 text-center">
            <p className="text-lg font-semibold">No sets logged yet</p>
            <p className="mx-auto mt-1.5 max-w-[32ch] text-sm text-muted-foreground">
              Finish a workout and the muscles you trained fill in here.
            </p>
          </div>
        </>
      ) : (
        <>
          <Volume volume={volume} weeks={weeks} sessions={data.sessions} now={data.now} />
          <Consistency sessions={data.sessions} now={data.now} weekStartsOn={weekStartsOn} />
          <RecordsList groups={groups} />
        </>
      )}
    </div>
  )
}
