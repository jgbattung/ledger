import { useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { SortableList, type DragHandleProps } from '@/components/SortableList'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'

export type { DragHandleProps }

type ReorderSheetProps<T extends { id: string }> = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  items: T[]
  /** Accessible name of an item, used by the arrows and the announcements. */
  itemLabel: (item: T) => string
  /** Row content. The row carries `group` and `data-dragging`, so content can
   * restyle itself while lifted (`group-data-[dragging=true]:`). */
  renderItem: (item: T, handle: DragHandleProps) => ReactNode
  /** Fixed label left of the row content, e.g. "Day 3". */
  positionLabel?: (index: number) => string
  onSave: (orderedIds: string[]) => void
}

/**
 * Bottom sheet of sortable rows (LG-023): drag by the handle, or use the
 * inline Move up / Move down buttons. Edits a local copy of the order; only
 * Save hands it back, every other close path discards it.
 */
export function ReorderSheet<T extends { id: string }>({
  open,
  onOpenChange,
  title,
  description,
  items,
  itemLabel,
  renderItem,
  positionLabel,
  onSave,
}: ReorderSheetProps<T>) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="max-h-[85svh]">
        <div className="flex shrink-0 items-center border-b border-border px-2 py-1">
          <SheetClose
            aria-label="Close"
            className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <X className="size-5" />
          </SheetClose>
          <div className="min-w-0 flex-1 text-center">
            <SheetTitle className="text-base font-semibold">{title}</SheetTitle>
            <SheetDescription className="truncate text-[13px]">{description}</SheetDescription>
          </div>
          <div aria-hidden="true" className="size-11 shrink-0" />
        </div>
        {/* Mounted only while open, so the local order re-seeds from `items`
            every time the sheet opens. */}
        <ReorderBody
          items={items}
          itemLabel={itemLabel}
          renderItem={renderItem}
          positionLabel={positionLabel}
          onSave={(ids) => {
            onSave(ids)
            onOpenChange(false)
          }}
          onCancel={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  )
}

function ReorderBody<T extends { id: string }>({
  items,
  itemLabel,
  renderItem,
  positionLabel,
  onSave,
  onCancel,
}: Pick<ReorderSheetProps<T>, 'items' | 'itemLabel' | 'renderItem' | 'positionLabel'> & {
  onSave: (orderedIds: string[]) => void
  onCancel: () => void
}) {
  const [order, setOrder] = useState(() => items.map((item) => item.id))
  const byId = new Map(items.map((item) => [item.id, item]))

  return (
    <>
      <SortableList
        items={order.flatMap((id) => byId.get(id) ?? [])}
        onReorder={setOrder}
        itemLabel={itemLabel}
        renderItem={renderItem}
        positionLabel={positionLabel}
        className="min-h-0 flex-1 overflow-y-auto"
      />
      <div className="flex shrink-0 flex-col gap-1 px-4 pt-3 pb-3">
        <button
          type="button"
          onClick={() => onSave(order)}
          className="flex h-12 w-full items-center justify-center rounded-md bg-primary text-base font-medium text-primary-foreground outline-none transition-colors hover:bg-primary/90 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          Save
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="flex h-12 w-full items-center justify-center rounded-md text-base font-medium text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          Cancel
        </button>
      </div>
    </>
  )
}
