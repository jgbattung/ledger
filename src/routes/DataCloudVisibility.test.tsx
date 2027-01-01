import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
// Compiles the app before the first test, so no test's time limit pays for it.
import '@/App'

/**
 * Which builds show the cloud controls. The configuration is fixed when the app
 * is built, so each render loads the app again with its own variables.
 */

const TEST_BUILD = {
  VITE_BACKUP_ENV: 'test',
  VITE_SUPABASE_URL: 'https://ledger.example.test',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_made_up_value',
  VITE_BACKUP_OWNER_ID: '11111111-1111-4111-8111-111111111111',
}

type CloudEnv = { [name in keyof typeof TEST_BUILD]: string | undefined }

const realCreateObjectURL = URL.createObjectURL
const realRevokeObjectURL = URL.revokeObjectURL

async function renderDataPage(env: CloudEnv) {
  cleanup()
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  vi.resetModules()
  const { resetDb } = await import('@/db/test-utils')
  await resetDb()
  const { default: App } = await import('@/App')
  window.history.pushState({}, '', '/more/data')
  render(<App />)
  await screen.findByText('No backup yet')
}

beforeEach(() => {
  URL.createObjectURL = () => 'blob:backup'
  URL.revokeObjectURL = () => {}
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  URL.createObjectURL = realCreateObjectURL
  URL.revokeObjectURL = realRevokeObjectURL
  window.history.pushState({}, '', '/')
})

describe('Cloud controls on the Data page', () => {
  it.each<[string, Partial<CloudEnv>]>([
    ['a production build', { VITE_BACKUP_ENV: 'production' }],
    ['a build without an environment', { VITE_BACKUP_ENV: undefined }],
    ['a build without a project URL', { VITE_SUPABASE_URL: undefined }],
    ['a build without a publishable key', { VITE_SUPABASE_PUBLISHABLE_KEY: undefined }],
    ['a build without an owner', { VITE_BACKUP_OWNER_ID: undefined }],
  ])('show in a complete test build but not in %s, where the manual backup works', async (_build, change) => {
    await renderDataPage(TEST_BUILD)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Data & export · TEST$/)
    expect(screen.getByRole('heading', { name: 'Cloud backup' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set up cloud backup' })).toBeEnabled()

    await renderDataPage({ ...TEST_BUILD, ...change })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Data & export$/)
    expect(screen.queryByText(/cloud/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /sign (in|out)/i })).not.toBeInTheDocument()

    await userEvent.setup().click(screen.getByRole('button', { name: 'Export backup' }))
    expect(await screen.findByText('Today')).toBeInTheDocument()
  })
})
