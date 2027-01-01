import { format } from 'date-fns'
import { APP_NAME } from '@/config/app'
import { tablesAreValid } from '@/db/backup/validateTables'
import type { BackupSchema, BackupSnapshot } from '@/db/repos'
import type { BaseRecord, Photo, Workout } from '@/db/types'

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

/** Why a file cannot be restored. The screen owns the words for each kind. */
export class BackupFileError extends Error {
  readonly kind: 'foreign' | 'damaged' | 'newer'

  constructor(kind: BackupFileError['kind']) {
    super(`Backup file is ${kind}`)
    this.kind = kind
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasKeys = (value: object, ...keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))

/**
 * Checked before decoding, because decoding turns bad values into a good Blob:
 * `atob(1234)` decodes and a missing type becomes an empty one.
 */
function isEncodedBlob(value: Record<string, unknown>): value is EncodedBlob {
  const blob = value.$blob
  return (
    hasKeys(value, '$blob') &&
    isObject(blob) &&
    hasKeys(blob, 'type', 'base64') &&
    typeof blob.type === 'string' &&
    typeof blob.base64 === 'string'
  )
}

const PHOTO_FIELDS: readonly string[] = ['blob', 'thumbnailBlob'] satisfies (keyof Photo)[]

function decodeRow(row: unknown, table: string): BaseRecord {
  if (!isObject(row)) throw new BackupFileError('damaged')
  const entries = Object.entries(row).map(([key, value]) => {
    // A wrapper anywhere else stays as it is, and the field maps refuse it.
    const isPhotoField = table === 'photos' && PHOTO_FIELDS.includes(key)
    if (!isPhotoField || !isObject(value) || !('$blob' in value)) return [key, value]
    if (!isEncodedBlob(value)) throw new BackupFileError('damaged')
    try {
      return [key, decodeBlob(value)]
    } catch {
      throw new BackupFileError('damaged')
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
    throw new BackupFileError('foreign')
  }
  if (!isObject(file) || file.format !== BACKUP_FORMAT) throw new BackupFileError('foreign')

  const { schemaVersion, exportedAt, tables } = file
  if (schemaVersion !== schema.schemaVersion) {
    const newer = typeof schemaVersion === 'number' && schemaVersion > schema.schemaVersion
    throw new BackupFileError(newer ? 'newer' : 'damaged')
  }
  if (typeof exportedAt !== 'number' || Number.isNaN(new Date(exportedAt).getTime())) {
    throw new BackupFileError('damaged')
  }
  if (!isObject(tables) || !Object.keys(tables).every((name) => schema.tableNames.includes(name))) {
    throw new BackupFileError('damaged')
  }

  const restored: BackupSnapshot['tables'] = {}
  for (const name of schema.tableNames) {
    const rows = tables[name]
    if (!Array.isArray(rows)) throw new BackupFileError('damaged')
    restored[name] = rows.map((row) => decodeRow(row, name))
  }
  if (!tablesAreValid(restored, schema.tableNames)) throw new BackupFileError('damaged')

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
