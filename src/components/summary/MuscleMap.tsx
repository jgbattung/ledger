import { Link } from 'react-router-dom'
import { BODY } from '@/components/library/bodyPaths'
import { BodyRegions, CompactBodyRegions } from '@/components/library/BodyRegions'
import { ALL_MUSCLES, MUSCLE_VIEW, type BodyView } from '@/components/library/muscleGroups'
import { cn } from '@/lib/utils'
import type { Muscle } from '@/exercises/types'
import { sentenceCase } from '@/workouts/analytics'
import { heatLevels, type HeatStep, type MuscleLevels } from '@/workouts/summary'

/**
 * Front and back body heat map (design-system 14). Each muscle is filled at the
 * level the caller gives it: --heat-0 (none) through --heat-3. Decorative unless
 * `linkOf` is given: the caller carries the exact numbers as text.
 */

export type SetsByMuscle = Partial<Record<Muscle, number>>

/** Where a muscle's region leads, and what the link is called. */
export type MuscleLink = { to: string; label: string }

const viewBoxOf = (view: BodyView) => `${BODY[view].x + 44} 90 640 1266`

function Figure({
  view,
  levels,
  className,
  linkOf,
}: {
  view: BodyView
  levels: MuscleLevels
  className?: string
  linkOf?: (muscle: Muscle) => MuscleLink
}) {
  return (
    <svg
      viewBox={viewBoxOf(view)}
      aria-hidden={linkOf ? undefined : true}
      focusable="false"
      className={cn('block w-auto', className)}
    >
      <BodyRegions
        view={view}
        wrapMuscle={
          linkOf &&
          ((muscle, group) => {
            const { to, label } = linkOf(muscle)
            // A muscle drawn in both views is named once, in its own view.
            const named = MUSCLE_VIEW[muscle] === view
            return (
              <Link
                to={to}
                aria-label={named ? label : undefined}
                aria-hidden={named ? undefined : true}
                tabIndex={named ? undefined : -1}
                className="outline-none focus-visible:[&>g]:stroke-foreground focus-visible:[&>g]:stroke-2 focus-visible:[&_path]:[vector-effect:non-scaling-stroke]"
              >
                {group}
              </Link>
            )
          })
        }
        muscleProps={(muscle) => {
          const step = levels[muscle] ?? 0
          return { style: { fill: `var(--heat-${step})` }, 'data-heat': step }
        }}
      />
    </svg>
  )
}

export function MuscleMap({
  levels,
  showViewLabels = false,
  figureClassName = 'h-[260px]',
  className,
  linkOf,
}: {
  levels: MuscleLevels
  /** Makes every muscle region a link. */
  linkOf?: (muscle: Muscle) => MuscleLink
  /** "Front" / "Back" captions under the figures. */
  showViewLabels?: boolean
  /** Height of each figure; the width follows the viewBox. */
  figureClassName?: string
  className?: string
}) {
  const views: { label: string; view: BodyView }[] = [
    { label: 'Front', view: 'front' },
    { label: 'Back', view: 'back' },
  ]
  return (
    <div
      role={linkOf ? 'group' : undefined}
      aria-label={linkOf ? 'Body map' : undefined}
      className={cn('grid grid-cols-2 justify-items-center gap-1', className)}
    >
      {views.map(({ label, view }) => (
        <div key={view} className="flex flex-col items-center">
          <Figure view={view} levels={levels} className={figureClassName} linkOf={linkOf} />
          {showViewLabels && (
            <span className="mt-0.5 text-center text-xs text-muted-foreground">{label}</span>
          )}
        </div>
      ))}
    </div>
  )
}

const STEPS = [1, 2, 3] as const satisfies readonly HeatStep[]

/** Three swatches naming the heat steps; the default labels are one workout's. */
export function MuscleLegend({
  labels = ['1–3 sets', '4–6', '7+'],
  className,
}: {
  labels?: [string, string, string]
  className?: string
}) {
  return (
    <ul
      className={cn(
        'flex flex-wrap items-center justify-center gap-3 text-xs text-muted-foreground tabular-nums',
        className,
      )}
    >
      {STEPS.map((step) => (
        <li key={step} className="flex items-center gap-[5px]">
          <i
            aria-hidden="true"
            className="size-3 rounded-[3px]"
            style={{ background: `var(--heat-${step})` }}
          />
          {labels[step - 1]}
        </li>
      ))}
    </ul>
  )
}

/** Muscles worked, most sets first (ties in ALL_MUSCLES order). */
function workedMuscles(setsByMuscle: SetsByMuscle): { muscle: Muscle; sets: number }[] {
  return ALL_MUSCLES.flatMap((muscle) => {
    const sets = setsByMuscle[muscle] ?? 0
    return sets > 0 ? [{ muscle, sets }] : []
  }).sort((a, b) => b.sets - a.sets)
}

/** "Chest 6 · Side delts 3 · Triceps 3": the exact counts behind the map. */
export function WorkedMuscles({
  setsByMuscle,
  className,
}: {
  setsByMuscle: SetsByMuscle
  className?: string
}) {
  const worked = workedMuscles(setsByMuscle)
  if (worked.length === 0) return null
  return (
    <p className={cn('text-center text-sm tabular-nums', className)}>
      {worked.map(({ muscle, sets }, index) => (
        <span key={muscle}>
          {index > 0 && <span className="text-muted-foreground"> · </span>}
          <span className="text-foreground">{sentenceCase(muscle)}</span>{' '}
          <span className="text-muted-foreground">{sets}</span>
        </span>
      ))}
    </p>
  )
}

/** The row-sized map of the History list: both views, and the counts for screen readers. */
export function MiniMuscleMap({ setsByMuscle }: { setsByMuscle: SetsByMuscle }) {
  const levels = heatLevels(setsByMuscle)
  const worked = workedMuscles(setsByMuscle)
  return (
    // `relative` keeps the absolutely positioned `sr-only` text inside the scrolling list.
    <span className="relative flex gap-0.5">
      {(['front', 'back'] as const).map((view) => (
        <svg
          key={view}
          viewBox={viewBoxOf(view)}
          aria-hidden="true"
          focusable="false"
          className="block h-[62px] w-auto"
        >
          <CompactBodyRegions view={view} levels={levels} />
        </svg>
      ))}
      {worked.length > 0 && (
        <span className="sr-only">
          Muscles:{' '}
          {worked.map(({ muscle, sets }) => `${sentenceCase(muscle)} ${sets}`).join(', ')}
        </span>
      )}
    </span>
  )
}
