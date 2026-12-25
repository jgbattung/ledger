import { differenceInCalendarDays } from 'date-fns'
import { now } from '@/db/ids'

/** Formats a total-seconds value as `m:ss` (180 -> "3:00"). */
export function formatSeconds(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** Formats elapsed milliseconds as `h:mm:ss` (872000 -> "0:14:32"). */
export function formatClock(elapsedMs: number): string {
  const total = Math.max(0, Math.floor(elapsedMs / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/** Age in local calendar days; a date ahead of the clock reads "Today". */
export function relativeDay(timestamp: number): string {
  const days = differenceInCalendarDays(now(), timestamp)
  if (days <= 0) return 'Today'
  return days === 1 ? 'Yesterday' : `${days} days ago`
}
