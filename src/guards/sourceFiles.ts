import { readdirSync } from 'node:fs'
import path from 'node:path'

export function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx|css|json)$/.test(entry.name) && !entry.name.endsWith('.d.json.ts')
      ? [full]
      : []
  })
}
