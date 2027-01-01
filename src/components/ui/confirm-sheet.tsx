import { useRef, type ReactNode } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

/**
 * Confirmation bottom sheet. Two stacked 48px buttons: the confirm action on
 * top, cancel below.
 *
 * Destructive fill (recorded in design-system.md): light = solid red + white
 * text (4.65:1); dark = red-tinted fill + `destructive-tint-foreground` text
 * (6.10:1) - red text on black reads as harsh, so the fill carries the tone.
 */
type ConfirmSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  cancelLabel: string
  /** `quiet`: a secondary confirm over a plain cancel, for what is easily redone. */
  tone: 'destructive' | 'neutral' | 'quiet'
  onConfirm: () => void
  /** Extra content between the description and the buttons; scrolls if tall. */
  children?: ReactNode
  /** Pinned above the buttons, outside the scrolling part. */
  message?: ReactNode
  /** Disables both buttons. The caller also ignores `onOpenChange` meanwhile. */
  pending?: boolean
  /** Disables only the confirm button, which takes a muted fill. */
  confirmDisabled?: boolean
  /** Classes for the sheet itself, such as a width cap. */
  className?: string
  /** Classes for the confirm button, such as `tap-guard`. */
  confirmClassName?: string
  /** For a flow that moves focus itself; `preventDefault` stops the sheet doing it. */
  onCloseAutoFocus?: (event: Event) => void
}

const BUTTON =
  'flex h-12 w-full items-center justify-center rounded-md text-base font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50'

export function ConfirmSheet({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone,
  onConfirm,
  children,
  message,
  pending,
  confirmDisabled,
  className,
  confirmClassName,
  onCloseAutoFocus,
}: ConfirmSheetProps) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className={className}
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => {
          // Never land focus on a destructive confirm.
          if (tone === 'destructive') {
            event.preventDefault()
            cancelRef.current?.focus()
          }
        }}
      >
        <div className="flex flex-col gap-1 px-4 pb-2 pt-4">
          <SheetTitle className="text-base font-semibold">{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </div>
        {children && <div className="min-h-0 overflow-y-auto px-4 py-2">{children}</div>}
        <div className="flex shrink-0 flex-col gap-2 px-4 pb-4 pt-2">
          {message}
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending || confirmDisabled}
            data-tone={tone}
            className={cn(
              BUTTON,
              confirmDisabled
                ? 'bg-muted text-muted-foreground disabled:opacity-100'
                : tone === 'destructive'
                  ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90 dark:border dark:border-destructive/40 dark:bg-destructive/15 dark:text-destructive-tint-foreground dark:hover:bg-destructive/25'
                  : tone === 'quiet'
                    ? 'bg-secondary text-secondary-foreground hover:bg-accent'
                    : 'bg-primary text-primary-foreground hover:bg-primary/90',
              confirmClassName,
            )}
          >
            {confirmLabel}
          </button>
          <button
            type="button"
            ref={cancelRef}
            onClick={() => onOpenChange(false)}
            disabled={pending}
            className={cn(
              BUTTON,
              tone === 'quiet'
                ? 'text-muted-foreground hover:bg-accent'
                : 'bg-secondary text-secondary-foreground hover:bg-accent',
            )}
          >
            {cancelLabel}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
