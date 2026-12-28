import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { GripVertical, Plus, X } from 'lucide-react'
import { useDashboardLayout, WIDGETS, type WidgetType } from '@/components/dashboard/widgets'
import { SortableList } from '@/components/SortableList'
import { ConfirmSheet } from '@/components/ui/confirm-sheet'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { widgetExercisePath } from '@/lib/paths'
import { cn } from '@/lib/utils'
import { exerciseName } from '@/programs/model'

const ROW_BUTTON =
  'flex size-touch-min shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'

/**
 * The rows of Customize (LG-072): reorder, remove and add widgets. Every change
 * is saved as it is made. Whether the Add widget sheet is open belongs to the
 * page, so that the empty Dashboard can open Customize with it.
 */
export function CustomizeWidgets({
  addOpen,
  onAddOpenChange,
}: {
  addOpen: boolean
  onAddOpenChange: (open: boolean) => void
}) {
  const { layout, save } = useDashboardLayout()
  const navigate = useNavigate()
  // The name outlives the widget, so the sheet keeps its title while it closes.
  const [removal, setRemoval] = useState({ open: false, name: '' })
  const addButton = useRef<HTMLButtonElement>(null)
  const focusAdd = useRef(false)

  // The button may only appear with the render that follows a removal.
  useEffect(() => {
    if (!focusAdd.current) return
    focusAdd.current = false
    addButton.current?.focus()
  })

  if (!layout) return null

  const items = layout.map((widget) => ({
    id: widget.type,
    widget,
    title:
      widget.type === 'exercise' ? exerciseName(widget.exerciseRef) : WIDGETS[widget.type].title,
  }))
  const missing = (Object.keys(WIDGETS) as WidgetType[]).filter(
    (type) => !layout.some((widget) => widget.type === type),
  )
  const without = (type: WidgetType) => layout.filter((widget) => widget.type !== type)

  const add = (type: WidgetType) => {
    // The exercise widget is saved once its exercise is picked.
    if (type === 'exercise') return navigate(widgetExercisePath)
    save([...layout, { type }])
    onAddOpenChange(false)
  }

  return (
    <>
      <SortableList
        items={items}
        onReorder={(ids) => save(ids.map((id) => items.find((item) => item.id === id)!.widget))}
        itemLabel={(item) => item.title}
        rowClassName="mt-2.5 gap-0 rounded-lg border px-1"
        renderItem={({ widget, title }, handle) => (
          <>
            <button {...handle} className={cn(handle.className, ROW_BUTTON, 'text-muted-foreground')}>
              <GripVertical className="size-5" aria-hidden="true" />
            </button>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{title}</span>
              {widget.type === 'exercise' ? (
                <Link
                  to={widgetExercisePath}
                  // 44px to tap, all of it inside the row.
                  className="relative inline-block rounded-sm text-[13px] text-muted-foreground underline underline-offset-[3px] outline-none after:absolute after:inset-x-0 after:-top-[19px] after:-bottom-1.5 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  Change exercise
                </Link>
              ) : null}
            </span>
          </>
        )}
        renderEnd={({ widget, title }) => (
          <button
            type="button"
            aria-label={`Remove ${title}`}
            className={ROW_BUTTON}
            onClick={() => {
              if (widget.type === 'exercise') return setRemoval({ open: true, name: title })
              focusAdd.current = true
              save(without(widget.type))
            }}
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        )}
      />

      {missing.length > 0 ? (
        <button
          ref={addButton}
          type="button"
          onClick={() => onAddOpenChange(true)}
          className="mt-2.5 flex h-12 w-full items-center justify-center gap-2 rounded-md border border-dashed border-border font-medium text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Plus className="size-4" aria-hidden="true" />
          Add widget
        </button>
      ) : null}

      <Sheet open={addOpen} onOpenChange={onAddOpenChange}>
        <SheetContent aria-describedby={undefined} className="mx-auto max-w-[560px]">
          <SheetHeader className="h-[52px] py-0 pr-1">
            <SheetTitle className="font-semibold">Add widget</SheetTitle>
          </SheetHeader>
          <ul className="mx-4 mb-4 min-h-0 divide-y divide-border overflow-y-auto border-y border-border">
            {missing.map((type) => (
              <li key={type}>
                <button
                  type="button"
                  onClick={() => add(type)}
                  className="flex min-h-touch-primary w-full items-center justify-between gap-2.5 py-2.5 text-left outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{WIDGETS[type].title}</span>
                    <span className="block text-[13px] text-muted-foreground">
                      {WIDGETS[type].description}
                    </span>
                  </span>
                  <Plus className="size-5 shrink-0" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </SheetContent>
      </Sheet>

      <ConfirmSheet
        open={removal.open}
        onOpenChange={(open) => setRemoval((current) => ({ ...current, open }))}
        title={`Remove ${removal.name}?`}
        description="You can add it back and choose the exercise again."
        confirmLabel="Remove"
        cancelLabel="Cancel"
        tone="quiet"
        className="mx-auto max-w-[560px]"
        onConfirm={() => {
          save(without('exercise'))
          setRemoval((current) => ({ ...current, open: false }))
        }}
      />
    </>
  )
}
