import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight, Plus } from 'lucide-react'
import { entryDate, entryTime, RANGES, withinDays, type Range } from '@/body/bodyweight'
import { useBodyweight } from '@/body/useBodyweight'
import { BackLink } from '@/components/BackLink'
import { BodyweightChart } from '@/components/body/BodyweightChart'
import { BodyweightSheet } from '@/components/body/BodyweightSheet'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { now } from '@/db/ids'
import type { BodyMetric } from '@/db/types'
import { cn } from '@/lib/utils'
import { useSettings } from '@/settings/SettingsProvider'
import { formatWeight, unitLabel } from '@/workouts/units'

/** Bodyweight and its history (`/more/bodyweight`, design-system 25). */
export function BodyweightPage() {
  const rows = useBodyweight()
  const { settings } = useSettings()
  // A new key per opening gives the sheet fresh values; it stays mounted to animate out.
  const [sheet, setSheet] = useState<{ key: number; open: boolean; entry?: BodyMetric }>({
    key: 0,
    open: false,
  })
  const openSheet = (entry?: BodyMetric) => setSheet(({ key }) => ({ key: key + 1, open: true, entry }))
  const logButton = useRef<HTMLButtonElement>(null)

  // Nothing is drawn until the unit is known, so lb is never shown as kg first.
  const ready = rows !== null && settings !== null
  const at = now()
  const unit = settings?.unit ?? 'kg'
  const latest = rows?.at(-1)
  const empty = ready && rows.length === 0
  const weight = (kg: number) => `${formatWeight(kg, unit)} ${unitLabel(unit)}`

  // A single entry within 90 days needs no range control, and the page then uses 3 months.
  const [chosen, setChosen] = useState<Range>('3m')
  const hidden = rows?.length === 1 && withinDays(rows, 90, at).length === 1
  // Reset only on becoming hidden: just after a save the rows can still be the old ones.
  const [wasHidden, setWasHidden] = useState(false)
  if (hidden !== wasHidden) {
    setWasHidden(hidden)
    if (hidden) setChosen('3m')
  }
  const range = RANGES.find((r) => r.value === (hidden ? '3m' : chosen))!
  const inRange = withinDays(rows ?? [], range.days, at)
  const allRange = range.value === 'all'
  const dateText = (measuredAt: number) => entryDate(measuredAt, at, allRange)

  // Time passing writes nothing, so render again when the oldest entry leaves the range
  // (the cutoff is inclusive), and when the app is shown again, as timers stop in sleep.
  const [, refresh] = useState(0)
  const leavesAt =
    inRange.length && range.value !== 'all' ? inRange[0].measuredAt + range.days * 86_400_000 + 1 : null
  useEffect(() => {
    const render = () => refresh((count) => count + 1)
    const onVisible = () => {
      if (document.visibilityState === 'visible') render()
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = () => {
      if (leavesAt === null) return
      // A longer delay than this fires at once.
      timer = setTimeout(
        () => (now() >= leavesAt ? render() : wait()),
        Math.min(leavesAt - now(), 2_147_483_647),
      )
    }
    wait()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [leavesAt])

  /** A saved entry outside the range in use switches to All, so it is always visible. */
  const showSaved = (measuredAt: number) =>
    setChosen((current) => {
      const { days } = RANGES.find((r) => r.value === current)!
      return withinDays([{ measuredAt }], days, now()).length ? current : 'all'
    })

  // The main element scrolls for every tabbed route and keeps its offset, so start at the top.
  const page = useRef<HTMLDivElement>(null)
  const toTop = () => page.current?.scrollIntoView?.()
  useLayoutEffect(toTop, [])

  // An entry saved from the + button arrives in the navigation state. It is cleared at
  // once, so a reload or Back starts at 3 months again.
  const location = useLocation()
  const navigate = useNavigate()
  const savedAt = (location.state as { savedAt?: number } | null)?.savedAt
  useEffect(() => {
    if (savedAt === undefined) return
    showSaved(savedAt)
    toTop()
    navigate(location.pathname, { replace: true, state: null })
    // Only a new saved time counts; the functions are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedAt])

  return (
    <div ref={page}>
      <header className="sticky top-0 z-10 -mx-4 flex h-[52px] items-center bg-background px-1">
        <BackLink to="/more" label="Back to More" className="justify-center text-foreground [&>svg]:ml-0" />
      </header>
      <div className="mx-auto max-w-2xl pt-0.5">
        <h1 className="text-2xl font-semibold">Bodyweight</h1>
        {!ready ? (
          <div aria-hidden="true">
            <div className="mt-2.5 h-7 w-36 rounded-md bg-muted motion-safe:animate-pulse" />
            <div className="mt-3.5 h-[200px] rounded-md bg-muted motion-safe:animate-pulse" />
          </div>
        ) : (
          <>
            {empty ? (
              <div className="pt-16 text-center">
                <p className="text-lg font-semibold">No entries yet</p>
                <p className="mx-auto mt-1.5 max-w-[32ch] text-sm text-muted-foreground">
                  Log your bodyweight and your trend shows up here.
                </p>
              </div>
            ) : (
              <p className="mt-2.5 tabular-nums">
                <span className="text-xl font-semibold">{weight(latest!.value)}</span>{' '}
                <span className="text-sm text-muted-foreground">{dateText(latest!.measuredAt)}</span>
              </p>
            )}
            {empty || hidden ? null : (
              <SegmentedControl
                aria-label="Range"
                className="mt-3.5"
                value={range.value}
                onValueChange={setChosen}
                options={RANGES}
              />
            )}
            {empty ? null : inRange.length > 1 ? (
              <div className="mt-3">
                <BodyweightChart entries={inRange} unit={unit} allRange={allRange} />
              </div>
            ) : (
              <p className="mt-2.5 text-sm text-muted-foreground">
                {inRange.length ? 'Log another entry to see your trend.' : 'No entries in this range.'}
              </p>
            )}
            <button
              ref={logButton}
              type="button"
              onClick={() => openSheet()}
              className={cn(
                'flex h-12 w-full items-center justify-center gap-2 rounded-md bg-secondary text-base font-medium text-secondary-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                empty ? 'mx-auto mt-5 max-w-[320px]' : 'mt-4',
              )}
            >
              <Plus className="size-5" aria-hidden="true" />
              Log bodyweight
            </button>
            {empty ? null : (
              <>
                <h2 className="pt-7 pb-2 text-lg font-semibold">
                  Entries
                  {hidden ? null : (
                    <span className="ml-2 text-[13px] font-normal text-muted-foreground tabular-nums">
                      {`${inRange.length} ${range.count}`}
                    </span>
                  )}
                </h2>
                <ul className="border-t border-border">
                  {[...inRange].reverse().map((row) => (
                    <li key={row.id} className="border-b border-border">
                      <button
                        type="button"
                        onClick={() => openSheet(row)}
                        className="grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto_16px] items-center gap-2.5 py-2.5 text-left tabular-nums outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        <span>
                          <span className="font-medium">{dateText(row.measuredAt)}</span>{' '}
                          <span className="ml-1.5 text-[13px] text-muted-foreground">
                            {entryTime(row.measuredAt)}
                          </span>
                        </span>
                        <span className="font-semibold">{weight(row.value)}</span>
                        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      <BodyweightSheet
        key={sheet.key}
        open={sheet.open}
        onOpenChange={(open) => setSheet((prev) => ({ ...prev, open }))}
        onSaved={showSaved}
        entry={sheet.entry}
        focusAfterDelete={logButton}
        allRange={allRange}
      />
    </div>
  )
}
