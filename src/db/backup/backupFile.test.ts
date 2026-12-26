import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BackupFileError, parseBackup, serializeBackup } from '@/db/backup/backupFile'
import { db } from '@/db/ledger'
import { dataTransfer, settings } from '@/db/repos'
import { resetDb, STORED_ROWS } from '@/db/test-utils'
import type { BaseRecord, Photo } from '@/db/types'

const base = { createdAt: 1, updatedAt: 2, deletedAt: null }
const SETTINGS_ROW = { ...base, id: 'settings', backup: {}, sync: {} }

describe('backup file', () => {
  beforeEach(async () => {
    await resetDb()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('holds every row of every user table as stored, dated with this export', async () => {
    for (const [name, rows] of Object.entries(STORED_ROWS)) {
      await db.table<BaseRecord>(name).bulkAdd(rows)
    }
    await settings.getOrInit()
    // Also leaves a syncState row behind, which must stay out of the file.
    await settings.update({
      unit: 'lb',
      backup: { lastExportAt: 1_000, reminderSnoozedUntil: 1_800_000_000_000 },
    })
    const storedSettings = await settings.get()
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

    const file = await serializeBackup({
      schemaVersion: 1,
      exportedAt: 1,
      tables: { photos: [photo], settings: [SETTINGS_ROW] },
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

  const NOT_A_BACKUP = "This file isn't a Ledger backup."
  const OTHER_VERSION = "This backup is from a different version of Ledger and can't be restored."
  const DAMAGED = "This backup is damaged and can't be restored."
  const VALID = {
    format: 'ledger-backup',
    schemaVersion: 1,
    exportedAt: 1,
    tables: { photos: [{ ...base, id: 'ph1' }], settings: [SETTINGS_ROW] },
  }
  const withTables = (tables: object) =>
    JSON.stringify({ ...VALID, tables: { ...VALID.tables, ...tables } })

  it.each([
    ['text that is not JSON', 'not a backup', NOT_A_BACKUP],
    ['JSON that is not an object', 'null', NOT_A_BACKUP],
    ['another format', JSON.stringify({ ...VALID, format: 'other' }), NOT_A_BACKUP],
    ['an older schema version', JSON.stringify({ ...VALID, schemaVersion: 0 }), OTHER_VERSION],
    ['a newer schema version', JSON.stringify({ ...VALID, schemaVersion: 2 }), OTHER_VERSION],
    ['an export date that is not a number', JSON.stringify({ ...VALID, exportedAt: '1' }), DAMAGED],
    ['an export date out of range', JSON.stringify({ ...VALID, exportedAt: 1e20 }), DAMAGED],
    ['no tables', JSON.stringify({ ...VALID, tables: undefined }), DAMAGED],
    ['a missing table', withTables({ photos: undefined }), DAMAGED],
    ['a table that is not an array', withTables({ photos: {} }), DAMAGED],
    ['a row that is not an object', withTables({ photos: [null] }), DAMAGED],
    ['a row without an id', withTables({ photos: [base] }), DAMAGED],
    ['a row with a numeric id', withTables({ photos: [{ ...base, id: 1 }] }), DAMAGED],
    ['no settings row', withTables({ settings: [] }), DAMAGED],
    [
      'two settings rows',
      withTables({ settings: [SETTINGS_ROW, { ...SETTINGS_ROW, id: 'other' }] }),
      DAMAGED,
    ],
    [
      'a settings row with another id',
      withTables({ settings: [{ ...SETTINGS_ROW, id: 'other' }] }),
      DAMAGED,
    ],
    [
      'settings without backup',
      withTables({ settings: [{ ...SETTINGS_ROW, backup: undefined }] }),
      DAMAGED,
    ],
    [
      'settings without sync',
      withTables({ settings: [{ ...SETTINGS_ROW, sync: undefined }] }),
      DAMAGED,
    ],
    [
      'a photo that cannot be decoded',
      withTables({ photos: [{ ...base, id: 'ph1', blob: { $blob: { type: 'image/jpeg', base64: '*' } } }] }),
      DAMAGED,
    ],
  ])('rejects %s with the message for its kind', (_kind, text, message) => {
    const parse = (contents: string) =>
      parseBackup(contents, { schemaVersion: 1, tableNames: ['photos', 'settings'] })

    // The file each case breaks is itself accepted.
    expect(parse(JSON.stringify(VALID)).tables).toEqual(VALID.tables)
    expect(() => parse(text)).toThrow(new BackupFileError(message))
    expect(() => parse(text)).toThrow(BackupFileError)
  })
})
