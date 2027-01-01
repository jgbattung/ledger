import { useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import {
  entryDate,
  entryTime,
  inputTexts,
  INVALID_TIME,
  parseWeight,
  parseWhen,
} from '@/body/bodyweight'
import { useBodyweight } from '@/body/useBodyweight'
import { ConfirmSheet } from '@/components/ui/confirm-sheet'
import { FieldError } from '@/components/ui/field-error'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { FIELD_CLASS } from '@/components/ui/text-field-sheet'
import { now } from '@/db/ids'
import { bodyMetrics } from '@/db/repos'
import type { BodyMetric } from '@/db/types'
import { cn } from '@/lib/utils'
import { useUnit } from '@/settings/SettingsProvider'
import { formatWeight, unitLabel } from '@/workouts/units'

type BodyweightSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The stored time of the entry just saved. */
  onSaved?: (measuredAt: number) => void
  /** The entry to edit; without one the sheet logs a new entry. */
  entry?: BodyMetric
  /** Takes the focus after a delete, as the entry's row is gone. */
  focusAfterDelete?: RefObject<HTMLElement | null>
  /** The page shows the All range, so dates from another year name it. */
  allRange?: boolean
}

const INPUT = cn(FIELD_CLASS, 'aria-invalid:border-foreground')

/**
 * Log or edit a bodyweight (design-system 25). The typed values live here, so
 * they survive the delete confirm; give each opening its own `key`.
 */
