import { format } from 'date-fns'
import { APP_NAME } from '@/config/app'
import type { BackupSchema, BackupSnapshot } from '@/db/repos'
import type { BaseRecord, Workout } from '@/db/types'

export const BACKUP_FORMAT = 'ledger-backup'

export type EncodedBlob = { $blob: { type: string; base64: string } }

export async function encodeBlob(blob: Blob): Promise<EncodedBlob> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
  // The type comes from the Blob: an untyped one gets a made-up type in the URL.
  return { $blob: { type: blob.type, base64: dataUrl.slice(dataUrl.indexOf(',') + 1) } }
}

export function decodeBlob(encoded: EncodedBlob): Blob {
  const { type, base64 } = encoded.$blob
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  return new Blob([bytes], { type })
}

/** Records hold Blobs only at the top level, so there is no recursion. */
async function encodeRow(row: object): Promise<object> {
  const entries = await Promise.all(
    Object.entries(row).map(async ([key, value]) => [
      key,
      value instanceof Blob ? await encodeBlob(value) : value,
    ]),
  )
  return Object.fromEntries(entries)
}

/** The backup file. LG-058 restores this shape, so changing it needs approval. */
export async function serializeBackup(snapshot: BackupSnapshot): Promise<Blob> {
  const tables: Record<string, object[]> = {}
  for (const [name, rows] of Object.entries(snapshot.tables)) {
    tables[name] = await Promise.all(rows.map(encodeRow))
  }

  const file = {
    format: BACKUP_FORMAT,
    schemaVersion: snapshot.schemaVersion,
    exportedAt: snapshot.exportedAt,
    appName: APP_NAME,
    tables,
  }
  return new Blob([JSON.stringify(file)], { type: 'application/json' })
}

/** `ledger-backup-2026-12-25.json`, dated in local time. */
export function backupFilename(exportedAt: number): string {
  return `${APP_NAME.toLowerCase()}-backup-${format(exportedAt, 'yyyy-MM-dd')}.json`
}

/** Why a file cannot be restored. The message is the text the user sees. */
export class BackupFileError extends Error {}

const NOT_A_BACKUP = `This file isn't a ${APP_NAME} backup.`
const OTHER_VERSION = `This backup is from a different version of ${APP_NAME} and can't be restored.`
const DAMAGED = "This backup is damaged and can't be restored."

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function decodeRow(row: unknown): BaseRecord {
  if (!isObject(row) || typeof row.id !== 'string') throw new BackupFileError(DAMAGED)
  const entries = Object.entries(row).map(([key, value]) => {
    if (!isObject(value) || !('$blob' in value)) return [key, value]
    try {
      return [key, decodeBlob(value as EncodedBlob)]
    } catch {
      throw new BackupFileError(DAMAGED)
    }
  })
  return Object.fromEntries(entries) as BaseRecord
}

/** Checks the whole file and decodes its Blobs, so a restore starts from good data. */
export function parseBackup(text: string, schema: BackupSchema): BackupSnapshot {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    throw new BackupFileError(NOT_A_BACKUP)
  }
  if (!isObject(file) || file.format !== BACKUP_FORMAT) throw new BackupFileError(NOT_A_BACKUP)

  const { schemaVersion, exportedAt, tables } = file
  if (schemaVersion !== schema.schemaVersion) throw new BackupFileError(OTHER_VERSION)
  if (typeof exportedAt !== 'number' || Number.isNaN(new Date(exportedAt).getTime())) {
    throw new BackupFileError(DAMAGED)
  }
  if (!isObject(tables)) throw new BackupFileError(DAMAGED)

  const restored: BackupSnapshot['tables'] = {}
  for (const name of schema.tableNames) {
    const rows = tables[name]
    if (!Array.isArray(rows)) throw new BackupFileError(DAMAGED)
    restored[name] = rows.map(decodeRow)
  }

  // The app reads `backup` and `sync` unguarded, so a row without them would crash it.
  const [row, ...extra] = restored.settings as unknown as Record<string, unknown>[]
  if (extra.length > 0 || row?.id !== 'settings' || !isObject(row.backup) || !isObject(row.sync)) {
    throw new BackupFileError(DAMAGED)
  }

  return { schemaVersion, exportedAt, tables: restored }
}

export type BackupCounts = {
  workouts: number
  sets: number
  programs: number
  customExercises: number
  bodyMetrics: number
  photos: number
}

/** Live records in a backup, for the restore preview. */
export function backupCounts({ tables }: BackupSnapshot): BackupCounts {
  const live = (name: string) => tables[name].filter((row) => row.deletedAt == null)
  return {
    workouts: live('workouts').filter((row) => (row as Workout).status === 'finished').length,
    sets: live('sets').length,
    programs: live('programs').length,
    customExercises: live('customExercises').length,
    bodyMetrics: live('bodyMetrics').length,
    photos: live('photos').length,
  }
}
