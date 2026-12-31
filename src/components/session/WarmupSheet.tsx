import { SaveRecoveryCard } from '@/components/session/SaveRecoveryCard'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Stepper } from '@/components/ui/stepper'
import { useUnit } from '@/settings/SettingsProvider'
import { WARMUP_MAX } from '@/workouts/warmups'
import { formatWeight, unitLabel } from '@/workouts/units'
import type { Set as SetRecord } from '@/db/types'

/** The Warm Up drawer (design-system 10s): the count stepper and the checked warm-ups. */
export function WarmupSheet({
  open,
  onOpenChange,
  warmups,
  firstWeight,
  onCountChange,
  onUncheck,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Every warm-up of the exercise in order, checked ones included. */
  warmups: SetRecord[]
  /** Set 1's weight in kg: the ramp base. */
  firstWeight: number
  onCountChange: (count: number) => void
  onUncheck: (setId: string) => void
}) {
  const unit = useUnit()
  const done = warmups
    .map((row, index) => ({ row, number: index + 1 }))
    .filter(({ row }) => row.completedAt != null)
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <div className="min-w-0">
            <SheetTitle>Warm-up sets</SheetTitle>
            <SheetDescription>
              Ramp from set 1: {formatWeight(firstWeight, unit)} {unitLabel(unit)}
            </SheetDescription>
          </div>
        </SheetHeader>
        <div className="overflow-y-auto border-t border-border px-4 pb-4">
          <div className="flex min-h-[52px] items-center justify-between gap-4 border-b border-border">
            <span className="font-medium">Number of warm-ups</span>
            <Stepper
              value={warmups.length}
              onValueChange={onCountChange}
              min={0}
              max={WARMUP_MAX}
              step={1}
              decrementLabel="Fewer warm-ups"
              incrementLabel="More warm-ups"
            />
          </div>
          <h3 className="pt-4 pb-1 text-[13px] font-medium text-muted-foreground">Done</h3>
          {done.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">No warm-ups checked yet.</p>
          ) : (
            <ul>
              {done.map(({ row, number }) => (
                <li key={row.id} className="flex min-h-[52px] items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex size-8 items-center justify-center rounded-full border-[1.5px] border-muted-foreground text-[13px] font-semibold text-muted-foreground tabular-nums"
                  >
                    W{number}
                  </span>
                  <span className="flex-1 tabular-nums">
                    {formatWeight(row.weight, unit)} {unitLabel(unit)} × {row.reps}
                  </span>
                  <button
                    type="button"
                    aria-label={`Uncheck warm-up ${number}`}
                    onClick={() => onUncheck(row.id)}
                    className="h-touch-min rounded-lg border border-border px-3 text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    Uncheck
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <SaveRecoveryCard className="px-4 pt-2.5 pb-4" />
      </SheetContent>
    </Sheet>
  )
}
