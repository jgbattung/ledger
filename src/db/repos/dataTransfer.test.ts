import { beforeEach, describe, expect, it } from 'vitest'
import { parseBackup, serializeBackup } from '@/db/backup/backupFile'
import { db } from '@/db/ledger'
import { dataTransfer, settings, WorkoutInProgressError, type BackupSnapshot } from '@/db/repos'
import { resetDb, STORED_ROWS } from '@/db/test-utils'
import type { BaseRecord, Program, Settings } from '@/db/types'

/** Every row of every table, the outbox included. */
async function readDatabase() {
  const entries = await Promise.all(
    db.tables.map(async (table) => [table.name, await table.toArray()] as const),
  )
  return Object.fromEntries(entries)
}

async function fillDatabase() {
  for (const [name, rows] of Object.entries(STORED_ROWS)) {
    await db.table<BaseRecord>(name).bulkAdd(rows)
  }
  await settings.getOrInit()
}

/** Other data than the backup's, with an outbox and sync history of its own. */
async function useAsDifferentDevice() {
  await resetDb()
  await settings.getOrInit()
  await settings.update({ sync: { autoSyncEnabled: false, lastPulledAt: { sets: 9 } } })
  await db.programs.add({ ...(STORED_ROWS.programs[0] as Program), id: 'other', name: 'Other' })
  await db.syncState.add({ table: 'programs', recordId: 'other', dirtyAt: 1 })
}

describe('dataTransfer.restoreSnapshot', () => {
  let snapshot: BackupSnapshot

  beforeEach(async () => {
    await resetDb()
    await fillDatabase()
    await settings.update({
      unit: 'lb',
      theme: 'dark',
      dashboardWidgets: [
        { type: 'records' },
        { type: 'exercise', exerciseRef: { source: 'custom', exerciseId: 'c1' } },
      ],
      dashboardCustomizedAt: 5,
      sync: { autoSyncEnabled: true, lastSyncedAt: 7, lastPulledAt: { programs: 8 } },
    })
    snapshot = await dataTransfer.exportSnapshot()
  })

  it('brings every row back from a backup file after a wipe', async () => {
    const file = await serializeBackup(snapshot)
    // As the app does once the file is saved.
    await settings.update({ backup: { lastExportAt: snapshot.exportedAt } })
    const { syncState: _outbox, settings: savedSettings, ...saved } = await readDatabase()
    await resetDb()

    await dataTransfer.restoreSnapshot(parseBackup(await file.text(), dataTransfer.schema()))

    const { syncState: _newOutbox, settings: restoredSettings, ...restored } = await readDatabase()
    expect(restored).toEqual(saved)
    const [row] = savedSettings as Settings[]
    expect(restoredSettings).toEqual([
      { ...row, updatedAt: expect.any(Number), sync: { ...row.sync, lastPulledAt: {} } },
    ])
  })

  it('leaves every table and the outbox as they were when a write fails partway', async () => {
    await useAsDifferentDevice()
    const before = await readDatabase()
    const [workout] = snapshot.tables.workouts

    await expect(
      dataTransfer.restoreSnapshot({
        ...snapshot,
        tables: { ...snapshot.tables, workouts: [workout, workout] },
      }),
    ).rejects.toThrow()

    expect(await readDatabase()).toEqual(before)
  })

  it('marks exactly the restored records dirty and forgets earlier pulls', async () => {
    await useAsDifferentDevice()

    await dataTransfer.restoreSnapshot(snapshot)

    const outbox = await db.syncState.toArray()
    const expected = Object.entries({ ...STORED_ROWS, settings: [{ id: 'settings' }] }).flatMap(
      ([table, rows]) => rows.map(({ id }) => `${table}/${id}`),
    )
    expect(outbox.map(({ table, recordId }) => `${table}/${recordId}`).sort()).toEqual(
      expected.sort(),
    )
    expect((await settings.get())?.sync).toEqual({
      autoSyncEnabled: true,
      lastSyncedAt: 7,
      lastPulledAt: {},
    })
  })

  it('refuses to replace anything while a workout is in progress', async () => {
    // The filled database has one in progress.
    await db.programs.update('p1', { name: 'Renamed' })
    const before = await readDatabase()

    await expect(dataTransfer.restoreSnapshot(snapshot)).rejects.toThrow(WorkoutInProgressError)

    expect(await readDatabase()).toEqual(before)
  })
})
