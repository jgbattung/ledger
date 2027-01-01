import { useId, useMemo, type ReactNode } from 'react'
import { format } from 'date-fns'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { entryDate, withinDays } from '@/body/bodyweight'
import { useRangeRefresh } from '@/body/useRangeRefresh'
import { BodyweightChart } from '@/components/body/BodyweightChart'
import { ThisWeekLine } from '@/components/levels/Consistency'
import { WeeklySetsChart } from '@/components/levels/WeeklySetsChart'
import { YearGrid } from '@/components/levels/YearGrid'
import { WIDGETS } from '@/components/dashboard/widgets'
import { E1rmChart, setText } from '@/components/library/ProgressCharts'
import { MuscleLegend, MuscleMap } from '@/components/summary/MuscleMap'
import { now as clock } from '@/db/ids'
import type { WorkoutSession } from '@/db/repos'
import type { BodyMetric, ExerciseRef, WeekStart, WidgetConfig } from '@/db/types'
import { exercisePath } from '@/exercises/detail'
import { refKey } from '@/exercises/listing'
import { bodyweightPath, historyPath, levelsPath, workoutPath } from '@/lib/paths'
import { cn } from '@/lib/utils'
import { exerciseName, findExerciseName } from '@/programs/model'
import { useUnit } from '@/settings/SettingsProvider'
import {
  countOf,
  formatSets,
  historyByExerciseFrom,
  recentRecords,
  roundSets,
  sentenceCase,
  weeklyLevel,
  weeklyVolume,
  workoutDays,
  workoutsPerWeek,
} from '@/workouts/analytics'
import { formatE1rm } from '@/workouts/e1rm'
import { e1rmSeries, progressSessions } from '@/workouts/progress'
import { formatRecordDate } from '@/workouts/records'
import { primaryMusclesOf, summarizeWorkout } from '@/workouts/summary'
import { formatWeight, unitLabel } from '@/workouts/units'

type WidgetProps = {
  /** Finished workouts, oldest first. */
  sessions: WorkoutSession[]
  now: number
  weekStartsOn: WeekStart
}

/** 44px to tap, 32px plus 4px below in the layout. */
const TITLE = '-mx-1.5 -mt-1.5 -mb-0.5 flex min-h-touch-min items-center justify-between gap-3 rounded-md px-1.5'

/** Hover and focus of a list row that opens a page. */
const ROW_LINK =
  'outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50'

/** A card whose title opens the full section it summarizes, when there is one. */
function Widget({ title, to, children }: { title: string; to?: string; children: ReactNode }) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className="mt-3 rounded-lg border border-border bg-card px-3.5 pt-3 pb-3.5"
    >
      <h2 id={titleId} className="text-base font-semibold">
        {to ? (
          <Link
            to={to}
            className={cn(
              TITLE,
              'outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-ring/50',
            )}
          >
            <span className="min-w-0 truncate">{title}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Link>
        ) : (
          <span className={TITLE}>{title}</span>
        )}
      </h2>
      {children}
    </section>
  )
}

function ConsistencyWidget({ sessions, now, weekStartsOn }: WidgetProps) {
  const week = useMemo(
    () => workoutsPerWeek(sessions, { weekStartsOn, now }),
    [sessions, weekStartsOn, now],
  )
  const days = useMemo(() => [...workoutDays(sessions).keys()], [sessions])
  const year = new Date(now).getFullYear()

  return (
    <Widget title="Consistency" to={levelsPath(4, 'consistency')}>
      <div className="mb-3.5 flex justify-between gap-3 text-sm text-muted-foreground tabular-nums">
        <p>{sessions.length === 0 ? 'No workouts yet' : <ThisWeekLine {...week} />}</p>
        <span className="font-semibold text-foreground">{year}</span>
      </div>
      <YearGrid year={year} weekStartsOn={weekStartsOn} days={days} />
    </Widget>
  )
}

