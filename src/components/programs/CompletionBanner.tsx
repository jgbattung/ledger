import { useRef, useState } from 'react'
import { CirclePause, ChevronsRight, Trophy, X } from 'lucide-react'
import { FieldError } from '@/components/ui/field-error'
import { SheetRow } from '@/components/ui/sheet-row'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { programs, type ProgramTree } from '@/db/repos'
import { cycleProgress } from '@/programs/model'

/**
 * Home banner for an active program whose target is met (design-system 17c):
 * one row, a success trophy, the result and an Options text button. Options
 * opens a sheet with Keep going (clear the target, counting continues) and
 * Wrap up program (deactivate). No coloured edge: the trophy carries the tone.
 */
export function CompletionBanner({
  tree,
  onChanged,
}: {
  tree: ProgramTree
  /** Called after either action so the Dashboard reloads. */
  onChanged: () => void | Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)
  const { program } = tree
  const progress = cycleProgress(program, tree.days.length)
  const target = progress.target ?? 0
  const noun = target === 1 ? progress.noun : progress.nouns

  const act = async (write: () => Promise<void>) => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError(null)
    try {
      await write()
      setOpen(false)
      await onChanged()
    } catch {
      setError("Couldn't save that. Try again.")
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <>
      <section
        aria-label="Program complete"
        className="mt-6 flex min-h-12 items-center gap-3 rounded-lg border border-border bg-card pl-3.5"
      >
        <Trophy className="size-5 shrink-0 text-success" aria-hidden="true" />
        <p className="min-w-0 flex-1 py-2.5 text-sm">
          <span className="font-semibold">
            {target} {noun} done.
          </span>{' '}
          <span className="text-muted-foreground">{program.name} is complete.</span>
        </p>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-touch-min shrink-0 items-center rounded-md px-3.5 text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          Options
        </button>
      </section>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent>
          <div className="flex flex-col gap-1 px-4 pt-4 pb-2">
            <SheetTitle className="text-base font-semibold">
              {target} {noun} done
            </SheetTitle>
            <SheetDescription>
              Keep going to keep counting, or wrap up to deactivate {program.name}.
            </SheetDescription>
          </div>
          <FieldError message={error} alert className="mx-4 mt-0 mb-2" />
          <SheetRow
            icon={ChevronsRight}
            label={`Keep going · ${progress.Noun} ${progress.current}`}
            disabled={pending}
            onClick={() => void act(() => programs.clearTarget(program.id))}
          />
          <SheetRow
            icon={CirclePause}
            label="Wrap up program"
            disabled={pending}
            onClick={() => void act(() => programs.deactivate(program.id))}
          />
          <SheetRow icon={X} label="Cancel" onClick={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </>
  )
}
