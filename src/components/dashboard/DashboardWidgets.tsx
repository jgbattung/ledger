import { useId, useMemo, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { ThisWeekLine } from '@/components/levels/Consistency'
import { WeeklySetsChart } from '@/components/levels/WeeklySetsChart'
import { YearGrid } from '@/components/levels/YearGrid'
import { setText } from '@/components/library/ProgressCharts'
import type { WorkoutSession } from '@/db/repos'
import type { WeekStart, WidgetConfig } from '@/db/types'
import { levelsPath, workoutPath } from '@/lib/paths'
import { exerciseName } from '@/programs/model'
import { useUnit } from '@/settings/SettingsProvider'
import { recentRecords, weeklyVolume, workoutDays, workoutsPerWeek } from '@/workouts/analytics'
import { formatRecordDate } from '@/workouts/records'
import { primaryMusclesOf } from '@/workouts/summary'

type WidgetProps = {
  /** Finished workouts, oldest first. */
  sessions: WorkoutSession[]
  now: number
  weekStartsOn: WeekStart
}

/** A card whose title opens the full section it summarizes. */
function Widget({ title, to, children }: { title: string; to: string; children: ReactNode }) {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className="mt-3 rounded-lg border border-border bg-card px-3.5 pt-3 pb-3.5"
    >
      <h2 id={titleId} className="text-base font-semibold">
        {/* 44px to tap, 32px plus 4px below in the layout. */}
        <Link
          to={to}
          className="-mx-1.5 -mt-1.5 -mb-0.5 flex min-h-touch-min items-center justify-between gap-3 rounded-md px-1.5 outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {title}
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </Link>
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
                className="flex items-center justify-between gap-3 py-[9px] tabular-nums outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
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

/** The widgets below today's card, all from one read of the history (LG-071, LG-072). */
export function DashboardWidgets({ layout, ...props }: WidgetProps & { layout: WidgetConfig[] }) {
  return layout.map((widget) => {
    switch (widget.type) {
      case 'consistency':
        return <ConsistencyWidget key={widget.type} {...props} />
      case 'volume':
        return <VolumeWidget key={widget.type} {...props} />
      case 'records':
        return <RecordsWidget key={widget.type} {...props} />
      default:
        return null
    }
  })
}
