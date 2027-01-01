/**
 * The cloud settings of a build. No `import.meta` here, so that vite.config.ts
 * can import it too.
 */

export type CloudConfig = {
  environment: 'test' | 'production'
  url: string
  publishableKey: string
  ownerId: string
}

type Env = Record<string, unknown>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1']

/** Passwords and tokens go to this address, so plain HTTP is only for this computer. */
export function isSafeProjectUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const { protocol, hostname } = new URL(value)
  return protocol === 'https:' || (protocol === 'http:' && LOOPBACK_HOSTS.includes(hostname))
}

/** Null when anything is missing or malformed, and Ledger then runs locally. */
export function readCloudConfig(env: Env): CloudConfig | null {
  const {
    VITE_BACKUP_ENV: environment,
    VITE_SUPABASE_URL: url,
    VITE_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    VITE_BACKUP_OWNER_ID: ownerId,
  } = env
  if (environment !== 'test' && environment !== 'production') return null
  if (typeof url !== 'string' || !isSafeProjectUrl(url)) return null
  if (typeof publishableKey !== 'string' || !publishableKey.startsWith('sb_publishable_')) return null
  if (typeof ownerId !== 'string' || !UUID.test(ownerId)) return null
  return { environment, url, publishableKey, ownerId }
}

function isServiceRoleToken(value: string) {
  const parts = value.split('.')
  if (parts.length !== 3) return false
  try {
    const payload = JSON.parse(atob(parts[1].replaceAll('-', '+').replaceAll('_', '/')))
    return payload?.role === 'service_role'
  } catch {
    return false
  }
}

/** Every `VITE_` value ends up in the public bundle. The error never holds the value. */
export function assertNoPrivilegedKey(env: Env): void {
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith('VITE_') || typeof value !== 'string') continue
    if (value.startsWith('sb_secret_') || isServiceRoleToken(value)) {
      throw new Error(`${name} holds a privileged Supabase key. Use the publishable key.`)
    }
  }
}
