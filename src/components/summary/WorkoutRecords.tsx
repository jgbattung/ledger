import { Trophy } from 'lucide-react'
import type { WorkoutSession } from '@/db/repos'
import type { Unit } from '@/db/types'
import { refKey } from '@/exercises/listing'
import { exerciseName } from '@/programs/model'
import { useUnit } from '@/settings/SettingsProvider'
import { formatRecordDate, formatRecordWeight, type NewRecord, type RecordSource } from '@/workouts/records'
import { formatWeight, unitLabel } from '@/workouts/units'
import { useWorkoutRecords } from '@/workouts/useWorkoutRecords'

/** "100 kg × 5" or "BW × 12", through the one BW rule. */
function setText({ set }: RecordSource, unit: Unit): string {
  const weight = formatRecordWeight(set.weight, unit)
  return `${weight.value}${weight.unit ? ` ${weight.unit}` : ''} × ${set.reps}`
}

function label(record: NewRecord): string {
  if (record.kind === 'heaviest') return 'Heaviest weight'
  return `Best for ${record.reps} ${record.reps === 1 ? 'rep' : 'reps'}`
}

/**
 * Records this workout set (LOG-12, REC-3): one card per exercise, one line
 * per record. Renders nothing while loading or when there are none (no
 * "No new records" placeholder).
 */
export function WorkoutRecords({ session }: { session: WorkoutSession }) {
  const unit = useUnit()
  const groups = useWorkoutRecords(session)
  if (!groups || groups.length === 0) return null
  const count = groups.reduce((sum, group) => sum + group.records.length, 0)

  return (
    <section aria-labelledby="new-records-heading">
      <h2 id="new-records-heading" className="px-4 pt-6 pb-1 text-lg font-semibold">
        New records
        <span className="ml-2 text-[13px] font-normal text-muted-foreground">{count}</span>
      </h2>
      <div className="mx-4 mt-1 grid gap-2.5">
        {groups.map(({ exerciseRef, records }) => (
          <div key={refKey(exerciseRef)} className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5 text-[15px] font-medium">
              <Trophy className="size-5 shrink-0 text-primary" aria-hidden="true" />
              <h3 className="min-w-0">{exerciseName(exerciseRef)}</h3>
            </div>
            <ul>
              {records.map((record) => {
                const gain = formatWeight(record.current.set.weight - record.previous.set.weight, unit)
                return (
                  <li
                    key={`${record.kind}-${record.kind === 'repMax' ? record.reps : ''}`}
                    className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 border-t border-border px-3.5 py-2.5 tabular-nums first:border-t-0"
                  >
                    <span className="text-[13px] text-muted-foreground">{label(record)}</span>
                    <span className="col-start-1 row-start-2 text-base font-medium">
                      {setText(record.current, unit)}
                    </span>
                    <span className="col-start-2 row-span-2 row-start-1 self-center text-right text-[13px] font-semibold">
                      +{gain} {unitLabel(unit)}
                      <span className="block font-normal text-muted-foreground">vs before</span>
                    </span>
                    <span className="col-span-2 mt-0.5 text-[13px] text-muted-foreground">
                      Previous best {setText(record.previous, unit)} · {formatRecordDate(record.previous.workout.startedAt)}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
