import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { BackLink } from '@/components/BackLink'
import { NewExerciseButton } from '@/components/library/NewExerciseButton'
import { ExerciseSearchPanel } from '@/components/library/ExerciseSearchPanel'
import { PickerRow } from '@/components/library/PickerRow'
import { SwapModeSheet } from '@/components/session/SwapModeSheet'
import { filterExercises } from '@/exercises/filtering'
import { refKey } from '@/exercises/listing'
import type { ListedExercise } from '@/exercises/listing'
import { useGoBack } from '@/lib/useGoBack'
import { exerciseName, formatTargets } from '@/programs/model'
import { selectLive, useCustomExerciseStore } from '@/stores/customExerciseStore'
import { useCustomExerciseFormStore } from '@/stores/customExerciseFormStore'
import { useSessionStore } from '@/stores/sessionStore'
import { useInProgressWorkout } from '@/stores/useInProgressWorkout'

/**
 * Single-select swap picker (`/session/swap/:workoutExerciseId`, LOG-10).
 * Exercises already in the workout are disabled. The circle opens the
 * Keep / Reset sheet (the name opens the exercise page); Back and closing
 * that sheet both cancel.
 */
export function SwapPickerPage() {
  const { workoutExerciseId } = useParams()
  const { workout, ready } = useInProgressWorkout()
  const exercises = useSessionStore((state) => state.exercises)
  const goBack = useGoBack('/session')
  const [picked, setPicked] = useState<ListedExercise | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  // A custom exercise just created from this picker opens the Keep / Reset
  // sheet straight away (decision D).
  useEffect(() => {
    const pending = useCustomExerciseFormStore.getState().consumePendingPick()
    if (!pending) return
    const custom = selectLive(useCustomExerciseStore.getState())
    const listed = filterExercises('', { muscle: null, category: null, equipment: null }, custom).find(
      (e) => refKey(e.ref) === refKey(pending),
    )
    if (listed) setPicked(listed)
  }, [])

  if (!ready) return null
  const entry = exercises.find((e) => e.exercise.id === workoutExerciseId)
  const swappable = entry && !entry.sets.some((set) => set.completedAt != null)
  if (!workout || !entry || !swappable) return <Navigate to="/session" replace />

  const inWorkout = new Set(exercises.map((e) => refKey(e.exercise.exerciseRef)))
  const fromName = exerciseName(entry.exercise.exerciseRef)
  const snapshot = entry.exercise.targetsSnapshot

  const choose = async (mode: 'keep' | 'reset') => {
    if (!picked || busy) return
    setBusy(true)
    setFailed(false)
    try {
      if (await useSessionStore.getState().swap(entry.exercise.id, picked.ref, mode)) goBack()
      else setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <ExerciseSearchPanel
        header={
          <header className="flex h-[52px] items-center gap-2">
            <BackLink onBack={goBack} label="Back" />
            <h1 className="min-w-0 flex-1 truncate text-center text-base font-semibold">
              Swap exercise
            </h1>
            <NewExerciseButton to="/exercises/new?pick=swap" />
          </header>
        }
        createHref={(query) => `/exercises/new?pick=swap&name=${encodeURIComponent(query)}`}
        renderRow={(exercise) => {
          const already = inWorkout.has(refKey(exercise.ref))
          return (
            <PickerRow
              exercise={exercise}
              multi={false}
              disabled={already}
              subtitle={already ? 'Already in this workout' : undefined}
              onSelect={() => setPicked(exercise)}
            />
          )
        }}
      />
      <SwapModeSheet
        open={picked !== null}
        onOpenChange={(open) => {
          if (open || busy) return
          setPicked(null)
          setFailed(false)
        }}
        toName={picked?.name ?? ''}
        fromName={fromName}
        keepSummary={snapshot ? formatTargets(snapshot) : null}
        busy={busy}
        error={failed ? 'Couldn’t swap. Try again.' : null}
        onChoose={(mode) => void choose(mode)}
      />
    </>
  )
}
