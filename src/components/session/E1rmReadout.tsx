import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Equal } from 'lucide-react'
import { workouts } from '@/db/repos'
import type { ExerciseRef, Set as SetRecord, Unit } from '@/db/types'
import { refKey } from '@/exercises/listing'
import { cn } from '@/lib/utils'
import { useUnit } from '@/settings/SettingsProvider'
import { formatE1rm } from '@/workouts/e1rm'
import { e1rmReadout, lastSessionE1rm, type E1rmReadoutValue } from '@/workouts/e1rmReadout'
import { unitLabel } from '@/workouts/units'

function Change({ change }: { change: number }) {
  const Icon = change > 0 ? ArrowUp : change < 0 ? ArrowDown : Equal
  return (
    <>
      <span className={cn('font-semibold', change > 0 && 'text-trend-up', change < 0 && 'text-trend-down')}>
        <Icon className="mr-0.5 inline-block size-[13px] align-[-1.5px]" strokeWidth={3} />
        {change > 0 ? '+' : ''}
        {change.toFixed(1)}
      </span>{' '}
      vs last
    </>
  )
}

function description(readout: E1rmReadoutValue, unit: Unit): string {
  const label = unitLabel(unit)
  const value = `e1RM ${formatE1rm(readout.e1rm, unit)} ${label}`
  if (readout.kind !== 'change') return `${value}, ${readout.kind === 'last' ? 'last session' : 'first time'}`
  if (readout.change === 0) return `${value}, no change from last session`
  const direction = readout.change > 0 ? 'up' : 'down'
  return `${value}, ${direction} ${Math.abs(readout.change).toFixed(1)} ${label} from last session`
}

/**
 * ANA-9 in-workout readout: the last session's e1RM, then today's against it.
 * Read-only. The column keeps its width in every state, empty included, so the
 * name beside it never rewraps and the set table never moves.
 */
export function E1rmReadout({ exerciseRef, sets }: { exerciseRef: ExerciseRef; sets: SetRecord[] }) {
  const unit = useUnit()
  const key = refKey(exerciseRef)
  // Kept with its key: a swap changes the exercise without remounting.
  const [loaded, setLoaded] = useState<{ key: string; last: number | null } | null>(null)

  useEffect(() => {
    let cancelled = false
    void workouts.historyForExercise(exerciseRef).then((history) => {
      if (!cancelled) setLoaded({ key, last: lastSessionE1rm(history) })
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the ref
  }, [key])

  const readout = loaded?.key === key ? e1rmReadout(sets, loaded.last, unit) : null

  return (
    <div className="relative flex w-[6.375rem] shrink-0 flex-col items-end whitespace-nowrap tabular-nums">
      {readout ? (
        <>
          <div aria-hidden="true" className="flex flex-col items-end">
            <p className="text-xl leading-tight font-semibold">
              <span className="mr-1.5 text-sm font-normal text-muted-foreground">e1RM</span>
              {formatE1rm(readout.e1rm, unit)}
            </p>
            <p className="text-sm text-muted-foreground">
              {readout.kind === 'change' ? (
                <Change change={readout.change} />
              ) : readout.kind === 'last' ? (
                'last session'
              ) : (
                'first time'
              )}
            </p>
          </div>
          <span className="sr-only">{description(readout, unit)}</span>
        </>
      ) : null}
    </div>
  )
}
