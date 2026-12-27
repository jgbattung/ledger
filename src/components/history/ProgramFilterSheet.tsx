import { Check } from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { HistoryProgram } from '@/workouts/history'

type ProgramFilterSheetProps = {
  open: boolean
  options: HistoryProgram[]
  /** Every finished workout, those without a program included. */
  total: number
  selected: string | null
  onSelect: (programId: string | null) => void
  onOpenChange: (open: boolean) => void
}

/** The History program filter: "All programs", then every trained program. */
export function ProgramFilterSheet({
  open,
  options,
  total,
  selected,
  onSelect,
  onOpenChange,
}: ProgramFilterSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="mx-auto max-w-[560px]">
        <SheetHeader>
          <SheetTitle>Program</SheetTitle>
        </SheetHeader>
        <ul className="min-h-0 flex-1 overflow-y-auto border-t border-border pb-2">
          <OptionRow
            name="All programs"
            count={total}
            selected={selected === null}
            onClick={() => onSelect(null)}
          />
          {options.map(({ id, name, tag, count }) => (
            <OptionRow
              key={id}
              name={name}
              tag={tag}
              count={count}
              selected={selected === id}
              onClick={() => onSelect(id)}
            />
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  )
}

function OptionRow({
  name,
  tag,
  count,
  selected,
  onClick,
}: {
  name: string
  tag?: HistoryProgram['tag']
  count: number
  selected: boolean
  onClick: () => void
}) {
  return (
    <li className="border-b border-border">
      <button
        type="button"
        aria-pressed={selected}
        onClick={onClick}
        className="grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto_20px] items-center gap-2.5 px-4 text-left outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate font-medium">{name}</span>{' '}
          {tag ? <span className="shrink-0 text-[13px] text-muted-foreground">{tag}</span> : null}
        </span>
        <span className="text-[13px] text-muted-foreground tabular-nums">{count}</span>
        {selected ? <Check className="size-5 text-muted-foreground" aria-hidden="true" /> : null}
      </button>
    </li>
  )
}
