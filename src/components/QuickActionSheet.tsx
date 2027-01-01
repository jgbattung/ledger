import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { BodyweightSheet } from '@/components/body/BodyweightSheet'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { SoonRow } from '@/components/SoonRow'
import { MenuButtonRow, MenuLinkRow } from '@/components/MenuLinkRow'
import { programs } from '@/db/repos'
import { bodyweightPath } from '@/lib/paths'
import { nextWorkoutDay, programTreeToDraft } from '@/programs/model'
import { useInProgressWorkout } from '@/stores/useInProgressWorkout'

/**
 * The FAB's quick-action launcher (`.gsd/user-flows.md` §1). Wraps the existing
 * bottom-sheet primitive - no new dependency, no second sheet pattern.
 *
 * "Start new program" is live since LG-020, "Start next workout" since LG-022,
 * "Create exercise" since LG-007 and "Log bodyweight" since LG-083; "Progress
 * photo" stays disabled until its destination exists. The rows ship in final
 * approved order, so a later story never re-sorts the menu.
 */
const QUICK_ACTIONS = [
  'Start next workout',
  'Start new program',
  'Create exercise',
  'Log bodyweight',
  'Progress photo',
] as const

/**
 * Where "Start next workout" goes: the active program's up-next Day page, or
 * the Workout tab when there is no active program (or nothing to start).
 */
function useStartNextTarget(open: boolean): string {
  const [target, setTarget] = useState('/workout')
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void programs.listTrees().then((trees) => {
      if (cancelled) return
      const active = trees.find((tree) => tree.program.isActive && !tree.program.isArchived)
      const day = active
        ? nextWorkoutDay(programTreeToDraft(active).days, active.program.completedDayIds)
        : null
      setTarget(active && day ? `/programs/${active.program.id}/days/${day.id}` : '/workout')
    })
    return () => {
      cancelled = true
    }
  }, [open])
  return target
}

export function QuickActionSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { workout } = useInProgressWorkout()
  const startNextTarget = useStartNextTarget(open)
  const close = () => onOpenChange(false)
  const navigate = useNavigate()
  const { pathname } = useLocation()

  // The log sheet opens once the menu has closed, so focus returns to the + button in the end.
  // Not mounted before the first tap: it needs the settings.
  const logRequested = useRef(false)
  const [log, setLog] = useState({ key: 0, open: false })

  const menu = (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        aria-describedby={undefined}
        className="mx-auto max-w-[560px]"
        onCloseAutoFocus={() => {
          if (!logRequested.current) return
          logRequested.current = false
          setLog(({ key }) => ({ key: key + 1, open: true }))
        }}
      >
        <SheetHeader>
          <SheetTitle>Quick actions</SheetTitle>
        </SheetHeader>
        <ul className="mx-4 mb-3 divide-y divide-border overflow-y-auto border-y border-border">
          {QUICK_ACTIONS.map((label) => (
            <li key={label}>
              {label === 'Start next workout' ? (
                workout ? (
                  <MenuLinkRow to="/session" label="Resume workout" onClick={close} />
                ) : (
                  <MenuLinkRow to={startNextTarget} label={label} onClick={close} />
                )
              ) : label === 'Start new program' ? (
                <MenuLinkRow to="/programs/new" label={label} onClick={close} />
              ) : label === 'Create exercise' ? (
                <MenuLinkRow to="/exercises/new" label={label} onClick={close} />
              ) : label === 'Log bodyweight' ? (
                <MenuButtonRow
                  label={label}
                  onClick={() => {
                    logRequested.current = true
                    close()
                  }}
                />
              ) : (
                <SoonRow label={label} />
              )}
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  )

  return (
    <>
      {menu}
      {log.key > 0 ? (
        <BodyweightSheet
          key={log.key}
          open={log.open}
          onOpenChange={(opening) => setLog((prev) => ({ ...prev, open: opening }))}
          onSaved={(savedAt) =>
            navigate(bodyweightPath, { state: { savedAt }, replace: pathname === bodyweightPath })
          }
        />
      ) : null}
    </>
  )
}
