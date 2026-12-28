import { useMemo, useState } from 'react'
import { BackLink } from '@/components/BackLink'
import { useDashboardLayout } from '@/components/dashboard/widgets'
import { ExerciseSearchField } from '@/components/library/ExerciseSearchField'
import type { ExerciseRef } from '@/db/types'
import { refKey } from '@/exercises/listing'
import { customizePath } from '@/lib/paths'
import { useGoBack } from '@/lib/useGoBack'
import { findExerciseName } from '@/programs/model'
import { historyByExerciseFrom } from '@/workouts/analytics'
import { matchesName } from '@/workouts/history'
import { formatRecordDate } from '@/workouts/records'
import { useFinishedSessions } from '@/workouts/useFinishedSessions'

/** Picks the exercise of the Dashboard's exercise widget, among those trained (LG-072). */
export function WidgetExercisePage() {
  const goBack = useGoBack(customizePath)
  const data = useFinishedSessions()
  const { layout, save } = useDashboardLayout()
  const [query, setQuery] = useState('')

  // Latest trained first. An exercise that cannot be found has no name to show.
  const trained = useMemo(
    () =>
      data &&
      historyByExerciseFrom(data.sessions).flatMap(({ exerciseRef, history }) => {
        const name = findExerciseName(exerciseRef)
        return name === undefined
          ? []
          : [{ exerciseRef, name, lastAt: history[0].workout.startedAt }]
      }),
    [data],
  )
  const shown = trained?.filter(({ name }) => matchesName(name, query)) ?? []

  const choose = (exerciseRef: ExerciseRef) => {
    if (!layout) return
    const widget = { type: 'exercise' as const, exerciseRef }
    save(
      layout.some(({ type }) => type === 'exercise')
        ? layout.map((current) => (current.type === 'exercise' ? widget : current))
        : [...layout, widget],
    )
    goBack()
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[52px] shrink-0 items-center gap-2 px-4">
        <BackLink onBack={goBack} label="Back" />
        <h1 className="flex-1 text-center text-base font-semibold">Choose exercise</h1>
        <span aria-hidden="true" className="size-touch-min" />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 pt-1 pb-[calc(env(safe-area-inset-bottom)+2rem)]">
          {trained === null ? null : trained.length === 0 ? (
            <div className="pt-16 text-center">
              <p className="text-lg font-semibold">No exercises trained yet</p>
              <p className="mx-auto mt-1.5 max-w-[32ch] text-sm text-muted-foreground">
                Finish a workout and its exercises show up here.
              </p>
            </div>
          ) : (
            <>
              <ExerciseSearchField
                value={query}
                onChange={setQuery}
                label="Search your exercises"
                placeholder="Search your exercises"
              />
              {shown.length === 0 ? (
                <div className="pt-16 text-center">
                  <p className="text-lg font-semibold">No exercises match</p>
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="mt-5 h-12 rounded-md bg-secondary px-5 font-medium text-secondary-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    Clear search
                  </button>
                </div>
              ) : (
                <>
                  <p className="pt-3.5 pb-1.5 text-[13px] text-muted-foreground">
                    Exercises you have trained, latest first
                  </p>
                  <ul className="divide-y divide-border border-y border-border">
                    {shown.map(({ exerciseRef, name, lastAt }) => (
                      <li key={refKey(exerciseRef)}>
                        <button
                          type="button"
                          onClick={() => choose(exerciseRef)}
                          className="flex min-h-touch-primary w-full items-center justify-between gap-2.5 py-2.5 text-left outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
                        >
                          <span className="min-w-0 truncate font-medium">{name}</span>
                          <span className="text-[13px] whitespace-nowrap text-muted-foreground tabular-nums">
                            {formatRecordDate(lastAt)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
