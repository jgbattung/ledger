import type { Muscle } from '@/exercises/types'
import type { WeeksWindow } from '@/workouts/analytics'

/** 4 weeks is the default and has no parameter. */
const weeksQuery = (weeks: WeeksWindow) => (weeks === 4 ? '' : `?weeks=${weeks}`)

/** Levels with its weekly window (LG-068). */
export const levelsPath = (weeks: WeeksWindow) => `/levels${weeksQuery(weeks)}`

/** One muscle's weekly volume (LG-068); spaces in its name become hyphens. */
export const musclePath = (muscle: Muscle, weeks: WeeksWindow) =>
  `/levels/muscles/${muscle.replaceAll(' ', '-')}${weeksQuery(weeks)}`

/** The workout summary page (LG-014). */
export const workoutPath = (id: string) => `/workouts/${id}`

/** The edit page of a finished workout (LG-015). */
export const workoutEditPath = (id: string) => `/workouts/${id}/edit`

/** The add-exercise picker of the edit page (LG-015). */
export const workoutEditAddPath = (id: string) => `/workouts/${id}/edit/add`

/** The share-image preview for a workout (LG-014). */
export const workoutSharePath = (id: string) => `/workouts/${id}/share`

/** The full-screen "program complete" page (LG-024). */
export const programCompletePath = (id: string) => `/programs/${id}/complete`

/** Every finished workout (LG-065), opened from the Workout tab. */
export const historyPath = '/history'
