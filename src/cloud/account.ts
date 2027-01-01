import { withAccountLock } from '@/lib/accountLock'
import { STORAGE_KEYS } from '@/lib/storageKeys'
import { newId } from '@/db/ids'
import { addAccountListener, currentPeriod, notifyAccount, type CloudPeriod } from './client'
import { cloudConfig } from './config'
import type { SupabaseClient } from '@supabase/supabase-js'

/** The cloud account on this phone. Never log a session, token or email. */

export type AccountStatus = 'connected' | 'expired' | 'off'
export type SignInResult = 'ok' | 'invalid' | 'unavailable' | 'unsaved' | 'cancelled'

const CLOUD_KEYS: string[] = [
  STORAGE_KEYS.cloudSession,
  STORAGE_KEYS.cloudConnected,
  STORAGE_KEYS.cloudSignIn,
]

export function accountStatus(): AccountStatus {
  if (localStorage.getItem(STORAGE_KEYS.cloudSession) !== null) return 'connected'
  return localStorage.getItem(STORAGE_KEYS.cloudConnected) !== null ? 'expired' : 'off'
}

/** Reports that the status may have changed, in this tab or another. */
export function subscribeAccount(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    // A null key is a full clear.
    if (event.key === null || CLOUD_KEYS.includes(event.key)) listener()
  }
  window.addEventListener('storage', onStorage)
  const remove = addAccountListener(listener)
  return () => {
    window.removeEventListener('storage', onStorage)
    remove()
  }
}

type StoredSession = { access_token?: string; user?: { id?: string } }

function readSession(): StoredSession | null {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.cloudSession) ?? 'null')
  } catch {
    return null
  }
}

const removeCloudKeys = () => {
  for (const key of CLOUD_KEYS) localStorage.removeItem(key)
}

/** Ends this one session on the server, if the page is still open. */
async function revoke(period: CloudPeriod, token: string) {
  try {
    const client = await period.getClient()
    await client.auth.admin.signOut(token, 'local')
  } catch {
    // The phone is already signed out.
  }
}

/** Ends a sign-in that never reached the phone, without waiting. */
function revokeCandidate(candidate: SupabaseClient) {
  void candidate.auth.signOut({ scope: 'local' }).catch(() => {})
}

export async function signIn(email: string, password: string): Promise<SignInResult> {
  const period = currentPeriod()
  const id = newId()
  // An erase, a sign-out or a newer sign-in removes or replaces this ID.
  let started: boolean
  try {
    started = await withAccountLock(() => {
      if (period.closed) return false
      localStorage.setItem(STORAGE_KEYS.cloudSignIn, id)
      period.signInId = id
      return true
    })
  } catch {
    // Not one try with the rest: with no ID stored, that reads as cancelled.
    return 'unsaved'
  }
  if (!started) return 'cancelled'
  const cancelled = () => period.closed || localStorage.getItem(STORAGE_KEYS.cloudSignIn) !== id

  let candidate: SupabaseClient | null = null
  let signedIn = false
  const fail = (result: SignInResult) => {
    if (candidate && signedIn) revokeCandidate(candidate)
    return cancelled() ? 'cancelled' : result
  }
  try {
    // A candidate first: the library stores and announces a session before the
    // caller can check whose it is.
    candidate = await period.createCandidateClient()
    if (cancelled()) return 'cancelled'
    const { data, error } = await candidate.auth.signInWithPassword({ email, password })
    signedIn = data.session !== null
    if (cancelled()) return fail('cancelled')
    if (error) {
      const rejected = error.status !== undefined && error.status >= 400 && error.status < 500
      return rejected && error.status !== 429 ? 'invalid' : 'unavailable'
    }
    if (data.user.id !== cloudConfig!.ownerId) return fail('invalid')

    const client = await period.getClient()
    if (cancelled()) return fail('cancelled')
    // The only place a new session is stored. The storage guard checks the
    // sign-in again, under the lock.
    const { access_token, refresh_token } = data.session
    const stored = await client.auth.setSession({ access_token, refresh_token })
    if (stored.error) return fail('unavailable')
    notifyAccount()
    return 'ok'
  } catch (error) {
    // The library passes on what the storage guard throws.
    const full = error instanceof DOMException && error.name === 'QuotaExceededError'
    return fail(full ? 'unsaved' : 'unavailable')
  } finally {
    await withAccountLock(() => {
      if (localStorage.getItem(STORAGE_KEYS.cloudSignIn) === id) {
        localStorage.removeItem(STORAGE_KEYS.cloudSignIn)
      }
    })
  }
}

/** Disconnects at once, also offline. The server is told afterwards. */
export async function signOut(): Promise<void> {
  const period = currentPeriod()
  const token = await withAccountLock(() => {
    const session = readSession()
    removeCloudKeys()
    return session?.access_token
  })
  notifyAccount()
  if (token) void revoke(period, token)
}

/** How many copies the owner's account holds. Renews the session when needed. */
export async function countCopies(): Promise<number> {
  const period = currentPeriod()
  const client = await period.getClient()
  const { data } = await client.auth.getSession()
  if (!data.session) {
    notifyAccount()
    throw new Error('No session')
  }

  if (data.session.user.id !== cloudConfig!.ownerId) {
    const token = await withAccountLock(() => {
      const stored = readSession()
      if (!stored || stored.user?.id === cloudConfig!.ownerId) return null
      removeCloudKeys()
      return stored.access_token
    })
    notifyAccount()
    if (token) void revoke(period, token)
    throw new Error('Not the owner')
  }

  const { count, error } = await client
    .from('backup_copies')
    .select('*', { count: 'exact', head: true })
  if (error || count === null) throw new Error('The copies could not be counted')
  return count
}
