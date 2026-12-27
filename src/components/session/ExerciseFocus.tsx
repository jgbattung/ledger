import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeftRight, Ellipsis, Flame, Info, Target } from 'lucide-react'
import { E1rmReadout } from '@/components/session/E1rmReadout'
import { MergeSidesSheet } from '@/components/session/MergeSidesSheet'
import { ExerciseNoteCard } from '@/components/session/ExerciseNoteCard'
import { SetTable } from '@/components/session/SetTable'
import { TargetsSheet } from '@/components/session/TargetsSheet'
import { WarmupSheet } from '@/components/session/WarmupSheet'
import { exercisePath } from '@/exercises/detail'
import { refKey } from '@/exercises/listing'
import { exerciseName } from '@/programs/model'
import { useUnit } from '@/settings/SettingsProvider'
import { fromUnilateral, repPlaceholder, sidesDiffer } from '@/workouts/model'
import { cn } from '@/lib/utils'
import { useSessionStore } from '@/stores/sessionStore'
import type { SessionExercise } from '@/stores/sessionStore'

// The button is a 44px tap target; the visible 36px pill is its inner span (design-system 10: 44px minimum).
const CHIP =
  'group flex h-touch-min shrink-0 items-center rounded-full text-[13px] font-medium outline-none'
const PILL =
  'flex h-9 items-center gap-1 rounded-full border px-2 group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50'

/** "Set 2 of 3 · 8–10 reps · RIR 1" from the snapshot; "All sets done" once every set is checked. */
function subtitle({ exercise, sets }: SessionExercise): string {
  if (sets.length === 0) return 'No sets'
  if (sets.every((set) => set.completedAt != null)) return 'All sets done'
  const current = sets.findIndex((set) => set.completedAt == null) + 1
  const snapshot = exercise.targetsSnapshot
  const parts = [`Set ${current} of ${sets.length}`]
  const reps = repPlaceholder(snapshot)
  if (reps) parts.push(`${reps} reps`)
  // Matches formatTargets: complete targets default the RIR target to 0.
  if (reps) parts.push(`RIR ${snapshot?.rirTarget ?? 0}`)
  return parts.join(' · ')
}

