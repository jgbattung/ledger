import { useEffect, useState } from 'react'
import { now } from '@/db/ids'

/**
 * Keeps the entries of the last `days` days current. `inRange` is oldest first.
 */
export function useRangeRefresh(inRange: { measuredAt: number }[], days: number) {
  // Time passing writes nothing, so render again when the oldest entry leaves the range
  // (the cutoff is inclusive), and when the app is shown again, as timers stop in sleep.
  const [, refresh] = useState(0)
  const leavesAt = inRange.length && days !== Infinity ? inRange[0].measuredAt + days * 86_400_000 + 1 : null
  useEffect(() => {
    const render = () => refresh((count) => count + 1)
    const onVisible = () => {
      if (document.visibilityState === 'visible') render()
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = () => {
      if (leavesAt === null) return
      // A longer delay than this fires at once.
      timer = setTimeout(
        () => (now() >= leavesAt ? render() : wait()),
        Math.min(leavesAt - now(), 2_147_483_647),
      )
    }
    wait()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [leavesAt])
}
