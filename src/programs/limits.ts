/**
 * What the program editors accept, all inclusive. The backup validator refuses
 * anything outside, so a limit may be widened, but narrowing one would refuse
 * existing backups.
 */
export const TARGET_LIMITS = {
  sets: { min: 1, max: 20 },
  reps: { min: 1, max: 100 },
  rir: { min: 0, max: 5 },
  rest: { min: 15, max: 600 },
  warmups: { min: 0, max: 5 },
  cycles: { min: 1, max: 52 },
} as const
