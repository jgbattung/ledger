import { useEffect, useState } from 'react'
import { now } from '@/db/ids'
import { workouts } from '@/db/repos'
import type { WorkoutSession } from '@/db/repos'

export type FinishedSessions = { sessions: WorkoutSession[]; now: number }

/**
 * Every finished workout, read once on mount, with the time of the read; `null`
 * while loading. Never cached, so edits, restores and erases show.
 */
export function useFinishedSessions(): FinishedSessions | null {
  const [data, setData] = useState<FinishedSessions | null>(null)
  useEffect(() => {
    let cancelled = false
    void workouts.finishedSessions().then((sessions) => {
      if (!cancelled) setData({ sessions, now: now() })
    })
    return () => {
      cancelled = true
    }
  }, [])
  return data
}
