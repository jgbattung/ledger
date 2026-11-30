import type { Set as SetRecord, TargetsSnapshot, Unit } from '@/db/types'
import { fromDisplay, toDisplay } from '@/workouts/units'

export const WARMUP_MAX = 5

/** The rest after the warm-up that leaves none unchecked, fixed (not a setting). */
export const WARMUP_LAST_REST_SECONDS = 60

const ROUND_STEP = 2.5

const SCHEME_PERCENTS: Record<number, number[]> = {
  1: [0.6],
  2: [0.5, 0.75],
  3: [0.5, 0.7, 0.85],
  4: [0.4, 0.55, 0.7, 0.85],
}

const SCHEME_REPS: Record<number, number[]> = {
  1: [5],
  2: [8, 5],
  3: [10, 5, 3],
  4: [10, 8, 5, 3],
  5: [10, 8, 6, 4, 3],
}

/** PRD 6.1 ramp: fractions of the first working weight; N>=5 is linear 40%-85%. */
export function warmupPercents(n: number): number[] {
  if (n <= 0) return []
  const scheme = SCHEME_PERCENTS[n]
  if (scheme) return scheme
  return Array.from({ length: n }, (_, i) => 0.4 + ((0.85 - 0.4) * i) / (n - 1))
}

export function warmupReps(n: number): number[] {
  if (n <= 0) return []
  const scheme = SCHEME_REPS[n]
  if (scheme) return scheme
  return Array.from({ length: n }, (_, i) => SCHEME_REPS[5][i] ?? 3)
}

/**
 * Warm-up weights and reps from set 1's stored kg weight. Rounded to the
 * nearest 2.5 in the display unit, stored back as kg at full precision.
 */
export function warmupRamp(
  firstWeightKg: number,
  n: number,
  unit: Unit,
): { weight: number; reps: number }[] {
  const shown = toDisplay(firstWeightKg, unit)
  const reps = warmupReps(n)
  return warmupPercents(n).map((pct, i) => ({
    weight: fromDisplay(Math.round((shown * pct) / ROUND_STEP) * ROUND_STEP, unit),
    reps: reps[i],
  }))
}

/** Program value, else the Settings default; clamped to 0..WARMUP_MAX. */
export function warmupCount(
  snapshot: Pick<TargetsSnapshot, 'warmupSetCount'> | undefined,
  settingsDefault: number,
): number {
  const count = snapshot?.warmupSetCount ?? settingsDefault
  return Math.min(WARMUP_MAX, Math.max(0, Math.round(count)))
}

/** Warm-up rows ready to insert, own orderIndex sequence 0..n-1. */
export function warmupSetFields(
  firstWeightKg: number,
  n: number,
  unit: Unit,
): Pick<SetRecord, 'orderIndex' | 'type' | 'weight' | 'reps' | 'rir' | 'rirIsPlus'>[] {
  return warmupRamp(firstWeightKg, n, unit).map((step, orderIndex) => ({
    orderIndex,
    type: 'warmup',
    weight: step.weight,
    reps: step.reps,
    rir: 0,
    rirIsPlus: false,
  }))
}
