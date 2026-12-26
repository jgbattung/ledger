import { useRef, useState } from 'react'
import { format } from 'date-fns'
import { ConfirmSheet } from '@/components/ui/confirm-sheet'
import { FieldError } from '@/components/ui/field-error'
import { FIELD_CLASS } from '@/components/ui/text-field-sheet'
import { dataTransfer } from '@/db/repos'
import { relativeDay } from '@/lib/format'
import { cn } from '@/lib/utils'

const CONFIRM_WORD = 'ERASE'

/** "Erase all data" and its two-step sheet (design-system 20, DATA-6). */
export function EraseRow({ lastExportAt }: { lastExportAt: number | undefined }) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<1 | 2>(1)
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pendingRef = useRef(false)

  // Reset on open, not on close: step 1 must not flash while the sheet slides out.
  const openSheet = () => {
    setStep(1)
    setText('')
    setError(null)
    setOpen(true)
  }

  const erase = async () => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    try {
      await dataTransfer.eraseAll()
    } catch {
      pendingRef.current = false
      setPending(false)
      setOpen(false)
      setError("Couldn't erase your data. Nothing was deleted.")
      return
    }
    // Stays pending until the page goes away.
    window.location.reload()
  }

  const backupSentence =
    lastExportAt === undefined
      ? 'You have never made a backup.'
      : `Your last backup was ${relativeDay(lastExportAt).toLowerCase()} (${format(lastExportAt, 'MMM d')}).`

  return (
    <div className="mt-8 border-y border-border">
      <button
        type="button"
        onClick={openSheet}
        className="flex min-h-touch-primary w-full items-center py-3 text-left text-base text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        Erase all data
      </button>
      <FieldError message={error} alert className="mt-0 pb-3" />

      <ConfirmSheet
        open={open}
        onOpenChange={(next) => {
          if (!pendingRef.current) setOpen(next)
        }}
        tone="destructive"
        title={step === 1 ? 'Erase all data?' : 'Type ERASE to confirm'}
        description={
          step === 1
            ? `Deletes every workout, program, setting and photo on this phone. ${backupSentence} This can't be undone.`
            : 'Last step. The app restarts empty.'
        }
        confirmLabel={pending ? 'Erasing…' : step === 1 ? 'Continue' : 'Erase everything'}
        cancelLabel="Cancel"
        confirmDisabled={step === 2 && text !== CONFIRM_WORD}
        pending={pending}
        onConfirm={() => (step === 1 ? setStep(2) : void erase())}
      >
        {step === 2 && (
          <input
            type="text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-label={`Type ${CONFIRM_WORD}`}
            autoFocus
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className={cn(FIELD_CLASS, 'h-12')}
          />
        )}
      </ConfirmSheet>
    </div>
  )
}
