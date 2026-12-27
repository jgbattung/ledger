import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { BackLink } from '@/components/BackLink'
import { HistoryRow } from '@/components/history/HistoryRow'
import { ProgramFilterSheet } from '@/components/history/ProgramFilterSheet'
import { ExerciseSearchField } from '@/components/library/ExerciseSearchField'
import { FilterChip } from '@/components/library/FilterChip'
import { programs, workouts } from '@/db/repos'
import type { Program } from '@/db/types'
import { useGoBack } from '@/lib/useGoBack'
import { useScrollRestore } from '@/lib/useScrollRestore'
import { useUnit } from '@/settings/SettingsProvider'
import {
  groupByMonth,
  historyEntries,
  historyPrograms,
  searchHistory,
  type HistoryEntry,
} from '@/workouts/history'

const ROW_STEP = 30

/** Rows shown per history entry, so Back finds its place again. In memory, like the offset. */
const rowCounts = new Map<string, number>()

type HistoryData = { entries: HistoryEntry[]; livePrograms: Program[] }

/** Every finished workout by month (`/history`, design-system 22). */
export function HistoryPage() {
  const goBack = useGoBack('/workout')
  const unit = useUnit()
  const { key } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const scroller = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)

  // Read on every visit and never cached, so edits, restores and erases show.
  const [data, setData] = useState<HistoryData | null>(null)
  useEffect(() => {
    let cancelled = false
    void Promise.all([workouts.finishedSessions(), programs.listLive()]).then(
      ([sessions, livePrograms]) => {
        if (!cancelled) setData({ entries: historyEntries(sessions), livePrograms })
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  // As in `useSearchParamsFilters`: the input owns the query, the URL mirrors it.
  const [query, setQueryState] = useState(() => searchParams.get('q') ?? '')
  // Built from the browser's URL: the router's params lag behind it while a render is pending.
  const setParam = (name: 'q' | 'program', value: string | null) => {
    const next = new URLSearchParams(window.location.search)
    if (value) next.set(name, value)
    else next.delete(name)
    setSearchParams(next, { replace: true })
  }
  const setQuery = (value: string) => {
    setQueryState(value)
    setParam('q', value)
  }

  const options = useMemo(
    () => (data ? historyPrograms(data.entries, data.livePrograms) : []),
    [data],
  )
  // A program with no finished workout in a hand-edited or stale URL is ignored.
  const program = options.find((option) => option.id === searchParams.get('program'))
  const [sheetOpen, setSheetOpen] = useState(false)

  const deferredQuery = useDeferredValue(query)
  const results = useMemo(
    () => (data ? searchHistory(data.entries, deferredQuery, program?.id ?? null) : []),
    [data, deferredQuery, program?.id],
  )
  const months = useMemo(() => groupByMonth(results), [results])

  const [limit, setLimit] = useState(() => rowCounts.get(key) ?? ROW_STEP)
  useEffect(() => {
    rowCounts.set(key, limit)
  }, [key, limit])
  useScrollRestore(column, data !== null)

  // A new observer after each step: one does not fire again while its target stays in view.
  const hasMore = results.length > limit
  useEffect(() => {
    const target = sentinel.current
    if (!target) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit(limit + ROW_STEP)
      },
      { root: scroller.current, rootMargin: '600px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [limit, hasMore])

  const empty = data !== null && data.entries.length === 0
  // Month counts cover every result; only the first `limit` rows are drawn.
  const shownMonths = groupByMonth(results.slice(0, limit))

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[52px] shrink-0 items-center px-4">
        <BackLink onBack={goBack} label="Back" />
      </header>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div
          ref={column}
          className="mx-auto max-w-2xl px-4 pb-[calc(env(safe-area-inset-bottom)+2rem)]"
        >
          <h1 className="text-2xl font-semibold">History</h1>
          {empty ? null : (
            <>
              <div className="mt-3">
                <ExerciseSearchField
                  value={query}
                  onChange={setQuery}
                  label="Search workouts"
                  placeholder="Search workouts or exercises"
                />
              </div>
              <div className="mt-2 flex">
                <FilterChip
                  label="Program"
                  value={program?.name ?? null}
                  onOpen={() => setSheetOpen(true)}
                  onClear={() => setParam('program', null)}
                />
              </div>
            </>
          )}

          {data === null ? (
            <div className="mt-5 border-t border-border" aria-hidden="true">
              {[0, 1, 2, 3].map((row) => (
                <div key={row} className="border-b border-border py-3">
                  <div className="h-16 rounded-md bg-muted motion-safe:animate-pulse" />
                </div>
              ))}
            </div>
          ) : empty ? (
            <div className="pt-16 text-center">
              <p className="text-lg font-semibold">No workouts yet</p>
              <p className="mx-auto mt-1.5 max-w-[32ch] text-sm text-muted-foreground">
                Finish a workout and it shows up here.
              </p>
            </div>
          ) : results.length === 0 ? (
            <div className="pt-16 text-center">
              <p className="text-lg font-semibold">No workouts match</p>
              <p className="mx-auto mt-1.5 max-w-[32ch] text-sm break-words text-muted-foreground">
                Nothing logged{program ? ` in ${program.name}` : ''} with &quot;{deferredQuery}&quot;
                in its name or exercises.
              </p>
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
              {shownMonths.map((month) => {
                const count = months.find((all) => all.key === month.key)!.results.length
                return (
                  <section key={month.key}>
                    <h2 className="flex items-center justify-between gap-3 pt-5 pb-1.5 text-base font-semibold">
                      {month.label}
                      <span className="text-[13px] font-normal text-muted-foreground tabular-nums">
                        {count} {count === 1 ? 'workout' : 'workouts'}
                      </span>
                    </h2>
                    <ul className="border-t border-border">
                      {month.results.map(({ entry, matchedExercises }) => (
                        <HistoryRow
                          key={entry.session.workout.id}
                          session={entry.session}
                          unit={unit}
                          matched={matchedExercises.join(', ')}
                        />
                      ))}
                    </ul>
                  </section>
                )
              })}
              {hasMore ? <div ref={sentinel} className="h-px" aria-hidden="true" /> : null}
            </>
          )}
        </div>
      </div>

      <ProgramFilterSheet
        open={sheetOpen}
        options={options}
        total={data?.entries.length ?? 0}
        selected={program?.id ?? null}
        onSelect={(id) => {
          setParam('program', id)
          setSheetOpen(false)
        }}
        onOpenChange={setSheetOpen}
      />
    </div>
  )
}
