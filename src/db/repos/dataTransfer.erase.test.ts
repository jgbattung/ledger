import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/ledger'
import { dataTransfer, settings } from '@/db/repos'
import { resetDb, STORED_ROWS } from '@/db/test-utils'
import type { BaseRecord } from '@/db/types'

/** The keys as they are on users' phones, so a renamed or dropped key fails here. */
const APP_KEYS = [
  'ledger-theme',
  'ledger-rest-timer',
  'ledger.pendingNotes',
  'ledger-share-template',
  'ledger-cloud-session',
  'ledger-cloud-connected',
  'ledger-cloud-sign-in',
]

/** Every row of every table, the outbox included. */
async function readDatabase() {
  const entries = await Promise.all(
    db.tables.map(async (table) => [table.name, await table.toArray()] as const),
  )
  return Object.fromEntries(entries)
}

const readAppKeys = () => APP_KEYS.map((key) => localStorage.getItem(key))

beforeEach(async () => {
  await resetDb()
  // The stored rows include a workout in progress.
  for (const [name, rows] of Object.entries(STORED_ROWS)) {
    await db.table<BaseRecord>(name).bulkAdd(rows)
  }
  // Creating the settings row also puts it in the outbox.
  await settings.getOrInit()
  for (const [name, rows] of Object.entries(await readDatabase())) {
    expect(rows, `${name} starts filled`).not.toEqual([])
  }

  localStorage.clear()
  for (const key of APP_KEYS) localStorage.setItem(key, `value of ${key}`)
  localStorage.setItem('unrelated', 'keep me')
})

afterEach(() => localStorage.clear())

describe('dataTransfer.eraseAll', () => {
  it("empties every table and removes only the app's localStorage keys, even during a workout", async () => {
    await dataTransfer.eraseAll()

    for (const [name, rows] of Object.entries(await readDatabase())) {
      expect(rows, name).toEqual([])
    }
    expect(readAppKeys()).toEqual(APP_KEYS.map(() => null))
    expect(localStorage.getItem('unrelated')).toBe('keep me')
  })

  it('keeps the cloud account locked until its keys are gone, so no other tab can store a session meanwhile', async () => {
    const erase = dataTransfer.eraseAll()
    // What the next holder of the lock finds, such as a sign-in in another tab.
    const found = await navigator.locks.request('ledger-cloud-account', async () => ({
      keys: readAppKeys(),
      database: await readDatabase(),
    }))
    await erase

    expect(found.keys).toEqual(APP_KEYS.map(() => null))
    for (const [name, rows] of Object.entries(found.database)) expect(rows, name).toEqual([])
  })

  it("rejects and keeps every table and the app's keys when a clear fails partway", async () => {
    const before = await readDatabase()
    const keysBefore = readAppKeys()
    // settings is cleared after all the workout and program tables.
    const failToDelete = () => {
      throw new Error('forced')
    }
    db.settings.hook('deleting', failToDelete)
    try {
      await expect(dataTransfer.eraseAll()).rejects.toThrow('forced')
    } finally {
      db.settings.hook('deleting').unsubscribe(failToDelete)
    }

    expect(await readDatabase()).toEqual(before)
    expect(readAppKeys()).toEqual(keysBefore)
  })
})
