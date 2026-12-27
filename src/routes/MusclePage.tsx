import { useMemo, useRef } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { BackLink } from '@/components/BackLink'
import { WeeklySetsChart } from '@/components/levels/WeeklySetsChart'
import { WeeksControl } from '@/components/levels/WeeksControl'
import { ALL_MUSCLES } from '@/components/library/muscleGroups'
import { MuscleLegend, MuscleMap } from '@/components/summary/MuscleMap'
import { exercisePath } from '@/exercises/detail'
import type { Muscle } from '@/exercises/types'
import { levelsPath } from '@/lib/paths'
import { useGoBack } from '@/lib/useGoBack'
import { useScrollRestore } from '@/lib/useScrollRestore'
import { exerciseName } from '@/programs/model'
import { useSettings } from '@/settings/SettingsProvider'
import {
  countOf,
  formatSets,
  muscleVolume,
  parseWeeks,
  roundSets,
  sentenceCase,
  weeklyLevel,
  weeklyVolume,
  type MuscleVolume,
  type WeeksWindow,
} from '@/workouts/analytics'
import { primaryMusclesOf } from '@/workouts/summary'
import { useFinishedSessions } from '@/workouts/useFinishedSessions'

/** One muscle's weekly volume (`/levels/muscles/:muscle`, design-system 23). */
export function MusclePage() {
  const { muscle: slug } = useParams()
  const muscle = ALL_MUSCLES.find((name) => name.replaceAll(' ', '-') === slug)
  return muscle ? <MuscleVolumePage muscle={muscle} /> : <Navigate to="/levels" replace />
}

function MuscleVolumePage({ muscle }: { muscle: Muscle }) {
  const data = useFinishedSessions()
  const { settings } = useSettings()
  const [searchParams] = useSearchParams()
  const weeks = parseWeeks(searchParams.get('weeks'))
  const goBack = useGoBack(levelsPath(weeks))
  const column = useRef<HTMLDivElement>(null)

  const weekStartsOn = settings?.weekStartsOn
  const volume = useMemo(() => {
    if (!data || !weekStartsOn) return null
    const all = weeklyVolume(data.sessions, {
      window: weeks,
      weekStartsOn,
      now: data.now,
      musclesOf: primaryMusclesOf,
    })
    return { fullWeeks: all.fullWeeks, ...muscleVolume(all, muscle, primaryMusclesOf) }
  }, [data, weekStartsOn, weeks, muscle])
  useScrollRestore(column, volume !== null)

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[52px] shrink-0 items-center px-4">
        <BackLink onBack={goBack} label="Back" />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          ref={column}
          className="mx-auto max-w-2xl px-4 pb-[calc(env(safe-area-inset-bottom)+2rem)]"
        >
          <h1 className="text-2xl font-semibold">{sentenceCase(muscle)}</h1>
          {volume && <MuscleDetail muscle={muscle} window={weeks} volume={volume} />}
        </div>
      </div>
    </div>
  )
}

/** Everything under the title, once the sessions are read. */
function MuscleDetail({
  muscle,
  window,
  volume,
}: {
  muscle: Muscle
  window: WeeksWindow
  volume: MuscleVolume & { fullWeeks: number }
}) {
  const { fullWeeks, average, soFar, weeks, exercises } = volume
  const firstWeek = fullWeeks === 0
  const trained = average > 0 || soFar > 0
  // The complete weeks have sets: exercises are ranked by their average.
  const averaged = average > 0
  const rows = exercises
    .map((row) => ({
      exerciseRef: row.exerciseRef,
      name: exerciseName(row.exerciseRef),
      value: averaged ? row.average : row.soFar,
    }))
    .filter((row) => row.value > 0)
    .sort((a, b) => roundSets(b.value) - roundSets(a.value) || a.name.localeCompare(b.name))

  const subtitle = !trained
    ? 'Working sets where this is a primary muscle'
    : firstWeek
      ? `${countOf(soFar, 'set')} so far this week. Averages start after your first full week.`
      : `${countOf(average, 'set')} a week on average · ${soFar} so far this week`
  const span = fullWeeks === 1 ? 'week' : `${fullWeeks} weeks`

  return (
    <>
      <p className="text-sm text-muted-foreground tabular-nums">{subtitle}</p>
      {!firstWeek && <WeeksControl weeks={window} />}

      <MuscleMap
        levels={{ [muscle]: weeklyLevel(firstWeek ? soFar : average) }}
        figureClassName="h-[180px]"
        className={firstWeek ? 'mt-3' : undefined}
      />
      <MuscleLegend
        className="mt-2.5"
        labels={['Under 5', '5-9', firstWeek ? '10+ sets this week' : '10+ sets a week']}
      />

      {trained ? (
        <>
          {!firstWeek && (
            <section>
              <h2 className="pt-7 pb-2 text-lg font-semibold">Sets per week</h2>
              <WeeklySetsChart
                label={`${sentenceCase(muscle)} sets a week`}
                weeks={weeks}
                average={average}
              />
            </section>
          )}
          <section>
            <h2 className="pt-7 pb-2 text-lg font-semibold">
              Exercises
              <span className="ml-2 text-[13px] font-normal text-muted-foreground">
                {averaged ? 'average sets a week' : 'sets this week'}
              </span>
            </h2>
            <ul className="border-t border-border">
              {rows.map(({ exerciseRef, name, value }) => (
                <li
                  key={`${exerciseRef.source}:${exerciseRef.exerciseId}`}
                  className="border-b border-border"
                >
                  <Link
                    to={`${exercisePath(exerciseRef)}?tab=progress`}
                    className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto_16px] items-center gap-2.5 py-2.5 tabular-nums outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
                  >
                    <span className="truncate text-base font-medium">{name}</span>
                    <span className="text-sm font-semibold">{formatSets(value)}</span>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <div className="pt-9 text-center">
          <p className="text-lg font-semibold">
            {firstWeek ? 'No sets so far this week' : `No sets in the last ${span}`}
          </p>
          <p className="mx-auto mt-1.5 max-w-[32ch] text-sm text-muted-foreground">
            Exercises with {muscle} as a primary muscle count here.
          </p>
        </div>
      )}
    </>
  )
}
