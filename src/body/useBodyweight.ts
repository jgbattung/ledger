import { useEffect, useState } from 'react'
import { bodyMetrics } from '@/db/repos'
import type { BodyMetric } from '@/db/types'

/** The live bodyweight entries, oldest first; `null` while loading. */
export function useBodyweight(): BodyMetric[] | null {
  const [rows, setRows] = useState<BodyMetric[] | null>(null)
  useEffect(() => bodyMetrics.watchBodyweight(setRows), [])
  return rows
}
