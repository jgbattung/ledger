/**
 * One exclusive lock across every tab, for the three cloud keys in
 * localStorage, which has no lock of its own. A change to those keys happens
 * inside it, together with the check that allows it. Never take it again
 * inside itself, and never make a request while holding it.
 */
export function withAccountLock<T>(run: () => T | Promise<T>): Promise<T> {
  return navigator.locks.request('ledger-cloud-account', run)
}
