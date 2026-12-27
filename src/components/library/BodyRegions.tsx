import { useId, type SVGProps } from 'react'
import { BODY, DELT_CLIPS, type BodyPart } from './bodyPaths'
import type { BodyHalf, BodyView } from './muscleGroups'
import type { Muscle } from '@/exercises/types'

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

export function BodyRegions({
  view,
  crop,
  muscleProps,
}: {
  view: BodyView
  crop?: BodyHalf
  /** Props for a muscle's <g>: its fill and data attributes. */
  muscleProps: (muscle: Muscle) => SVGProps<SVGGElement>
}) {
  // Every figure on a page needs its own clip ids.
  const id = useId()
  const clipId = (muscle: Muscle) => `${id}-${muscle.replace(' ', '-')}`
  const muscleGroup = (muscle: Muscle, d: string[], clipPath?: string) => (
    <g key={muscle} data-muscle={muscle} clipPath={clipPath} {...muscleProps(muscle)}>
      {paths(d)}
    </g>
  )

  return (
    <>
      <defs>
        {DELTS.map((muscle) => (
          <clipPath key={muscle} id={clipId(muscle)}>
            {DELT_CLIPS[muscle].map((points) => (
              <polygon key={points} points={points} />
            ))}
          </clipPath>
        ))}
      </defs>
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
