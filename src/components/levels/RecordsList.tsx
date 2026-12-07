import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { workouts } from '@/db/repos'
import type { ExerciseHistoryByExercise } from '@/db/repos'
import type { ExerciseRef, Unit } from '@/db/types'
import { getExerciseById } from '@/exercises/catalog'
import { exercisePath } from '@/exercises/detail'
import { useUnit } from '@/settings/SettingsProvider'
import { getCustomExercise } from '@/stores/customExerciseStore'
import {
  computeRecords,
  formatRecordDate,
  formatRecordWeight,
  progressStatus,
  topSetProgression,
} from '@/workouts/records'

/** Catalog or custom name; a deleted custom exercise keeps its name (LG-007). */
function exerciseName(ref: ExerciseRef): string {
  const name = ref.source === 'db' ? getExerciseById(ref.exerciseId)?.name : getCustomExercise(ref.exerciseId)?.name
  return name ?? ref.exerciseId
}

function ExerciseRow({ group, unit }: { group: ExerciseHistoryByExercise; unit: Unit }) {
  const records = computeRecords(group.history)
  if (!records) return null
  const stalling = progressStatus(topSetProgression(group.history))?.kind === 'stalling'
  const { heaviest } = records
  const weight = formatRecordWeight(heaviest.set.weight, unit)
  const lastTrained = group.history[0].workout.startedAt
  return (
    <li>
      <Link
        to={`${exercisePath(group.exerciseRef)}?tab=progress`}
        className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto_16px] items-center gap-2.5 py-2.5 outline-none hover:bg-foreground/[0.03] focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span className="min-w-0">
          <span className="block truncate text-base font-medium">{exerciseName(group.exerciseRef)}</span>
          <span className="block truncate text-[13px] text-muted-foreground tabular-nums">
            Heaviest {weight.value}
            {weight.unit ? ` ${weight.unit}` : ''} × {heaviest.set.reps}
            {stalling ? ' · Stalling' : ''}
          </span>
        </span>
        <span className="text-[13px] text-muted-foreground">{formatRecordDate(lastTrained)}</span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  )
}

/** Every trained exercise, most recently trained first; a row opens its Progress tab (LG-026; design-system 18). */
export function RecordsList() {
  const [groups, setGroups] = useState<ExerciseHistoryByExercise[] | null>(null)
  const unit = useUnit()

  useEffect(() => {
    let cancelled = false
    void workouts.historyByExercise().then((loaded) => {
      if (!cancelled) setGroups(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (groups === null) return null

  if (groups.length === 0) {
    return (
      <div className="pt-16 text-center">
        <p className="text-lg font-semibold">No exercises yet</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Finish a workout and your progress shows up here.
        </p>
      </div>
    )
  }

  return (
    <section>
      <h2 className="pt-6 pb-1.5 text-lg font-semibold">
        Exercises
        <span className="ml-2 text-[13px] font-normal text-muted-foreground">most recently trained first</span>
      </h2>
      <ul className="divide-y divide-border border-y border-border">
        {groups.map((group) => (
          <ExerciseRow key={`${group.exerciseRef.source}:${group.exerciseRef.exerciseId}`} group={group} unit={unit} />
        ))}
      </ul>
    </section>
  )
}
