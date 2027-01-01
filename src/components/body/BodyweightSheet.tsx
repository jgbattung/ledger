import { useId, useRef, useState, type FormEvent } from 'react'
import { entryDate, inputTexts, INVALID_TIME, parseWeight, parseWhen } from '@/body/bodyweight'
import { useBodyweight } from '@/body/useBodyweight'
import { FieldError } from '@/components/ui/field-error'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { FIELD_CLASS } from '@/components/ui/text-field-sheet'
import { now } from '@/db/ids'
import { bodyMetrics } from '@/db/repos'
import { cn } from '@/lib/utils'
import { useUnit } from '@/settings/SettingsProvider'
import { formatWeight, unitLabel } from '@/workouts/units'

type BodyweightSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The stored time of the entry just saved. */
  onSaved?: (measuredAt: number) => void
}

const INPUT = cn(FIELD_CLASS, 'aria-invalid:border-foreground')

/**
 * Log a bodyweight (design-system 25). The typed values live here, so give each
 * opening its own `key`.
 */
export function BodyweightSheet({ open, onOpenChange, onSaved }: BodyweightSheetProps) {
  const unit = useUnit()
  const rows = useBodyweight()
  const last = rows?.at(-1)
  const ids = useId()
  const weightRef = useRef<HTMLInputElement>(null)
  const saving = useRef(false)

  const [values, setValues] = useState(() => ({ weight: '', ...inputTexts(now()) }))
  const [errors, setErrors] = useState<{ weight?: string; when?: string }>({})
  const [failed, setFailed] = useState(false)

  const change = (field: keyof typeof values, value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }))
    setErrors((prev) => ({ ...prev, [field === 'weight' ? 'weight' : 'when']: undefined }))
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving.current) return
    const weight = parseWeight(values.weight, unit)
    const when = parseWhen(values.date, values.time, now())
    setErrors({
      weight: 'error' in weight ? weight.error : undefined,
      when: 'error' in when ? when.error : undefined,
    })
    setFailed(false)
    if ('error' in weight || 'error' in when) return
    saving.current = true
    try {
      await bodyMetrics.create({ type: 'bodyweight', value: weight.kg, measuredAt: when.at })
    } catch {
      saving.current = false
      setFailed(true)
      return
    }
    onSaved?.(when.at)
    onOpenChange(false)
  }

  // A missing time is the only invalid value that is not the date's.
  const badTime = errors.when !== undefined && (errors.when !== INVALID_TIME || values.time === '')
  const badDate = errors.when !== undefined && !badTime

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        aria-describedby={undefined}
        className="mx-auto max-w-[560px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          weightRef.current?.focus()
        }}
      >
        <SheetHeader>
          <SheetTitle>Log bodyweight</SheetTitle>
        </SheetHeader>
        <form noValidate onSubmit={save} className="flex min-h-0 flex-col overflow-y-auto px-4 pb-4">
          <label className="block">
            <span className="mb-1.5 block text-sm text-muted-foreground">Weight</span>
            <span className="relative block">
              <input
                ref={weightRef}
                type="text"
                inputMode="decimal"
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
          ) : last ? (
            <p className="mt-1.5 text-sm text-muted-foreground tabular-nums">
              {`Last: ${formatWeight(last.value, unit)} ${unitLabel(unit)} on ${entryDate(last.measuredAt, now())}`}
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
              className={cn(
                'flex h-12 w-full shrink-0 items-center justify-center rounded-md text-base font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                values.weight.trim()
                  ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                  : 'bg-muted text-muted-foreground',
              )}
            >
              Save
            </button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
