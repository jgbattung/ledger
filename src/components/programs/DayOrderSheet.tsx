import { Equal } from 'lucide-react'
import { ReorderSheet } from '@/components/programs/ReorderSheet'
import { cn } from '@/lib/utils'
import { isRestDay } from '@/programs/model'
import type { DraftDay } from '@/programs/model'
import { useProgramDraftStore } from '@/stores/programDraftStore'

/** Day order (Screen K): the draft's days as equal-width pills, each its own drag handle. */
export function DayOrderSheet({
  open,
  onOpenChange,
  days,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  days: DraftDay[]
}) {
  const n = days.length
  return (
    <ReorderSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Day order"
      description={n === 7 ? '7-day week' : `${n}-day cycle`}
      items={days}
      itemLabel={(day) => day.name}
      positionLabel={(index) => `Day ${index + 1}`}
      onSave={(ids) => useProgramDraftStore.getState().reorderDays(ids)}
      renderItem={(day, { className, ...handle }) => (
        <button
          {...handle}
          className={cn(
            className,
            'flex min-h-touch-min w-full items-center gap-2 rounded-[10px] border bg-card px-3.5 text-left text-[15px] font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            isRestDay(day)
              ? 'border-[1.5px] border-dashed border-muted-foreground text-muted-foreground'
              : 'border-border text-foreground',
            'group-data-[dragging=true]:border-solid group-data-[dragging=true]:border-foreground',
          )}
        >
          <span className="line-clamp-2 min-w-0 flex-1">{day.name}</span>
          <Equal className="size-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      )}
    />
  )
}
