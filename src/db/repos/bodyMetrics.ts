import { liveQuery } from 'dexie'
import { db } from '@/db/ledger'
import { createRepo } from '@/db/repos/base'
import type { BodyMetric } from '@/db/types'

/** Live bodyweight rows, oldest first. */
async function listBodyweight(): Promise<BodyMetric[]> {
  const rows = await db.bodyMetrics
    .filter((row) => row.type === 'bodyweight' && row.deletedAt == null)
    .toArray()
  return rows.sort((a, b) => a.measuredAt - b.measuredAt || a.createdAt - b.createdAt)
}

export const bodyMetrics = {
  ...createRepo<BodyMetric>(db.bodyMetrics, 'bodyMetrics'),
  listBodyweight,

  /** Calls back now and after every change. Returns the unsubscribe function. */
  watchBodyweight(onRows: (rows: BodyMetric[]) => void): () => void {
    const subscription = liveQuery(() => listBodyweight()).subscribe({ next: onRows })
    return () => subscription.unsubscribe()
  },
}
