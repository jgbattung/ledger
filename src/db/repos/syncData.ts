import { db } from '@/db/ledger'
import { newId, now } from '@/db/ids'
import { isCustomized } from '@/db/repos/settings'
import { SETTINGS_ID } from '@/db/repos/settingsRow'
import { ensureSettingsRow } from '@/db/repos/syncState'
import { workouts } from '@/db/repos/workouts'
import { batches } from '@/db/sync/batches'
import { merge, SyncStopped } from '@/db/sync/merge'
import {
  isWaiting,
  markKey,
  SYNCED_TABLES,
  type Mark,
  type StoredRecord,
  type SyncedTables,
  type Upload,
} from '@/db/sync/records'
import type { Settings } from '@/db/types'

/**
 * What sync reads and writes. Not exported from the repo index, so that startup
 * does not load the sync modules. Each function is one transaction and awaits
 * only Dexie, so the checks, repairs and position cannot come apart.
 */

export type SyncRun = {
  account: string
  generation: string
  /** The server position this device has downloaded up to. */
  position: number
}

const scope = () => [...SYNCED_TABLES.map((table) => db.table(table)), db.syncState]

async function stopIfWorkoutOpen() {
  if (await workouts.getInProgress()) throw new SyncStopped('workout-open')
}

const readMarks = async () =>
  new Map(
    (await db.syncState.toArray()).map((row) => [markKey(row.table, row.recordId), row]),
  )

/**
 * A first sync with an account uploads everything. Default settings are dated
 * 0, so any version the account has is later.
 */
async function markForFirstRun(settingsRow: Settings): Promise<Settings> {
  const marks = await readMarks()
  const dirtyAt = now()
  for (const table of SYNCED_TABLES) {
    const ids = (await db.table(table).toCollection().primaryKeys()) as string[]
    await db.syncState.bulkPut(
      ids.flatMap((recordId) => {
        const mark = marks.get(markKey(table, recordId))
        const editedAt = mark?.editedAt
        if (isWaiting(mark)) return []
        return {
          table,
          recordId,
          dirtyAt,
          state: 'yields' as const,
          ...(editedAt !== undefined && { editedAt }),
        }
      }),
    )
  }
  if (isCustomized(settingsRow)) return settingsRow
  await db.syncState.put({ table: 'settings', recordId: SETTINGS_ID, dirtyAt, state: 'yields' })
  return { ...settingsRow, updatedAt: 0 }
}

export function begin(account: string): Promise<SyncRun> {
  return db.transaction('rw', scope(), async () => {
    await stopIfWorkoutOpen()
    let row = await ensureSettingsRow()
    const device = row.device ?? { generation: newId(), revision: 0 }
    row = { ...row, device }
    const position = row.sync.lastPulledAt[account]
    if (position === undefined) row = await markForFirstRun(row)
    await db.settings.put(row)
    return { account, generation: device.generation, position: position ?? 0 }
  })
}

/** Merges into the tables and marks, and returns the batches still to upload. */
async function mergeAndStore(records: StoredRecord[]): Promise<Upload[][]> {
  const stored = (await db.syncState.toArray()).filter((row) => row.table !== 'photos')
  const marks = new Map<string, Mark>(
    stored.map(({ table, recordId, dirtyAt: _dirtyAt, ...mark }) => [
      markKey(table, recordId),
      mark,
    ]),
  )
  if (records.length === 0 && ![...marks.values()].some(isWaiting)) return []

  const tables = Object.fromEntries(
    await Promise.all(
      SYNCED_TABLES.map(async (table) => [table, await db.table(table).toArray()]),
    ),
  ) as SyncedTables
  const merged = merge(tables, marks, records, db.verno)

  for (const table of SYNCED_TABLES) {
    await db.table(table).bulkPut(
      merged.changed.filter((change) => change.table === table).map((change) => change.row),
    )
  }
  await db.syncState.bulkDelete(
    stored
      .filter((row) => !merged.marks.has(markKey(row.table, row.recordId)))
      .map((row): [string, string] => [row.table, row.recordId]),
  )
  const dirtyAt = now()
  await db.syncState.bulkPut(
    [...merged.marks].flatMap(([key, mark]) => {
      const before = marks.get(key)
      if (before && before.state === mark.state && before.editedAt === mark.editedAt) return []
      const [table, recordId] = key.split('/')
      return { table, recordId, dirtyAt, ...mark }
    }),
  )
  return batches(merged.tables, merged.marks, db.verno)
}

export function store(
  run: SyncRun,
  records: StoredRecord[],
  position: number,
): Promise<Upload[][]> {
  return db.transaction('rw', scope(), async () => {
    await stopIfWorkoutOpen()
    const device = (await db.settings.get(SETTINGS_ID))?.device
    // An erase or a restore since `begin`.
    if (device?.generation !== run.generation) throw new SyncStopped('replaced')

    const uploads = await mergeAndStore(records)

    // Bookkeeping, not an edit: no `updatedAt`, mark or revision. Only this
    // account's position is kept, so returning to another one starts over.
    const row = (await db.settings.get(SETTINGS_ID))!
    await db.settings.put({
      ...row,
      sync: {
        ...row.sync,
        lastPulledAt: { [run.account]: position },
        ...(uploads.length === 0 && { lastSyncedAt: now() }),
      },
    })
    return uploads
  })
}
