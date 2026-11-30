import { useState, type ComponentPropsWithRef, type ReactNode } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type Modifier,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

/** Props and ref to spread on the element that starts a drag. */
export type DragHandleProps = ComponentPropsWithRef<'button'>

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

const lockToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 })

const ROW_BUTTON =
  'flex size-touch-min shrink-0 items-center justify-center rounded-md text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:text-muted-foreground'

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
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const labelOf = (id: string | number) => {
    const item = byId.get(String(id))
    return item ? itemLabel(item) : String(id)
  }
  const total = order.length
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${labelOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${labelOf(active.id)} is over position ${order.indexOf(String(over.id)) + 1} of ${total}.`
        : undefined,
    onDragEnd: ({ active, over }) =>
      `${labelOf(active.id)} moved to position ${
        (over ? order.indexOf(String(over.id)) : order.indexOf(String(active.id))) + 1
      } of ${total}.`,
    onDragCancel: ({ active }) => `Move cancelled. ${labelOf(active.id)} stays in position.`,
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    setOrder((current) =>
      arrayMove(current, current.indexOf(String(active.id)), current.indexOf(String(over.id))),
    )
  }

  const move = (index: number, delta: -1 | 1) =>
    setOrder((current) => arrayMove(current, index, index + delta))

  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[lockToVerticalAxis]}
        accessibility={{ announcements }}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {order.map((id, index) => {
              const item = byId.get(id)
              if (!item) return null
              return (
                <SortableRow
                  key={id}
                  id={id}
                  label={itemLabel(item)}
                  position={positionLabel?.(index)}
                  isFirst={index === 0}
                  isLast={index === total - 1}
                  onMove={(delta) => move(index, delta)}
                  content={(handle) => renderItem(item, handle)}
                />
              )
            })}
          </ul>
        </SortableContext>
      </DndContext>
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

function SortableRow({
  id,
  label,
  position,
  isFirst,
  isLast,
  onMove,
  content,
}: {
  id: string
  label: string
  position?: string
  isFirst: boolean
  isLast: boolean
  onMove: (delta: -1 | 1) => void
  content: (handle: DragHandleProps) => ReactNode
}) {
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({
      id,
      transition: reduceMotion ? null : { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    })

  const handle: DragHandleProps = {
    ref: setActivatorNodeRef,
    type: 'button',
    ...attributes,
    ...listeners,
    'aria-label': `Drag ${label}`,
    // The handle alone owns touch gestures; the rest of the row still scrolls.
    className: 'touch-none',
  }

  return (
    <li
      ref={setNodeRef}
      data-dragging={isDragging}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'group relative flex min-h-[60px] items-center gap-1 border-b border-border bg-card pr-2 pl-4',
        isDragging && 'z-10 rounded-[10px] shadow-md',
      )}
    >
      {position ? (
        <span className="w-14 shrink-0 text-[15px] font-medium tabular-nums">{position}</span>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center">{content(handle)}</div>
      <button
        type="button"
        aria-label={`Move ${label} up`}
        disabled={isFirst}
        onClick={() => onMove(-1)}
        className={ROW_BUTTON}
      >
        <ChevronUp className="size-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`Move ${label} down`}
        disabled={isLast}
        onClick={() => onMove(1)}
        className={ROW_BUTTON}
      >
        <ChevronDown className="size-5" aria-hidden="true" />
      </button>
    </li>
  )
}
