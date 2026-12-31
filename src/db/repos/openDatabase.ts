import { db, NATIVE_VERSION } from '@/db/ledger'

export async function openDatabase(): Promise<void> {
  const installed = (await indexedDB.databases()).find(({ name }) => name === db.name)
  if (installed && installed.version !== NATIVE_VERSION) {
    throw new Error(`Unsupported database version ${installed.version}, expected ${NATIVE_VERSION}`)
  }

  // A missing database is created by the same pinned open as a compatible one.
  await db.open()
}
