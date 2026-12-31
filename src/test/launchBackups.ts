import finishedText from '../../tests/fixtures/launch/v1/finished.json?raw'
import pausedText from '../../tests/fixtures/launch/v1/paused.json?raw'

/**
 * The frozen launch v1 backups, freshly parsed on each call so a test can
 * change its copy. Both hold the program `block` (days `a` and `b`), finished
 * workouts `w0` to `w2` and `w9` with exercises `e0` to `e2` and `e9`, and a
 * photo. `paused` also holds the workout in progress `w3`: exercise `e3` with
 * sets `s4` (checked) and `s5`.
 */

// oxlint-disable-next-line typescript/no-explicit-any -- tests put any bad value in a row
export type Row = Record<string, any>
export type BackupFile = {
  format: string
  schemaVersion: number
  exportedAt: number
  appName: string
  tables: Record<string, Row[]>
}

export const LAUNCH_BACKUPS = {
  finished: (): BackupFile => JSON.parse(finishedText),
  paused: (): BackupFile => JSON.parse(pausedText),
}

export function rowOf(file: Pick<BackupFile, 'tables'>, table: string, id: string): Row {
  const row = file.tables[table].find((candidate) => candidate.id === id)
  if (!row) throw new Error(`No ${table} row ${id}`)
  return row
}

export function removeRows(file: Pick<BackupFile, 'tables'>, table: string, ...ids: string[]) {
  for (const id of ids) rowOf(file, table, id)
  file.tables[table] = file.tables[table].filter((row) => !ids.includes(row.id))
}

export function addCopy(file: Pick<BackupFile, 'tables'>, table: string, id: string, changes: Row) {
  file.tables[table].push({ ...structuredClone(rowOf(file, table, id)), ...changes })
}
