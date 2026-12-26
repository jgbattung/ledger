import { format } from 'date-fns'
import { APP_NAME } from '@/config/app'
import type { BackupSnapshot } from '@/db/repos'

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
