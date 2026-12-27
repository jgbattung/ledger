import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MuscleMap } from './MuscleMap'
import { ALL_MUSCLES } from '@/components/library/muscleGroups'
import { heatLevels, type MuscleLevels } from '@/workouts/summary'

/** The heat step of every muscle, read from its regions (all of them must agree). */
function drawnHeat(levels: MuscleLevels) {
  const { container } = render(<MuscleMap levels={levels} />)
  return Object.fromEntries(
    ALL_MUSCLES.map((muscle) => {
      const regions = [...container.querySelectorAll(`[data-muscle="${muscle}"]`)]
      expect(regions.length, muscle).toBeGreaterThan(0)
      const steps = new Set(regions.map((region) => region.getAttribute('data-heat')))
      expect(steps.size, muscle).toBe(1)
      return [muscle, [...steps][0]]
    }),
  )
}

const heatOf = (expected: Record<string, string>) =>
  Object.fromEntries(ALL_MUSCLES.map((muscle) => [muscle, expected[muscle] ?? '0']))

describe('MuscleMap', () => {
  it('shades each muscle by its working sets: 1-3, 4-6, 7+, and unworked muscles at 0', () => {
    const levels = heatLevels({ chest: 6, 'side delts': 3, triceps: 7, biceps: 1, quads: 4 })
    expect(drawnHeat(levels)).toEqual(
      heatOf({ chest: '2', 'side delts': '1', triceps: '3', biceps: '1', quads: '2' }),
    )
  })

  it('colours only leg regions for legs-only levels', () => {
    expect(drawnHeat({ quads: 2, hamstrings: 1, glutes: 3, calves: 1 })).toEqual(
      heatOf({ quads: '2', hamstrings: '1', glutes: '3', calves: '1' }),
    )
  })
})
