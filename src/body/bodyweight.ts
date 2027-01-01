import { format } from 'date-fns'
import type { Unit } from '@/db/types'
import { fromDisplay, unitLabel } from '@/workouts/units'

/** Accepted weights, as typed in the current unit. */
const LIMITS: Record<Unit, [number, number]> = { kg: [20, 300], lb: [45, 660] }

const YEAR_MS = 365 * 86_400_000

/** Typed weight text to kg, or the message to show. */
export function parseWeight(text: string, unit: Unit): { kg: number } | { error: string } {
  const trimmed = text.trim()
  const [lo, hi] = LIMITS[unit]
  const value = /^(\d+(\.\d*)?|\.\d+)$/.test(trimmed) ? Number(trimmed) : NaN
  return value >= lo && value <= hi
    ? { kg: fromDisplay(value, unit) }
    : { error: `Enter a weight from ${lo} to ${hi} ${unitLabel(unit)}.` }
}

export const INVALID_TIME = 'Choose a valid date and time.'
const FUTURE_TIME = 'Choose a time that has already passed.'

/**
 * Local date and time input texts to epoch ms, or the message to show. A time
 * before 1970 is refused: the backup validator takes no negative number.
 */
export function parseWhen(date: string, time: string, now: number): { at: number } | { error: string } {
  const at = date && time ? new Date(`${date}T${time}`).getTime() : NaN
  if (!(at >= 0)) return { error: INVALID_TIME }
  return at > now ? { error: FUTURE_TIME } : { at }
}

/** Epoch ms to the texts of the date and time inputs, to the minute. */
export function inputTexts(at: number): { date: string; time: string } {
  return { date: format(at, 'yyyy-MM-dd'), time: format(at, 'HH:mm') }
}

/** "Fri 1 Jan", with the year when a year old, or in the All range when from another year. */
export function entryDate(at: number, now: number, allRange = false): string {
  const withYear = now - at > YEAR_MS || (allRange && new Date(at).getFullYear() !== new Date(now).getFullYear())
  return format(at, withYear ? 'EEE d MMM yyyy' : 'EEE d MMM')
}

/** "7:10 AM". */
export const entryTime = (at: number) => format(at, 'h:mm a')
