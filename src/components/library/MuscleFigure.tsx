import { MUSCLE_CROP, MUSCLE_VIEW, type BodyHalf, type BodyView } from './muscleGroups'
import { BODY } from './bodyPaths'
import { BodyRegions } from './BodyRegions'
import type { Muscle } from '@/exercises/types'

/**
 * Body figure for one muscle (design-system 13f): the front or back view of the
 * anatomical body, cropped to its upper or lower half. The highlighted muscles
 * are filled with `primary`; nothing is stroked. Token colours only, so both
 * themes work. Decorative: the tile label carries the muscle's name.
 */

/** viewBox of each crop, `left` measured from the view's own left offset. */
const CROP_BOX: Record<BodyHalf, { left: number; rest: string }> = {
  upper: { left: 44, rest: '90 640 700' },
  lower: { left: 154, rest: '590 416 750' },
}

export function MuscleFigure({
  highlight,
  crop,
  view: viewProp,
  className,
}: {
  highlight: Muscle[]
  /** Defaults to the half the first highlighted muscle belongs to. */
  crop?: BodyHalf
  /** Defaults to the view that draws the first highlighted muscle. Pass it
   * when nothing is highlighted but the figure still stands for a muscle. */
  view?: BodyView
  className?: string
}) {
  const half = crop ?? (highlight[0] ? MUSCLE_CROP[highlight[0]] : 'upper')
  const view: BodyView = viewProp ?? (highlight[0] ? MUSCLE_VIEW[highlight[0]] : 'front')

  return (
    <svg
      viewBox={`${BODY[view].x + CROP_BOX[half].left} ${CROP_BOX[half].rest}`}
      aria-hidden="true"
      focusable="false"
      className={className}
      data-view={view}
      data-crop={half}
    >
      <BodyRegions
        view={view}
        crop={half}
        muscleProps={(muscle) => {
          const hit = highlight.includes(muscle)
          return {
            style: { fill: hit ? 'var(--primary)' : 'var(--heat-0)' },
            'data-highlighted': String(hit),
          }
        }}
      />
    </svg>
  )
}