/** The focused exercise: header, chips, set table and note card. */
export function ExerciseFocus({
  entry,
  onMore,
}: {
  entry: SessionExercise
  /** Opens the exercise's More sheet (owned by the page, so it outlives this exercise). */
  onMore?: () => void
}) {
  const navigate = useNavigate()
  const unit = useUnit()
  const [targetsOpen, setTargetsOpen] = useState(false)
  const [swapHint, setSwapHint] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [warmupOpen, setWarmupOpen] = useState(false)
  // Snapshot taken when the sheet opens: it stays mounted after confirming so it can animate closed.
  const [mergeShown, setMergeShown] = useState<{
    setNumber: number
    weight: number
    reps: number
    partial?: number
  } | null>(null)
  const pad = useSessionStore((state) => state.pad)
  const openSwipeSetId = useSessionStore((state) => state.openSwipeSetId)
  const previous = useSessionStore((state) => state.previousByExercise[entry.exercise.id])
  const exercises = useSessionStore((state) => state.exercises)
  const { exercise, sets, warmups } = entry
  const warmupsDone = warmups.filter((row) => row.completedAt != null).length

  const name = exerciseName(exercise.exerciseRef)
  // An exercise can be in the workout twice; its saved e1RM reads both entries, in order.
  const todaySets = exercises
    .filter((other) => refKey(other.exercise.exerciseRef) === refKey(exercise.exerciseRef))
    .flatMap((other) => other.sets)
  const canSwap =
    !sets.some((set) => set.completedAt != null) && warmupsDone === 0
  const unilateralOn = sets.some((set) => set.unilateral != null)
  const firstDiffering = sets.findIndex(sidesDiffer)
  const merged = firstDiffering >= 0 ? fromUnilateral(sets[firstDiffering]) : null

  const toggleUnilateral = () => {
    if (sets.length === 0) return
    if (!unilateralOn) {
      useSessionStore.getState().setUnilateral(exercise.id, true)
    } else if (firstDiffering >= 0) {
      if (merged) {
        setMergeShown({
          setNumber: firstDiffering + 1,
          weight: merged.weight,
          reps: merged.reps,
          partial: merged.partialReps,
        })
      }
      setMergeOpen(true)
    } else {
      useSessionStore.getState().setUnilateral(exercise.id, false)
    }
  }

  return (
    <div>
      <div className="flex items-start justify-between gap-3 px-4 pt-3.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl leading-tight font-semibold tracking-tight break-words">{name}</h2>
          {exercise.swappedFrom ? (
            <p className="mt-0.5 text-sm text-muted-foreground">
              Swapped from {exerciseName(exercise.swappedFrom)}
            </p>
          ) : null}
          <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">{subtitle(entry)}</p>
        </div>
        <E1rmReadout exerciseRef={exercise.exerciseRef} sets={todaySets} />
      </div>

      <div className="flex gap-1.5 overflow-x-auto px-4 pt-1 pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          aria-disabled={!canSwap}
          onClick={() => {
            if (canSwap) navigate(`/session/swap/${exercise.id}`)
            else setSwapHint((value) => !value)
          }}
          className={CHIP}
        >
          <span className={cn(PILL, 'border-border', !canSwap && 'border-dashed text-muted-foreground')}>
            <ArrowLeftRight className="size-4" aria-hidden="true" />
            Swap
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTargetsOpen(true)}
          className={CHIP}
        >
          <span className={cn(PILL, 'border-border')}>
            <Target className="size-4" aria-hidden="true" />
            Targets
          </span>
        </button>
        <button type="button" onClick={() => setWarmupOpen(true)} className={CHIP}>
          <span className={cn(PILL, 'border-border')}>
            <Flame className="size-4" aria-hidden="true" />
            Warm Up
            {warmups.length > 0 ? (
              <span className="text-muted-foreground tabular-nums">
                {warmupsDone}/{warmups.length}
              </span>
            ) : null}
          </span>
        </button>
        <button
          type="button"
          onClick={() => navigate(exercisePath(exercise.exerciseRef))}
          className={CHIP}
        >
          <span className={cn(PILL, 'border-border')}>
            <Info className="size-4" aria-hidden="true" />
            Info
          </span>
        </button>
        <button
          type="button"
          aria-pressed={unilateralOn}
          disabled={sets.length === 0}
          onClick={toggleUnilateral}
          className={CHIP}
        >
          <span
            className={cn(
              PILL,
              sets.length === 0
                ? 'border-dashed border-muted-foreground text-muted-foreground'
                : unilateralOn
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border',
            )}
          >
            L/R
          </span>
        </button>
        <button type="button" onClick={onMore} className={CHIP}>
          <span className={cn(PILL, 'border-border')}>
            <Ellipsis className="size-4" aria-hidden="true" />
            More
          </span>
        </button>
      </div>
      {swapHint && !canSwap ? (
        <p role="status" className="px-4 pt-1 text-[13px] text-muted-foreground">
          Swap is only available before any set of this exercise is checked.
        </p>
      ) : null}

      <SetTable
        sets={sets}
        warmups={warmups}
        onToggleWarmup={(setId) => useSessionStore.getState().toggleWarmup(setId, unit)}
        previous={previous ?? []}
        snapshot={exercise.targetsSnapshot}
        pad={pad}
        onOpenPad={(setId, field, side) =>
          useSessionStore.getState().openPad(setId, field, side, unit)
        }
        onToggle={(setId) => useSessionStore.getState().toggleComplete(setId, unit)}
        onAddSet={() => void useSessionStore.getState().addSet(exercise.id)}
        openSwipeSetId={openSwipeSetId}
        onSwipeOpenChange={(setId) => useSessionStore.getState().setSwipeOpen(setId)}
        onRemove={(setId) => useSessionStore.getState().removeSet(setId)}
      />

      <ExerciseNoteCard
        programNote={exercise.targetsSnapshot?.notes}
        value={exercise.notes ?? ''}
        onChange={(value) => useSessionStore.getState().setExerciseNote(exercise.id, value)}
      />

      {mergeShown ? (
        <MergeSidesSheet
          open={mergeOpen}
          onOpenChange={setMergeOpen}
          setNumber={mergeShown.setNumber}
          weight={mergeShown.weight}
          reps={mergeShown.reps}
          partial={mergeShown.partial}
          onConfirm={() => {
            setMergeOpen(false)
            useSessionStore.getState().setUnilateral(exercise.id, false)
          }}
        />
      ) : null}

      <WarmupSheet
        open={warmupOpen}
        onOpenChange={setWarmupOpen}
        warmups={warmups}
        firstWeight={sets[0]?.weight ?? 0}
        onCountChange={(count) =>
          void useSessionStore.getState().setWarmupCount(exercise.id, count, unit)
        }
        onUncheck={(setId) => useSessionStore.getState().toggleWarmup(setId, unit)}
      />

      <TargetsSheet
        open={targetsOpen}
        onOpenChange={setTargetsOpen}
        exerciseName={name}
        snapshot={exercise.targetsSnapshot}
      />
    </div>
  )
}
