import { NavLink } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

const ROW =
  'flex min-h-touch-primary items-center justify-between gap-4 py-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'

const chevron = <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />

/** An enabled menu row: label plus chevron, 56px target. Shared by the More menu and the FAB sheet. */
export function MenuLinkRow({
  to,
  label,
  onClick,
}: {
  to: string
  label: string
  onClick?: () => void
}) {
  return (
    <NavLink to={to} onClick={onClick} className={ROW}>
      <span className="text-base">{label}</span>
      {chevron}
    </NavLink>
  )
}

/** The same row for an action that opens something in place. */
export function MenuButtonRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(ROW, 'w-full text-left')}>
      <span className="text-base">{label}</span>
      {chevron}
    </button>
  )
}
