import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeBlob, serializeBackup } from '@/db/backup/backupFile'
import { db } from '@/db/ledger'
import { dataTransfer, settings } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { BaseRecord, Photo } from '@/db/types'

const base = { createdAt: 1, updatedAt: 2, deletedAt: null }
const ref = { source: 'db', exerciseId: 'bench-press' }

/**
 * Rows for every user table except settings, in key order. The photo has no
 * image: fake-indexeddb cannot store a Blob (the offline e2e spec covers that).
 */
const ROWS = {
  customExercises: [
    { ...base, id: 'c1', name: 'SSB Squat', primaryMuscles: ['quads'], secondaryMuscles: [] },
    { ...base, id: 'c2', name: 'Old Move', primaryMuscles: ['chest'], secondaryMuscles: [], deletedAt: 3 },
  ],
  exerciseMeta: [{ ...base, ...ref, id: 'm1', isFavorite: true }],
  programs: [{ ...base, id: 'p1', name: 'PPL', isActive: true, isArchived: false, currentDayIndex: 0, currentCycleIndex: 0 }],
  programDays: [{ ...base, id: 'd1', programId: 'p1', orderIndex: 0, name: 'Push' }],
  programExercises: [{ ...base, id: 'pe1', programDayId: 'd1', orderIndex: 0, exerciseRef: ref }],
  workouts: [
    { ...base, id: 'w1', name: 'Push', startedAt: 10, finishedAt: 20, status: 'finished' },
    { ...base, id: 'w2', name: 'Pull', startedAt: 30, status: 'in_progress', pausedAt: null },
  ],
  workoutExercises: [{ ...base, id: 'we1', workoutId: 'w2', orderIndex: 0, exerciseRef: ref }],
  sets: [{ ...base, id: 's1', workoutExerciseId: 'we1', orderIndex: 0, type: 'working', weight: 61.23496995, reps: 8, rir: 0, rirIsPlus: false }],
  bodyMetrics: [{ ...base, id: 'b1', type: 'bodyweight', value: 80.5, measuredAt: 5 }],
  photos: [{ ...base, id: 'ph1', pose: 'front', takenAt: 5 }],
}

describe('backup file', () => {
  beforeEach(async () => {
    await resetDb()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('holds every row of every user table as stored, dated with this export', async () => {
    for (const [name, rows] of Object.entries(ROWS)) {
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
        ...ROWS,
        settings: [
          {
            ...storedSettings,
            backup: { lastExportAt: exportedAt, reminderSnoozedUntil: 1_800_000_000_000 },
          },
        ],
      },
    })
  })

  it('restores a photo and its thumbnail byte for byte with their types', async () => {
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

    const file = await serializeBackup({ schemaVersion: 1, exportedAt: 1, tables: { photos: [photo] } })
    const [row] = JSON.parse(await file.text()).tables.photos
    const restored = [decodeBlob(row.blob), decodeBlob(row.thumbnailBlob)]

    expect(restored.map((blob) => blob.type)).toEqual(['image/jpeg', 'image/webp'])
    const bytes = await Promise.all(restored.map((blob) => blob.arrayBuffer()))
    expect(bytes.map((buffer) => [...new Uint8Array(buffer)])).toEqual([[...image], [...thumbnail]])
  })
})
