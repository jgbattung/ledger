// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readCloudConfig } from '@/cloud/readCloudConfig'
import { readTarget } from '../../tests/cloud/stack.ts'

/**
 * Passwords and sessions go to the project URL, so it must be encrypted unless
 * it is this computer. All accounts, keys and addresses here are made up.
 */

const ACCEPTED = [
  'https://ledger.example.test',
  'http://localhost:54321',
  'http://127.0.0.1:54321',
]
const REFUSED = [
  'http://ledger.example.test',
  'http://localhost.evil.test',
  'http://localhost@evil.test',
]
const URLS = [...ACCEPTED, ...REFUSED]

const OWNER_ID = '11111111-1111-4111-8111-111111111111'
const KEY = 'sb_publishable_made_up_value'

describe('a project URL that is not HTTPS', () => {
  it('leaves the app without cloud, except on this computer', () => {
    const accepted = URLS.filter((url) =>
      readCloudConfig({
        VITE_BACKUP_ENV: 'test',
        VITE_SUPABASE_URL: url,
        VITE_SUPABASE_PUBLISHABLE_KEY: KEY,
        VITE_BACKUP_OWNER_ID: OWNER_ID,
      }),
    )

    expect(accepted).toEqual(ACCEPTED)
  })

  it.each(['test', 'production'])(
    'stops the %s access check, naming the variable but no value, except on this computer',
    (name) => {
      const values = {
        CLOUD_PUBLISHABLE_KEY: KEY,
        CLOUD_OWNER_ID: OWNER_ID,
        CLOUD_OWNER_EMAIL: 'owner@example.test',
        CLOUD_OWNER_PASSWORD: 'made-up-owner-password',
        CLOUD_OTHER_EMAIL: 'other@example.test',
        CLOUD_OTHER_PASSWORD: 'made-up-other-password',
      }
      const refusal = (url: string) => {
        try {
          readTarget({ ...values, CLOUD_TARGET: name, CLOUD_URL: url })
          return null
        } catch (error) {
          return (error as Error).message
        }
      }

      expect(URLS.filter((url) => refusal(url) === null)).toEqual(ACCEPTED)
      for (const url of REFUSED) {
        const message = refusal(url)
        expect(message).toContain('CLOUD_URL')
        for (const value of [url, ...Object.values(values)]) expect(message).not.toContain(value)
      }
    },
  )
})
