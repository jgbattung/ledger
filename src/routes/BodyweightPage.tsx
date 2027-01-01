import { useState } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { entryDate, entryTime } from '@/body/bodyweight'
import { useBodyweight } from '@/body/useBodyweight'
import { BackLink } from '@/components/BackLink'
import { BodyweightSheet } from '@/components/body/BodyweightSheet'
import { now } from '@/db/ids'
import { cn } from '@/lib/utils'
import { useSettings } from '@/settings/SettingsProvider'
import { formatWeight, unitLabel } from '@/workouts/units'

/** Bodyweight and its history (`/more/bodyweight`, design-system 25). */
export function BodyweightPage() {
  const rows = useBodyweight()
  const { settings } = useSettings()
  // A new key per opening gives the sheet fresh values; it stays mounted to animate out.
  const [sheet, setSheet] = useState({ key: 0, open: false })

  // Nothing is drawn until the unit is known, so lb is never shown as kg first.
  const ready = rows !== null && settings !== null
  const at = now()
  const unit = settings?.unit ?? 'kg'
  const latest = rows?.at(-1)
  const empty = ready && rows.length === 0
  const weight = (kg: number) => `${formatWeight(kg, unit)} ${unitLabel(unit)}`

  return (
    <div>
      <header className="sticky top-0 z-10 -mx-4 flex h-[52px] items-center bg-background px-4">
        <BackLink to="/more" label="Back to More" />
      </header>
      <div className="mx-auto max-w-2xl pt-0.5">
        <h1 className="text-2xl font-semibold">Bodyweight</h1>
        {!ready ? (
          <div aria-hidden="true">
            <div className="mt-2.5 h-7 w-36 rounded-md bg-muted motion-safe:animate-pulse" />
            <div className="mt-3.5 h-[200px] rounded-md bg-muted motion-safe:animate-pulse" />
          </div>
        ) : (
          <>
            {empty ? (
              <div className="pt-16 text-center">
                <p className="text-lg font-semibold">No entries yet</p>
                <p className="mx-auto mt-1.5 max-w-[32ch] text-sm text-muted-foreground">
                  Log your bodyweight and your trend shows up here.
                </p>
              </div>
            ) : (
              <p className="mt-2.5 tabular-nums">
                <span className="text-xl font-semibold">{weight(latest!.value)}</span>{' '}
                <span className="text-sm text-muted-foreground">{entryDate(latest!.measuredAt, at)}</span>
              </p>
            )}
            <button
              type="button"
              onClick={() => setSheet(({ key }) => ({ key: key + 1, open: true }))}
              className={cn(
                'flex h-12 w-full items-center justify-center gap-2 rounded-md bg-secondary text-base font-medium text-secondary-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                empty ? 'mx-auto mt-5 max-w-[320px]' : 'mt-4',
              )}
            >
              <Plus className="size-5" aria-hidden="true" />
              Log bodyweight
            </button>
            {empty ? null : (
              <>
                <h2 className="pt-7 pb-2 text-lg font-semibold">Entries</h2>
                <ul className="border-t border-border">
                  {[...rows].reverse().map((row) => (
                    <li key={row.id} className="border-b border-border">
                      <button
                        type="button"
                        className="grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto_16px] items-center gap-2.5 py-2.5 text-left tabular-nums outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        <span>
                          <span className="font-medium">{entryDate(row.measuredAt, at)}</span>{' '}
                          <span className="ml-1.5 text-[13px] text-muted-foreground">
                            {entryTime(row.measuredAt)}
                          </span>
                        </span>
                        <span className="font-semibold">{weight(row.value)}</span>
                        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      <BodyweightSheet
        key={sheet.key}
        open={sheet.open}
        onOpenChange={(open) => setSheet((prev) => ({ ...prev, open }))}
      />
    </div>
  )
}
