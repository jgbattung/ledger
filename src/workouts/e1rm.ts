import type { Set as SetRecord, Unit } from '@/db/types'
import { toDisplay } from '@/workouts/units'

/**
 * LG-051 / ANA-9: RIR-adjusted Epley, in kg. The only derived max in the app
 * (ANA-0); records and the rep-max grid never use it. Null when the set has
 * no meaningful estimate: RIR 6+, bodyweight (0 kg), no reps, or
 * reps + RIR above 12. Rounded to 1e-6 kg so mathematically equal estimates
 * compare equal for every consumer (floating-point products differ in the
 * last bit).
 */
export function e1rm(set: Pick<SetRecord, 'weight' | 'reps' | 'rir' | 'rirIsPlus'>): number | null {
  if (set.rirIsPlus || set.weight <= 0 || set.reps < 1) return null
  const effectiveReps = set.reps + set.rir
  if (effectiveReps > 12) return null
  return Math.round(set.weight * (1 + effectiveReps / 30) * 1e6) / 1e6
}

/** One decimal in the display unit, without the unit label. */
export function formatE1rm(kg: number, unit: Unit): string {
  return toDisplay(kg, unit).toFixed(1)
}