function VolumeWidget({ sessions, now, weekStartsOn }: WidgetProps) {
  const { weeks, fullWeeks, total } = useMemo(
    () => weeklyVolume(sessions, { window: 8, weekStartsOn, now, musclesOf: primaryMusclesOf }),
    [sessions, weekStartsOn, now],
  )

  return (
    <Widget title="Weekly volume" to={levelsPath(8, 'volume')}>
      {sessions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Your weekly sets show up after your first workout.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground tabular-nums">
            <span className="font-semibold text-foreground">{total.soFar}</span>{' '}
            {total.soFar === 1 ? 'set' : 'sets'} so far this week
            {fullWeeks === 0 && '. Weekly bars start after your first full week.'}
          </p>
          {fullWeeks > 0 && (
            <WeeklySetsChart
              label="Working sets a week"
              weeks={weeks.map(({ start, current, total }) => ({ start, current, sets: total }))}
              className="h-[130px]"
            />
          )}
        </>
      )}
    </Widget>
  )
}

function RecordsWidget({ sessions }: WidgetProps) {
  const unit = useUnit()
  const rows = useMemo(() => recentRecords(sessions, 3), [sessions])

  return (
    <Widget title="Recent records" to={levelsPath(4, 'exercises')}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Beat a previous best and it shows up here.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map(({ exerciseRef, record, workout }) => (
            <li key={`${record.kind}:${record.current.set.id}`}>
              <Link
                to={workoutPath(workout.id)}
                className={cn('flex items-center justify-between gap-3 py-[9px] tabular-nums', ROW_LINK)}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[15px] font-medium">
                    {exerciseName(exerciseRef)}
                  </span>
                  <span className="block text-[13px] text-muted-foreground">
                    {record.kind === 'heaviest'
                      ? 'Heaviest'
                      : `Best for ${record.reps} ${record.reps === 1 ? 'rep' : 'reps'}`}{' '}
                    · {formatRecordDate(workout.startedAt)}
                  </span>
                </span>
                <span className="text-[15px] font-semibold whitespace-nowrap">
                  {setText(record.current.set, unit)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Widget>
  )
}

function MusclesWidget({ sessions, now, weekStartsOn }: WidgetProps) {
  const { levels, label, firstWeek } = useMemo(() => {
    const { fullWeeks, muscles } = weeklyVolume(sessions, {
      window: 4,
      weekStartsOn,
      now,
      musclesOf: primaryMusclesOf,
    })
    const firstWeek = fullWeeks === 0
    const values = muscles.map((m) => ({ muscle: m.muscle, sets: firstWeek ? m.soFar : m.average }))
    const measure = firstWeek
      ? 'Sets so far this week'
      : `Average sets a week, last ${fullWeeks === 1 ? 'full week' : `${fullWeeks} full weeks`}`
    const trained = values
      .filter(({ sets }) => roundSets(sets) > 0)
      .map(({ muscle, sets }) => `${sentenceCase(muscle)} ${formatSets(sets)}`)
    return {
      levels: Object.fromEntries(values.map(({ muscle, sets }) => [muscle, weeklyLevel(sets)])),
      label: trained.length ? `${measure}: ${trained.join(', ')}` : measure,
      firstWeek,
    }
  }, [sessions, weekStartsOn, now])

  return (
    <Widget title={WIDGETS.muscles.title} to={levelsPath(4)}>
      <div role="img" aria-label={label}>
        <MuscleMap levels={levels} figureClassName="h-[170px]" />
      </div>
      {sessions.length === 0 ? (
        <p className="mt-2.5 text-sm text-muted-foreground">
          Finish a workout and the muscles you trained fill in here.
        </p>
      ) : (
        <MuscleLegend
          className="mt-2.5"
          labels={['Under 5', '5-9', firstWeek ? '10+ sets this week' : '10+ sets a week']}
        />
      )}
    </Widget>
  )
}

function RecentWidget({ sessions, now }: WidgetProps) {
  const rows = useMemo(
    () =>
      sessions
        .slice(-3)
        .reverse()
        .map((session) => ({
          workout: session.workout,
          sets: summarizeWorkout(session, primaryMusclesOf, now).workingSets,
        })),
    [sessions, now],
  )

  return (
    <Widget title={WIDGETS.recent.title} to={historyPath}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Finish a workout and it shows up here.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map(({ workout, sets }) => (
            <li key={workout.id}>
              <Link
                to={workoutPath(workout.id)}
                className={cn('flex min-h-touch-min items-center justify-between gap-3 tabular-nums', ROW_LINK)}
              >
                <span className="min-w-0 truncate text-[15px] font-medium">{workout.name}</span>
                <span className="text-[13px] whitespace-nowrap text-muted-foreground">
                  {format(workout.startedAt, 'EEE')} {formatRecordDate(workout.startedAt)} ·{' '}
                  {countOf(sets, 'set')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Widget>
  )
}

const emptyLine = (text: string) => <p className="text-sm text-muted-foreground">{text}</p>

function ExerciseWidget({ sessions, exerciseRef }: WidgetProps & { exerciseRef: ExerciseRef }) {
  const unit = useUnit()
  const name = findExerciseName(exerciseRef)
  const { progress, rated } = useMemo(() => {
    const key = refKey(exerciseRef)
    const group = historyByExerciseFrom(sessions).find((g) => refKey(g.exerciseRef) === key)
    const progress = progressSessions(group?.history ?? [])
    return { progress, rated: e1rmSeries(progress) }
  }, [sessions, exerciseRef])
  const latest = rated.at(-1)

  return (
    <Widget
      title={name ?? 'Custom exercise'}
      to={name === undefined ? undefined : `${exercisePath(exerciseRef)}?tab=progress&mode=e1rm`}
    >
      {name === undefined ? (
        emptyLine('This exercise was not found. Choose another in Customize.')
      ) : progress.length === 0 ? (
        emptyLine('Log a working set of this exercise and its progress shows up here.')
      ) : !latest ? (
        emptyLine('No e1RM for this exercise. It needs a weighted set of 12 reps or fewer.')
      ) : (
        <>
          <p className="text-sm text-muted-foreground tabular-nums">
            Top set e1RM{' '}
            <span className="font-semibold text-foreground">{formatE1rm(latest.e1rm, unit)}</span>{' '}
            {unitLabel(unit)}
          </p>
          {rated.length === 1 ? (
            <p className="mt-1 text-sm text-muted-foreground">Charts start with your second session.</p>
          ) : (
            <E1rmChart sessions={progress} unit={unit} compact />
          )}
        </>
      )}
    </Widget>
  )
}

/** `rows` are the live bodyweight entries, oldest first. */
function BodyweightWidget({ rows }: { rows: BodyMetric[] }) {
  const unit = useUnit()
  // The clock, not the visit's `now`, so the cutoff is the bodyweight page's.
  const at = clock()
  const inRange = withinDays(rows, 90, at)
  useRangeRefresh(inRange, 90)
  const latest = rows.at(-1)

  return (
    <Widget title={WIDGETS.bodyweight.title} to={bodyweightPath}>
      {!latest ? (
        emptyLine('Log your bodyweight and your trend shows up here.')
      ) : (
        <>
          <p className="text-sm text-muted-foreground tabular-nums">
            <span className="font-semibold text-foreground">
              {formatWeight(latest.value, unit)} {unitLabel(unit)}
            </span>{' '}
            {entryDate(latest.measuredAt, at)}
          </p>
          {inRange.length > 1 ? (
            <BodyweightChart entries={inRange} unit={unit} compact />
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              {inRange.length ? 'Log another entry to see your trend.' : 'No entries in the last 3 months.'}
            </p>
          )}
        </>
      )}
    </Widget>
  )
}

/** The widgets below today's card, all from one read of the history (LG-071, LG-072). */
export function DashboardWidgets({
  layout,
  bodyweight,
  ...props
}: WidgetProps & { layout: WidgetConfig[]; bodyweight: BodyMetric[] }) {
  return layout.map((widget) => {
    switch (widget.type) {
      case 'consistency':
        return <ConsistencyWidget key={widget.type} {...props} />
      case 'volume':
        return <VolumeWidget key={widget.type} {...props} />
      case 'records':
        return <RecordsWidget key={widget.type} {...props} />
      case 'bodyweight':
        return <BodyweightWidget key={widget.type} rows={bodyweight} />
      case 'muscles':
        return <MusclesWidget key={widget.type} {...props} />
      case 'recent':
        return <RecentWidget key={widget.type} {...props} />
      case 'exercise':
        return <ExerciseWidget key={widget.type} {...props} exerciseRef={widget.exerciseRef} />
    }
  })
}
