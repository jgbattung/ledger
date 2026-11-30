import { describe, expect, it } from 'vitest'
import { formatWeight, fromDisplay } from '@/workouts/units'
import { warmupRamp } from '@/workouts/warmups'

const weights = (ramp: { weight: number }[]) => ramp.map((step) => step.weight)

describe('warmupRamp (PRD 6.1, LG-019)', () => {
  it('WARM-2: set 1 at 100 kg with 3 warm-ups ramps 50 / 70 / 85', () => {
    expect(weights(warmupRamp(100, 3, 'kg'))).toEqual([50, 70, 85])
  })

  it('uses the 6.1 percentages for N=1..4 and a linear 40%-85% ramp from N=5, rounded to 2.5', () => {
    expect(weights(warmupRamp(100, 1, 'kg'))).toEqual([60])
    expect(weights(warmupRamp(100, 2, 'kg'))).toEqual([50, 75])
    expect(weights(warmupRamp(100, 4, 'kg'))).toEqual([40, 55, 70, 85])
    // 120 x [40, 51.25, 62.5, 73.75, 85]% = 48, 61.5, 75, 88.5, 102 -> nearest 2.5.
    expect(weights(warmupRamp(120, 5, 'kg'))).toEqual([47.5, 62.5, 75, 87.5, 102.5])
  })

  it('WARM-5: rounds in the display unit, so lb warm-ups show as .0 or .5 lb', () => {
    // 225 lb x 50/70/85% = 112.5, 157.5, 191.25 -> 192.5 lb.
    const ramp = warmupRamp(fromDisplay(225, 'lb'), 3, 'lb')
    expect(ramp.map((step) => formatWeight(step.weight, 'lb'))).toEqual(['112.5', '157.5', '192.5'])
  })
})
