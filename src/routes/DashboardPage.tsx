import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { SlidersHorizontal } from 'lucide-react'
import { useBodyweight } from '@/body/useBodyweight'
import { programs, WorkoutInProgressError, type ProgramTree } from '@/db/repos'
import { BackupBanner } from '@/components/dashboard/BackupBanner'
import { CustomizeWidgets } from '@/components/dashboard/CustomizeWidgets'
import { DashboardWidgets } from '@/components/dashboard/DashboardWidgets'
import { useDashboardLayout } from '@/components/dashboard/widgets'
import { CompletionBanner } from '@/components/programs/CompletionBanner'
import { UpNextCard } from '@/components/programs/UpNextCard'
import { buttonVariants } from '@/components/ui/button'
import { customizePath, programCompletePath } from '@/lib/paths'
import { useScrollRestore } from '@/lib/useScrollRestore'
import { cycleProgress, passState } from '@/programs/model'
import { useSettings } from '@/settings/SettingsProvider'
import { cn } from '@/lib/utils'
import { useSessionStore } from '@/stores/sessionStore'
import { useInProgressWorkout } from '@/stores/useInProgressWorkout'
import { useFinishedSessions } from '@/workouts/useFinishedSessions'

function NoActiveProgram() {
  return (
    <div className="mt-6 rounded-lg border border-border bg-card p-3.5">
      <p className="text-xs font-medium text-muted-foreground">No active program</p>
      <p className="mt-1.5 mb-4 text-sm text-muted-foreground">
        Activate a program to see your next workout here.
      </p>
      <Link
        to="/workout"
        className={cn(buttonVariants({ variant: 'secondary' }), 'h-12 w-full text-base')}
      >
        Go to Workout
      </Link>
    </div>
  )
}

export function DashboardPage() {
  const [trees, setTrees] = useState<ProgramTree[] | null>(null)
  const [starting, setStarting] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  const customizing = useSearchParams()[0].get('customize') === '1'
  // Kept here so that the empty Dashboard can open Customize with the sheet.
  const [addOpen, setAddOpen] = useState(false)
  const { workout } = useInProgressWorkout()
  const data = useFinishedSessions()
  const { settings } = useSettings()
  const { layout } = useDashboardLayout()
  const weekStartsOn = settings?.weekStartsOn
  const bodyweight = useBodyweight()
  const column = useRef<HTMLDivElement>(null)
  // The widgets wait for the card above them; the card never waits for the history.
  // A placed Bodyweight widget is also waited for, so it cannot grow after the scroll restore.
  const rowsPending = bodyweight === null && layout?.some((widget) => widget.type === 'bodyweight')
  const widgets =
    trees !== null && data && weekStartsOn && !rowsPending
      ? { ...data, weekStartsOn, bodyweight: bodyweight ?? [] }
      : null
  useScrollRestore(column, customizing ? trees !== null && layout !== null : widgets !== null)

  // The page stays mounted, and the phone's back button removes the sheet
  // without closing it, so it would be open again on the next visit.
  useEffect(() => {
    if (!customizing) setAddOpen(false)
  }, [customizing])

  // The mark says the Dashboard is the entry before, so Done can go back to it.
  const openCustomize = () => navigate(customizePath, { state: { fromDashboard: true } })
  const closeCustomize = () => {
    if (location.state?.fromDashboard) navigate(-1)
    else navigate('/', { replace: true })
  }

  const startDay = async (programId: string, dayId: string) => {
    if (starting) return
    setStarting(true)
    try {
      await useSessionStore.getState().start(programId, dayId)
      navigate('/session')
    } catch (error) {
      if (error instanceof WorkoutInProgressError) navigate('/session')
      else setStarting(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    void programs.listTrees().then((loaded) => {
      if (!cancelled) setTrees(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const reload = useCallback(async () => {
    setTrees(await programs.listTrees())
  }, [])

  // A second tap before the reload lands would act on stale state.
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const save = async <T,>(write: () => Promise<T>): Promise<T | undefined> => {
    if (savingRef.current) return undefined
    savingRef.current = true
    setSaving(true)
    try {
      const result = await write()
      await reload()
      return result
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const active = trees?.find((tree) => tree.program.isActive && !tree.program.isArchived)
  const nextIndex = active
    ? passState(
        active.days.map(({ day }) => day),
        active.program.completedDayIds,
      ).nextIndex
    : -1

  const todayCard =
    trees === null ? (
      <div className="mt-6 h-40 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
    ) : !active || nextIndex === -1 ? (
      <NoActiveProgram />
    ) : (
      <>
        {!customizing && cycleProgress(active.program, active.days.length).isComplete ? (
          <CompletionBanner tree={active} onChanged={reload} />
        ) : null}
        <UpNextCard
          tree={active}
          short={customizing}
          saving={saving}
          starting={starting}
          ongoing={workout != null}
          ongoingDayId={workout?.programDayId ?? null}
          onStart={(dayId) => void startDay(active.program.id, dayId)}
          onCompleteRestDay={(dayId) =>
            void save(() => programs.completeDay(active.program.id, dayId)).then((result) => {
              if (result?.targetReached) {
                navigate(programCompletePath(active.program.id), { state: { returnTo: '/' } })
              }
            })
          }
        />
      </>
    )

  return (
    <div ref={column} className="mx-auto max-w-2xl pt-6">
      {/* 32px high; the 44px buttons overlap it, so today's card stays put. */}
      <div className="flex h-8 items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        {customizing ? (
          <button
            type="button"
            onClick={closeCustomize}
            className="min-h-touch-min min-w-touch-min rounded-md px-1 font-medium text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            Done
          </button>
        ) : (
          <button
            type="button"
            aria-label="Customize dashboard"
            onClick={openCustomize}
            className="-mr-3 flex size-touch-min shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <SlidersHorizontal className="size-5" aria-hidden="true" />
          </button>
        )}
      </div>
      {customizing ? (
        <>
          <div inert className="opacity-55">
            {todayCard}
          </div>
          <p className="mt-3 text-[13px] text-muted-foreground">
            Today&apos;s workout always stays on top.
          </p>
          <CustomizeWidgets addOpen={addOpen} onAddOpenChange={setAddOpen} />
        </>
      ) : (
        <>
          <BackupBanner />
          {todayCard}
          {widgets &&
            layout &&
            (layout.length === 0 ? (
              <>
                <p className="py-9 text-center text-sm text-muted-foreground">
                  No widgets on your dashboard.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setAddOpen(true)
                    openCustomize()
                  }}
                  className={cn(buttonVariants({ variant: 'secondary' }), 'h-12 w-full text-base')}
                >
                  Add widget
                </button>
              </>
            ) : (
              <DashboardWidgets layout={layout} {...widgets} />
            ))}
        </>
      )}
    </div>
  )
}
