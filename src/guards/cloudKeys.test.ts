// @vitest-environment node
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfigFromFile } from 'vite'

/**
 * Everything named VITE_ ends up in the public bundle, so the app's own Vite
 * configuration must refuse to load with a privileged Supabase key. All keys
 * here are made up.
 */

const root = path.resolve(import.meta.dirname, '../..')

const loadAppConfig = () =>
  loadConfigFromFile(
    { command: 'build', mode: 'production' },
    path.join(root, 'vite.config.ts'),
    root,
    'silent',
  )

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (role: string) =>
  `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ iss: 'supabase', role })}.bWFkZS11cA`

afterEach(() => vi.unstubAllEnvs())

describe('privileged keys in the build configuration', () => {
  it.each([
    ['a secret key', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_secret_made_up_value'],
    ['a service_role token', 'VITE_SOMETHING_ELSE', jwt('service_role')],
  ])('refuses %s, naming the variable but not its value', async (_kind, name, value) => {
    vi.stubEnv(name, 'sb_publishable_made_up_value')
    await expect(loadAppConfig()).resolves.not.toBeNull()

    vi.stubEnv(name, value)
    const error = await loadAppConfig().then(
      () => null,
      (reason: unknown) => reason,
    )

    expect(error, 'the configuration loaded with a privileged key').toBeInstanceOf(Error)
    expect((error as Error).message).toContain(name)
    expect((error as Error).message).not.toContain(value)
  })
})
