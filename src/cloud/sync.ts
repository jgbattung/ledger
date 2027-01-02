import type { SupabaseClient } from '@supabase/supabase-js'
import type { CloudConfig } from './readCloudConfig'
import { begin, store } from '@/db/repos/syncData'
import { SyncStopped, type SyncStopReason } from '@/db/sync/merge'
import type { StoredRecord, Upload } from '@/db/sync/records'

/**
 * One sync: download, merge and store, upload, until nothing is waiting. Never
 * log a record, a token or an email.
 */

export type SyncRemote = {
  /** Which account the download position belongs to. */
  account: string
  /** The stored records after this position, oldest first. */
  pull: (after: number) => Promise<StoredRecord[]>
  /** Returns the stored version of every record it did not write. */
  push: (records: Upload[]) => Promise<StoredRecord[]>
}

export type SyncOutcome = 'done' | 'waiting' | SyncStopReason

const MAX_ROUNDS = 5
const PAGE_SIZE = 1000

async function rounds(remote: SyncRemote): Promise<SyncOutcome> {
  const run = await begin(remote.account)
  let position = run.position
  let returned: StoredRecord[] = []
  for (let round = 1; ; round++) {
    const downloaded: StoredRecord[] = []
    for (let page = await remote.pull(position); page.length > 0; ) {
      downloaded.push(...page)
      position = page[page.length - 1].seq
      page = await remote.pull(position)
    }
    // A returned version is stored only with a fresh download: alone it can be
    // half of another device's change, and a repair would then delete real data.
    const batches = await store(run, [...returned, ...downloaded], position)
    if (batches.length === 0) return 'done'
    if (round === MAX_ROUNDS) return 'waiting'
    returned = []
    for (const batch of batches) returned.push(...(await remote.push(batch)))
  }
}

/** One at a time across tabs. Request and database errors reject. */
export function runSync(remote: SyncRemote): Promise<SyncOutcome> {
  return navigator.locks.request('ledger-sync', async () => {
    try {
      return await rounds(remote)
    } catch (error) {
      if (error instanceof SyncStopped) return error.reason
      throw error
    }
  })
}

/** The operation and the code only: a server message can quote a record. */
const failed = (operation: string, code: string) =>
  new Error(`The sync ${operation} failed (${code || 'no code'})`)

export function createSyncRemote(client: SupabaseClient, config: CloudConfig): SyncRemote {
  return {
    account: `${new URL(config.url).host}/${config.ownerId}`,
    async pull(after) {
      const { data, error } = await client
        .from('sync_records')
        .select('table_name, schema_version, data, seq')
        .gt('seq', after)
        .order('seq')
        .limit(PAGE_SIZE)
      if (error) throw failed('download', error.code)
      return data as StoredRecord[]
    },
    async push(records) {
      const { data, error } = await client.rpc('push_records', { records })
      if (error) throw failed('upload', error.code)
      return data as StoredRecord[]
    },
  }
}
