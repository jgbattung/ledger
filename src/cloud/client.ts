import type { SupabaseClient, SupportedStorage } from '@supabase/supabase-js'
import { withAccountLock } from '@/lib/accountLock'
import { STORAGE_KEYS } from '@/lib/storageKeys'
import { cloudConfig } from './config'

/**
 * The Supabase clients. Cloud requests are possible only while Data & export is
 * open: each visit is a period with its own clients, and closing it cancels
 * their requests. Nothing renews a session on a timer.
 */

const REQUEST_TIMEOUT_MS = 15_000
const SESSION_KEY = STORAGE_KEYS.cloudSession

export type CloudPeriod = {
  readonly closed: boolean
  /** The sign-in this visit has in progress. */
  signInId: string | null
  /** The client whose session is stored on the phone. */
  getClient: () => Promise<SupabaseClient>
  /** A client for one sign-in attempt, which keeps its session in memory. */
  createCandidateClient: () => Promise<SupabaseClient>
}

const accountListeners = new Set<() => void>()

/** Prompts every listener to read the account status again. */
export function notifyAccount() {
  for (const listener of accountListeners) listener()
}

export function addAccountListener(listener: () => void) {
  accountListeners.add(listener)
  return () => {
    accountListeners.delete(listener)
  }
}

export function readRefreshToken(stored: string | null): string | undefined {
  try {
    const token: unknown = JSON.parse(stored ?? 'null')?.refresh_token
    return typeof token === 'string' ? token : undefined
  } catch {
    return undefined
  }
}

/**
 * Refuses every request once `closed` aborts, which also ends the library's own
 * retries. A sign-out that has started may finish. The timeout is an ordinary
 * timer, so that a test can pause it.
 */
function periodFetch(closed: AbortSignal, onRenewal: (token: string) => void): typeof fetch {
  return async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (
      url.pathname.endsWith('/auth/v1/token') &&
      url.searchParams.get('grant_type') === 'refresh_token'
    ) {
      onRenewal(JSON.parse(String(init.body)).refresh_token)
    }
    if (closed.aborted) throw new TypeError('Cloud requests are closed')

    const controller = new AbortController()
    const abort = () => controller.abort()
    const signals = [init.signal, url.pathname.endsWith('/auth/v1/logout') ? null : closed]
    for (const signal of signals) {
      if (signal?.aborted) abort()
      signal?.addEventListener('abort', abort)
    }
    const timer = url.pathname.includes('/auth/v1/')
      ? setTimeout(abort, REQUEST_TIMEOUT_MS)
      : undefined
    try {
      const response = await fetch(input, { ...init, signal: controller.signal })
      // Read here, so that the limit and the abort cover the body too.
      const body = await response.arrayBuffer()
      return new Response([204, 205, 304].includes(response.status) ? null : body, response)
    } finally {
      clearTimeout(timer)
      for (const signal of signals) signal?.removeEventListener('abort', abort)
    }
  }
}

function createPeriod() {
  const controller = new AbortController()
  const clients: SupabaseClient[] = []
  let persistent: Promise<SupabaseClient> | null = null

  const assertOpen = () => {
    if (controller.signal.aborted) throw new Error('Data & export was left')
  }

  const loadLibrary = async () => {
    assertOpen()
    // Imported on first use, never at startup.
    const library = await import('@supabase/supabase-js')
    assertOpen()
    return library
  }

  const createPersistentClient = async () => {
    const library = await loadLibrary()
    /** The refresh token of the latest renewal: what its write or removal is about. */
    let renewing: string | undefined

    // The library stores and removes a session without knowing whose is there by
    // then, so both are decided here, under the lock.
    const storage: SupportedStorage = {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => {
        if (key !== SESSION_KEY) return localStorage.setItem(key, value)
        return withAccountLock(() => {
          const { signInId } = period
          if (
            !period.closed &&
            signInId !== null &&
            localStorage.getItem(STORAGE_KEYS.cloudSignIn) === signInId
          ) {
            const wasConnected = localStorage.getItem(STORAGE_KEYS.cloudConnected) !== null
            try {
              // The marker first: a session must never be stored without it.
              localStorage.setItem(STORAGE_KEYS.cloudConnected, 'true')
              localStorage.setItem(SESSION_KEY, value)
            } catch (error) {
              // A full store: the phone stays as it was.
              if (!wasConnected) localStorage.removeItem(STORAGE_KEYS.cloudConnected)
              throw error
            }
            localStorage.removeItem(STORAGE_KEYS.cloudSignIn)
            return
          }
          // A renewal is kept even after the page closed: the old token is spent.
          const stored = readRefreshToken(localStorage.getItem(SESSION_KEY))
          if (stored !== undefined && stored === renewing) {
            localStorage.setItem(SESSION_KEY, value)
            return
          }
          throw new library.AuthRefreshDiscardedError()
        })
      },
      removeItem: (key) => {
        if (key !== SESSION_KEY) return localStorage.removeItem(key)
        return withAccountLock(() => {
          const stored = readRefreshToken(localStorage.getItem(SESSION_KEY))
          // Otherwise another tab has stored a newer session.
          if (stored === undefined || stored === renewing) localStorage.removeItem(SESSION_KEY)
        })
      },
    }

    const client = library.createClient(cloudConfig!.url, cloudConfig!.publishableKey, {
      auth: {
        storageKey: SESSION_KEY,
        storage,
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: periodFetch(controller.signal, (token) => (renewing = token)) },
    })
    client.auth.onAuthStateChange(() => notifyAccount())
    clients.push(client)
    return client
  }

  const period: CloudPeriod = {
    get closed() {
      return controller.signal.aborted
    },
    signInId: null,
    getClient() {
      persistent ??= createPersistentClient().catch((error: unknown) => {
        persistent = null
        throw error
      })
      return persistent
    },
    async createCandidateClient() {
      const library = await loadLibrary()
      const client = library.createClient(cloudConfig!.url, cloudConfig!.publishableKey, {
        auth: {
          storageKey: `${SESSION_KEY}-candidate`,
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        global: { fetch: periodFetch(controller.signal, () => {}) },
      })
      clients.push(client)
      return client
    },
  }

  const close = () => {
    controller.abort()
    for (const client of clients) void client.auth.dispose()
  }

  return { period, close }
}

let current: CloudPeriod | null = null

/** Starts a period of use and returns the function that ends it. */
export function openCloud(): () => void {
  const { period, close } = createPeriod()
  current = period
  return () => {
    close()
    if (current === period) current = null
  }
}

/** Call once per operation, before its first wait: a later one can be another visit. */
export function currentPeriod(): CloudPeriod {
  if (!current) throw new Error('Data & export is not open')
  return current
}
