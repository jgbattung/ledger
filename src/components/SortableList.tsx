import type { ComponentPropsWithRef, ReactNode } from 'react'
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
import { ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Props and ref to spread on the element that starts a drag. */
export type DragHandleProps = ComponentPropsWithRef<'button'>

type SortableListProps<T extends { id: string }> = {
  /** In their current order. */
  items: T[]
  /** Called with the new order after a drop and after a move button. */
  onReorder: (orderedIds: string[]) => void
  /** Accessible name of an item, used by the arrows and the announcements. */
  itemLabel: (item: T) => string
  /** Row content. The row carries `group` and `data-dragging`, so content can
   * restyle itself while lifted (`group-data-[dragging=true]:`). */
  renderItem: (item: T, handle: DragHandleProps) => ReactNode
  /** Fixed label left of the row content, e.g. "Day 3". */
  positionLabel?: (index: number) => string
  /** Drawn after the move-down button. */
  renderEnd?: (item: T) => ReactNode
  className?: string
  /** Can replace the row's border, padding and background. */
  rowClassName?: string
}

const lockToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 })

const ROW_BUTTON =
  'flex size-touch-min shrink-0 items-center justify-center rounded-md text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:text-muted-foreground'

/**
 * A list of sortable rows (LG-023, LG-072): drag by the handle, or use the
 * inline Move up / Move down buttons. Controlled by the caller.
 */
export function SortableList<T extends { id: string }>({
  items,
  onReorder,
  itemLabel,
  renderItem,
  positionLabel,
  renderEnd,
  className,
  rowClassName,
}: SortableListProps<T>) {
  const order = items.map((item) => item.id)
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
    onReorder(arrayMove(order, order.indexOf(String(active.id)), order.indexOf(String(over.id))))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[lockToVerticalAxis]}
      accessibility={{ announcements }}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={order} strategy={verticalListSortingStrategy}>
        <ul className={className}>
          {items.map((item, index) => (
            <SortableRow
              key={item.id}
              id={item.id}
              label={itemLabel(item)}
              position={positionLabel?.(index)}
              isFirst={index === 0}
              isLast={index === total - 1}
              onMove={(delta) => onReorder(arrayMove(order, index, index + delta))}
              content={(handle) => renderItem(item, handle)}
              end={renderEnd?.(item)}
              className={rowClassName}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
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
  end,
  className,
}: {
  id: string
  label: string
  position?: string
  isFirst: boolean
  isLast: boolean
  onMove: (delta: -1 | 1) => void
  content: (handle: DragHandleProps) => ReactNode
  end?: ReactNode
  className?: string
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
        className,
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
      {end}
    </li>
  )
}
