import { memo } from 'react'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import { ChevronRight } from 'lucide-react'
import { MiniMuscleMap } from '@/components/summary/MuscleMap'
import type { WorkoutSession } from '@/db/repos'
import type { Unit } from '@/db/types'
import { workoutPath } from '@/lib/paths'
import {
  formatDuration,
  formatVolume,
  primaryMusclesOf,
  summarizeWorkout,
} from '@/workouts/summary'
import { unitLabel } from '@/workouts/units'

type HistoryRowProps = {
  session: WorkoutSession
  unit: Unit
  /** The exercise names the search matched, joined; empty when there are none. */
  matched: string
}

/**
 * One workout of the History list. Totals are worked out here, so only rows
 * that are shown cost anything.
 */
export const HistoryRow = memo(function HistoryRow({ session, unit, matched }: HistoryRowProps) {
  const { workout } = session
  const { workingSets, volumeKg, durationMs, setsByMuscle } = summarizeWorkout(
    session,
    primaryMusclesOf,
    Date.now(),
  )

  return (
    <li className="border-b border-border">
      <Link
        to={workoutPath(workout.id)}
        className="grid grid-cols-[44px_minmax(0,1fr)_auto_16px] items-center gap-2.5 py-3 outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span className="text-center">
          <span className="block text-xl leading-tight font-semibold tabular-nums">
            {format(workout.startedAt, 'd')}
          </span>
          <span className="block text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
            {format(workout.startedAt, 'EEE')}
          </span>
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{workout.name}</span>
          {workout.programName ? (
            <span className="block truncate text-[13px] text-muted-foreground">
              {workout.programName}
            </span>
          ) : null}
          <span className="block truncate text-[13px] text-muted-foreground tabular-nums">
            {workingSets} {workingSets === 1 ? 'set' : 'sets'} · {formatVolume(volumeKg, unit)}{' '}
            {unitLabel(unit)} · {formatDuration(durationMs)}
          </span>
          {matched ? <span className="block truncate text-[13px]">{matched}</span> : null}
        </span>
        <MiniMuscleMap setsByMuscle={setsByMuscle} />
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  )
})
