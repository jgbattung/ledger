import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseBackup, serializeBackup } from '@/db/backup/backupFile'
import { db } from '@/db/ledger'
import { customExercises, dataTransfer, settings } from '@/db/repos'
import { resetDb, STORED_ROWS } from '@/db/test-utils'
import type { BaseRecord, Photo } from '@/db/types'

const base = { createdAt: 1, updatedAt: 2, deletedAt: null }

describe('backup file', () => {
  beforeEach(async () => {
    await resetDb()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('holds every row of every user table as stored but no local revision or sync position, dated with this export', async () => {
    for (const [name, rows] of Object.entries(STORED_ROWS)) {
      await db.table<BaseRecord>(name).bulkAdd(rows)
    }
    await settings.getOrInit()
    // Also leaves a syncState row behind, which must stay out of the file.
    await settings.update({
      unit: 'lb',
      backup: { lastExportAt: 1_000, reminderSnoozedUntil: 1_800_000_000_000 },
    })
    const sync = { autoSyncEnabled: true, lastSyncedAt: 2_000 }
    await db.settings.update('settings', {
      sync: { ...sync, lastPulledAt: { 'project.example.test/owner-id': 42 } },
    })
    const { device, ...storedSettings } = (await settings.get())!
    expect(device).toEqual({ generation: expect.any(String), revision: 1 })
    expect(await db.syncState.count()).toBeGreaterThan(0)

    const exportedAt = new Date(2026, 11, 25, 9, 30).getTime()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(exportedAt)
    const file = await serializeBackup(await dataTransfer.exportSnapshot())

    expect(JSON.parse(await file.text())).toEqual({
      format: 'ledger-backup',
      schemaVersion: db.verno,
      exportedAt,
      appName: 'Ledger',
      tables: {
        ...STORED_ROWS,
        settings: [
          {
            ...storedSettings,
            sync: { ...sync, lastPulledAt: {} },
            backup: { lastExportAt: exportedAt, reminderSnoozedUntil: 1_800_000_000_000 },
          },
        ],
      },
    })
  })

  it('gives back a photo and its thumbnail byte for byte with their types', async () => {
    // Every byte value once, so any text round trip would corrupt it.
    const image = Uint8Array.from({ length: 256 }, (_, i) => i)
    const thumbnail = Uint8Array.from([0, 255, 128, 10])
    const photo: Photo = {
      ...base,
      id: 'ph1',
      pose: 'front',
      takenAt: 5,
      blob: new Blob([image], { type: 'image/jpeg' }),
      thumbnailBlob: new Blob([thumbnail], { type: 'image/webp' }),
    }

    const { device: _device, ...exportedSettings } = await settings.getOrInit()
    const file = await serializeBackup({
      schemaVersion: 1,
      exportedAt: 1,
      tables: { photos: [photo], settings: [exportedSettings] },
    })
    const { tables } = parseBackup(await file.text(), {
      schemaVersion: 1,
      tableNames: ['photos', 'settings'],
    })
    const { blob, thumbnailBlob } = tables.photos[0] as Photo
    const restored = [blob, thumbnailBlob!]

    expect(restored.map(({ type }) => type)).toEqual(['image/jpeg', 'image/webp'])
    const bytes = await Promise.all(restored.map((image) => image.arrayBuffer()))
    expect(bytes.map((buffer) => [...new Uint8Array(buffer)])).toEqual([[...image], [...thumbnail]])
  })

  it('restores a Unilateral exercise with its setting from a file this app made', async () => {
    await settings.getOrInit()
    const { id } = await customExercises.create({
      name: 'One-Arm Pulldown',
      primaryMuscles: ['lats'],
      secondaryMuscles: [],
      unilateral: true,
    })
    const file = await serializeBackup(await dataTransfer.exportSnapshot())
    await db.customExercises.clear()

    const restore = async () => {
      const snapshot = parseBackup(await file.text(), dataTransfer.schema())
      await dataTransfer.restoreSnapshot(snapshot, (await dataTransfer.exportSnapshot()).state)
      return (await customExercises.get(id))?.unilateral
    }
    await expect(restore()).resolves.toBe(true)
  })
})
