import { Plus } from 'lucide-react'
import { SetRow } from '@/components/session/SetRow'
import { EDIT_ROW_GRID, ROW_GRID } from '@/components/session/styles'
import { useUnit } from '@/settings/SettingsProvider'
import { repPlaceholder } from '@/workouts/model'
import { warmupPercents, warmupRamp } from '@/workouts/warmups'
import { formatWeight, unitLabel } from '@/workouts/units'
import type { Set as SetRecord, TargetsSnapshot } from '@/db/types'
import type { PadEntry, PadField, Side } from '@/workouts/model'

/**
 * The set table for one exercise (design-system 10a). Unchecked warm-ups sit
 * above the working rows (10s); a checked warm-up leaves the table.
 */
export function SetTable({
  sets,
  warmups = [],
  onToggleWarmup,
  previous,
  snapshot,
  pad,
  onOpenPad,
  onToggle,
  onAddSet,
  openSwipeSetId,
  onSwipeOpenChange,
  onRemove,
}: {
  sets: SetRecord[]
  /** Every warm-up of the exercise, checked ones included (they set the W numbers). */
  warmups?: SetRecord[]
  onToggleWarmup?: (setId: string) => void
  previous: SetRecord[]
  snapshot: TargetsSnapshot | undefined
  pad: { setId: string; entry: PadEntry } | null
  onOpenPad: (setId: string, field: PadField, side?: Side) => void
  /** Omit for the no-check variant used when editing a past workout. */
  onToggle?: (setId: string) => void
  onAddSet: () => void
  openSwipeSetId: string | null
  onSwipeOpenChange: (setId: string | null) => void
  onRemove: (setId: string) => void
}) {
  const unit = useUnit()
  const placeholder = repPlaceholder(snapshot)
  const noCheck = onToggle === undefined
  const firstWeight = sets[0]?.weight ?? 0
  const ramp = warmupRamp(firstWeight, warmups.length, unit)
  const percents = warmupPercents(warmups.length)
  return (
    <div className="px-4 pt-1.5">
      <div role="table" aria-label="Sets">
        <div
          role="row"
          className={`${noCheck ? EDIT_ROW_GRID : ROW_GRID} min-h-[30px] text-xs font-medium text-muted-foreground`}
        >
          <span role="columnheader">Set</span>
          <span role="columnheader">Previous</span>
          <span role="columnheader" className="text-center">
            {unitLabel(unit)}
          </span>
          <span role="columnheader" className="text-center">
            Reps
          </span>
          {noCheck ? null : (
            <span role="columnheader" className="sr-only">
              Done
            </span>
          )}
        </div>
        {warmups.map((set, index) => {
          if (set.completedAt != null) return null
          const step = ramp[index]
          // The percentage only shows while the row is still the ramp step.
          const onRamp = step !== undefined && Math.abs(step.weight - set.weight) < 1e-6
          return (
            <SetRow
              key={set.id}
              set={set}
              number={index + 1}
              placeholder=""
              pad={pad?.setId === set.id ? pad.entry : null}
              onOpenPad={(field, side) => onOpenPad(set.id, field, side)}
              onToggle={onToggleWarmup ? () => onToggleWarmup(set.id) : undefined}
              swipeOpen={openSwipeSetId === set.id}
              onSwipeOpenChange={(open) => onSwipeOpenChange(open ? set.id : null)}
              onRemove={() => onRemove(set.id)}
              warmup={{
                ramp:
                  onRamp && firstWeight > 0
                    ? `${Math.round(percents[index] * 100)}% of ${formatWeight(firstWeight, unit)}`
                  : undefined,
              }}
            />
          )
        })}
        {sets.map((set, index) => (
          <SetRow
            key={set.id}
            set={set}
            number={index + 1}
            previous={previous[index]}
            placeholder={placeholder}
            pad={pad?.setId === set.id ? pad.entry : null}
            onOpenPad={(field, side) => onOpenPad(set.id, field, side)}
            onToggle={onToggle ? () => onToggle(set.id) : undefined}
            swipeOpen={openSwipeSetId === set.id}
            onSwipeOpenChange={(open) => onSwipeOpenChange(open ? set.id : null)}
            onRemove={() => onRemove(set.id)}
            divider={index > 0 && (set.unilateral != null || sets[index - 1].unilateral != null)}
          />
        ))}
      </div>
      <button
        type="button"
        onClick={onAddSet}
        className="mt-2 flex h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Plus className="size-4" aria-hidden="true" />
        Add set
      </button>
    </div>
  )
}
