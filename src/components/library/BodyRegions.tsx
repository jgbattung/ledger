import { Fragment, useId, type ReactElement, type ReactNode, type SVGProps } from 'react'
import { BODY, DELT_CLIPS, type BodyPart } from './bodyPaths'
import type { BodyHalf, BodyView } from './muscleGroups'
import type { Muscle } from '@/exercises/types'
import type { MuscleLevels } from '@/workouts/summary'

/**
 * The regions of one body view (design-system 13f, 14b), for a caller's <svg>.
 * The one place that draws them: the delts are clipped into front and side
 * here, and the lower crop leaves out the arms.
 */

const UNSHADED: Partial<Record<BodyPart, string>> = {
  body: 'var(--heat-body)',
  legs: 'var(--heat-body)',
  context: 'var(--heat-0)',
}

const DELTS = ['front delts', 'side delts'] as const

const paths = (d: string[]) => d.map((path) => <path key={path} d={path} />)

/** Clip ids for the delts: every figure on a page needs its own. */
function useDeltClipId() {
  const id = useId()
  return (muscle: Muscle) => `${id}-${muscle.replace(' ', '-')}`
}

function DeltClips({
  muscles,
  clipId,
}: {
  muscles: readonly (typeof DELTS)[number][]
  clipId: (muscle: Muscle) => string
}) {
  return (
    <defs>
      {muscles.map((muscle) => (
        <clipPath key={muscle} id={clipId(muscle)}>
          {DELT_CLIPS[muscle].map((points) => (
            <polygon key={points} points={points} />
          ))}
        </clipPath>
      ))}
    </defs>
  )
}

export function BodyRegions({
  view,
  crop,
  muscleProps,
  wrapMuscle,
}: {
  view: BodyView
  crop?: BodyHalf
  /** Props for a muscle's <g>: its fill and data attributes. */
  muscleProps: (muscle: Muscle) => SVGProps<SVGGElement>
  /** Puts something around a muscle's <g>, such as a link. */
  wrapMuscle?: (muscle: Muscle, group: ReactElement) => ReactNode
}) {
  const clipId = useDeltClipId()
  const muscleGroup = (muscle: Muscle, d: string[], clipPath?: string) => {
    const group = (
      <g key={muscle} data-muscle={muscle} clipPath={clipPath} {...muscleProps(muscle)}>
        {paths(d)}
      </g>
    )
    return wrapMuscle ? <Fragment key={muscle}>{wrapMuscle(muscle, group)}</Fragment> : group
  }

  return (
    <>
      <DeltClips muscles={DELTS} clipId={clipId} />
      {BODY[view].regions.map(({ part, d }) => {
        if (part === 'delts') {
          return DELTS.map((muscle) => muscleGroup(muscle, d, `url(#${clipId(muscle)})`))
        }
        if (part === 'body' && crop === 'lower') return null
        if (part === 'body' || part === 'legs' || part === 'context') {
          return (
            <g key={part} style={{ fill: UNSHADED[part] }}>
              {paths(d)}
            </g>
          )
        }
        return muscleGroup(part, d)
      })}
    </>
  )
}

/**
 * The same view in as few elements as possible, for the 62px History rows
 * (design-system 14b): everything unshaded is joined into two paths, and each
 * trained muscle is one path. Too coarse for larger figures.
 */
export function CompactBodyRegions({ view, levels }: { view: BodyView; levels: MuscleLevels }) {
  const clipId = useDeltClipId()
  const level = (muscle: Muscle) => levels[muscle] ?? 0
  const bodyPaths: string[] = []
  const untrained: string[] = []
  const trained: { muscle: Muscle; d: string; clipPath?: string }[] = []

  for (const { part, d } of BODY[view].regions) {
    const joined = d.join('')
    if (part === 'body' || part === 'legs') bodyPaths.push(joined)
    else if (part === 'context') untrained.push(joined)
    else if (part === 'delts') {
      // Grey underneath, then each trained half clipped on top.
      untrained.push(joined)
      for (const muscle of DELTS) {
        if (level(muscle) > 0) {
          trained.push({ muscle, d: joined, clipPath: `url(#${clipId(muscle)})` })
        }
      }
    } else if (level(part) > 0) trained.push({ muscle: part, d: joined })
    else untrained.push(joined)
  }

  const delts = DELTS.filter((muscle) => level(muscle) > 0)
  return (
    <>
      {delts.length > 0 && <DeltClips muscles={delts} clipId={clipId} />}
      <path d={bodyPaths.join('')} style={{ fill: UNSHADED.body }} />
      <path d={untrained.join('')} style={{ fill: 'var(--heat-0)' }} />
      {trained.map(({ muscle, d, clipPath }) => (
        <path
          key={muscle}
          d={d}
          clipPath={clipPath}
          data-muscle={muscle}
          data-heat={level(muscle)}
          style={{ fill: `var(--heat-${level(muscle)})` }}
        />
      ))}
    </>
  )
}