export function BodyweightSheet({
  open,
  onOpenChange,
  onSaved,
  entry,
  focusAfterDelete,
  allRange = false,
}: BodyweightSheetProps) {
  const unit = useUnit()
  const rows = useBodyweight()
  const last = rows?.at(-1)
  const ids = useId()
  const weightRef = useRef<HTMLInputElement>(null)
  // The sheet is locked while a write runs: the ref changes at once, the state shows it.
  const saving = useRef(false)
  const [pending, setPending] = useState(false)

  const [initial] = useState(() => ({
    weight: entry ? formatWeight(entry.value, unit) : '',
    ...inputTexts(entry?.measuredAt ?? now()),
  }))
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<{ weight?: string; when?: string }>({})
  const [failed, setFailed] = useState(false)

  // One sheet closes before the next opens, so each returns focus to the entry's row.
  const [view, setView] = useState<'form' | 'confirm' | 'none'>('form')
  const next = useRef<'form' | 'confirm' | 'deleted' | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  const leaveFor = (target: 'form' | 'confirm' | 'deleted') => {
    next.current = target
    setView('none')
  }

  const remove = async () => {
    setDeleting(true)
    setDeleteFailed(false)
    try {
      await bodyMetrics.softDelete(entry!.id)
    } catch {
      setDeleteFailed(true)
      setDeleting(false)
      return
    }
    leaveFor('deleted')
  }

  const change = (field: keyof typeof values, value: string) => {
    if (saving.current) return
    setValues((prev) => ({ ...prev, [field]: value }))
    setErrors((prev) => ({ ...prev, [field === 'weight' ? 'weight' : 'when']: undefined }))
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving.current) return
    // An edit leaves an unchanged text alone: converted back, it would not be the stored value.
    const weightChanged = values.weight !== initial.weight
    const timeChanged = values.date !== initial.date || values.time !== initial.time
    const weight = !entry || weightChanged ? parseWeight(values.weight, unit) : { kg: entry.value }
    const when = parseWhen(values.date, values.time, now())
    setErrors({
      weight: 'error' in weight ? weight.error : undefined,
      when: 'error' in when ? when.error : undefined,
    })
    setFailed(false)
    if ('error' in weight || 'error' in when) return
    if (entry && !weightChanged && !timeChanged) return onOpenChange(false)
    const measuredAt = entry && !timeChanged ? entry.measuredAt : when.at
    saving.current = true
    setPending(true)
    try {
      if (entry) {
        await bodyMetrics.update(entry.id, {
          ...(weightChanged && { value: weight.kg }),
          ...(timeChanged && { measuredAt }),
        })
      } else {
        await bodyMetrics.create({ type: 'bodyweight', value: weight.kg, measuredAt })
      }
    } catch {
      saving.current = false
      setPending(false)
      setFailed(true)
      return
    }
    onSaved?.(measuredAt)
    onOpenChange(false)
  }

  // A missing time is the only invalid value that is not the date's.
  const badTime = errors.when !== undefined && (errors.when !== INVALID_TIME || values.time === '')
  const badDate = errors.when !== undefined && !badTime

  const form = (
    <Sheet
      open={open && view === 'form'}
      onOpenChange={(next) => {
        if (!saving.current) onOpenChange(next)
      }}
    >
      <SheetContent
        aria-describedby={undefined}
        className="mx-auto max-w-[560px]"
        onCloseAutoFocus={() => {
          if (next.current === 'confirm') setView('confirm')
        }}
        onOpenAutoFocus={(event) => {
          if (entry) return
          event.preventDefault()
          weightRef.current?.focus()
        }}
      >
        <SheetHeader>
          <SheetTitle>{entry ? 'Edit entry' : 'Log bodyweight'}</SheetTitle>
        </SheetHeader>
        <form noValidate onSubmit={save} className="flex min-h-0 flex-col overflow-y-auto px-4 pb-4">
          <label className="block">
            <span className="mb-1.5 block text-sm text-muted-foreground">Weight</span>
            <span className="relative block">
              <input
                ref={weightRef}
                type="text"
                inputMode="decimal"
                readOnly={pending}
                value={values.weight}
                onChange={(event) => change('weight', event.target.value)}
                aria-invalid={errors.weight ? true : undefined}
                aria-describedby={errors.weight ? `${ids}-weight` : undefined}
                className={cn(INPUT, 'h-16 pr-14 text-[28px] font-semibold tabular-nums')}
              />
              <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center font-medium text-muted-foreground">
                {unitLabel(unit)}
              </span>
            </span>
          </label>
          {errors.weight ? (
            <FieldError id={`${ids}-weight`} alert message={errors.weight} />
          ) : !entry && last ? (
            <p className="mt-1.5 text-sm text-muted-foreground tabular-nums">
              {`Last: ${formatWeight(last.value, unit)} ${unitLabel(unit)} on ${entryDate(last.measuredAt, now(), allRange)}`}
            </p>
          ) : null}

          <div className="mt-3.5 grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-x-3">
            {(['date', 'time'] as const).map((field) => {
              const invalid = field === 'date' ? badDate : badTime
              return (
                <label key={field} className="block min-w-0">
                  <span className="mb-1.5 block text-sm text-muted-foreground">
                    {field === 'date' ? 'Date' : 'Time'}
                  </span>
                  <input
                    type={field}
                    readOnly={pending}
                    value={values[field]}
                    onChange={(event) => change(field, event.target.value)}
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? `${ids}-when` : undefined}
                    className={cn(INPUT, 'h-12 min-w-0')}
                  />
                </label>
              )
            })}
          </div>
          <FieldError id={`${ids}-when`} alert message={errors.when} />

          <div className="flex flex-col gap-2 pt-4">
            {failed ? <FieldError alert className="mt-0" message="Couldn't save. Try again." /> : null}
            <button
              type="submit"
              aria-disabled={pending || undefined}
              className={cn(
                'flex h-12 w-full shrink-0 items-center justify-center rounded-md text-base font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-disabled:opacity-50',
                values.weight.trim()
                  ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                  : 'bg-muted text-muted-foreground',
              )}
            >
              Save
            </button>
            {entry ? (
              <button
                type="button"
                aria-disabled={pending || undefined}
                onClick={() => {
                  if (saving.current) return
                  setDeleteFailed(false)
                  leaveFor('confirm')
                }}
                className="flex h-12 w-full shrink-0 items-center justify-center rounded-md text-base font-medium text-destructive outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-disabled:opacity-50 dark:text-destructive-tint-foreground"
              >
                Delete entry
              </button>
            ) : null}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )

  if (!entry) return form
  return (
    <>
      {form}
      <ConfirmSheet
        open={open && view === 'confirm'}
        onOpenChange={(opening) => {
          if (!opening && !deleting) leaveFor('form')
        }}
        title="Delete this entry?"
        description={`${formatWeight(entry.value, unit)} ${unitLabel(unit)} on ${entryDate(entry.measuredAt, now(), allRange)}, ${entryTime(entry.measuredAt)}.`}
        confirmLabel="Delete entry"
        cancelLabel="Keep it"
        tone="destructive"
        className="mx-auto max-w-[560px]"
        pending={deleting}
        onConfirm={remove}
        onCloseAutoFocus={(event) => {
          if (next.current === 'form') setView('form')
          if (next.current !== 'deleted') return
          event.preventDefault()
          focusAfterDelete?.current?.focus()
          onOpenChange(false)
        }}
      >
        {deleteFailed ? (
          <FieldError alert className="mt-0" message="Couldn't delete. Try again." />
        ) : undefined}
      </ConfirmSheet>
    </>
  )
}
