import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { differenceInCalendarDays } from 'date-fns'
import { X } from 'lucide-react'
import { FieldError } from '@/components/ui/field-error'
import { programs, workouts, type CycleRunStats, type ProgramTree } from '@/db/repos'
import { cycleProgress } from '@/programs/model'
import { useUnit } from '@/settings/SettingsProvider'
import { unitLabel } from '@/workouts/units'
import { formatVolume } from '@/workouts/summary'

const FOOTER_BUTTON =
  'inline-flex h-12 w-full items-center justify-center rounded-md text-base font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60'

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col-reverse border-l border-border py-3.5 pl-3 first:border-l-0 first:pl-0">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="text-xl leading-tight font-semibold whitespace-nowrap tabular-nums">
        {children}
      </dd>
    </div>
  )
}

/** A fully closed ring: the program is done, so there is no remainder to show. */
function CompleteRing({ value, caption }: { value: number; caption: string }) {
  return (
    <div className="relative mx-auto size-44" role="img" aria-label={`${value} ${caption}`}>
      <svg viewBox="0 0 176 176" className="size-full" aria-hidden="true">
        <circle cx="88" cy="88" r="82" fill="none" strokeWidth="8" className="stroke-success" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-6xl leading-none font-semibold tracking-tight tabular-nums">
          {value}
        </span>
        <span className="mt-1 text-sm text-muted-foreground">{caption}</span>
      </div>
    </div>
  )
}

type Loaded = { tree: ProgramTree; stats: CycleRunStats }

/**
 * Full-screen completion page (`/programs/:programId/complete`, design-system 17).
 * Opens only on the tick that crosses the target. Close, Keep going and Wrap up
 * all leave to `state.returnTo` with `state.returnState` (or the Dashboard). A missing, deleted or
 * not-yet-complete program redirects there instead.
 */
export function ProgramCompletePage() {
  const { programId } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const unit = useUnit()
  const routeState = location.state as { returnTo?: string; returnState?: unknown } | null
  const returnTo = routeState?.returnTo ?? '/'
  const returnState = routeState?.returnState
  const [loaded, setLoaded] = useState<Loaded | 'redirect' | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  useEffect(() => {
    if (!programId) return
    let cancelled = false
    void (async () => {
      const tree = await programs.loadTree(programId)
      const progress = tree && cycleProgress(tree.program, tree.days.length)
      if (!tree || !progress?.isComplete || progress.target == null) {
        if (!cancelled) setLoaded('redirect')
        return
      }
      const index = tree.program.currentCycleIndex
      const stats = await workouts.cycleRunStats(programId, index - progress.target, index)
      if (!cancelled) setLoaded({ tree, stats })
    })()
    return () => {
      cancelled = true
    }
  }, [programId])

  const leave = () => navigate(returnTo, { replace: true, state: returnState })

  if (!programId || loaded === 'redirect') return <Navigate to={returnTo} state={returnState} replace />
  if (!loaded) return null

  const { tree, stats } = loaded
  const progress = cycleProgress(tree.program, tree.days.length)
  const target = progress.target ?? 0
  const noun = target === 1 ? progress.noun : progress.nouns
  const days =
    stats.firstStartedAt != null && stats.lastFinishedAt != null
      ? differenceInCalendarDays(stats.lastFinishedAt, stats.firstStartedAt) + 1
      : 0

  const act = async (write: () => Promise<void>) => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      await write()
      leave()
    } catch {
      setError("Couldn't save that. Try again.")
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[52px] shrink-0 items-center justify-end px-4">
        <button
          type="button"
          aria-label="Close"
          onClick={leave}
          className="-mr-3 flex size-touch-min items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <X className="size-6" aria-hidden="true" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <p className="text-center text-sm text-muted-foreground">{tree.program.name}</p>
        <h1 className="mt-1 text-center text-3xl leading-tight font-semibold tracking-tight">
          {target} {noun}. Done.
        </h1>
        <p className="mt-1.5 text-center text-base text-muted-foreground">
          You showed up for every single one.
        </p>
        <div className="mt-6">
          <CompleteRing value={target} caption={noun} />
        </div>
        <dl className="mt-6 grid grid-cols-3 border-y border-border">
          <Stat label="Workouts">{stats.workouts}</Stat>
          <Stat label="Working sets">{stats.workingSets}</Stat>
          <Stat label="Days">{days}</Stat>
        </dl>
        <div className="border-b border-border py-3.5">
          <p className="text-xl leading-tight font-semibold tabular-nums">
            {formatVolume(stats.volumeKg, unit)}
            <span className="ml-1 text-sm font-medium text-muted-foreground">{unitLabel(unit)}</span>
          </p>
          <p className="text-[13px] text-muted-foreground">total volume across the program</p>
        </div>
      </div>
      <div className="shrink-0 border-t border-border bg-background px-4 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        <FieldError message={error} alert className="mt-0 mb-2" />
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => void act(() => programs.clearTarget(tree.program.id))}
            className={`${FOOTER_BUTTON} bg-foreground text-background hover:bg-foreground/90`}
          >
            Keep going · {progress.Noun} {progress.current}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void act(() => programs.deactivate(tree.program.id))}
            className={`${FOOTER_BUTTON} border border-border bg-background text-foreground hover:bg-muted`}
          >
            Wrap up program
          </button>
        </div>
      </div>
    </div>
  )
}
