/** Every localStorage key the app writes. "Erase all data" removes exactly these. */
export const STORAGE_KEYS = {
  theme: 'ledger-theme',
  restTimer: 'ledger-rest-timer',
  pendingNotes: 'ledger.pendingNotes',
  shareTemplate: 'ledger-share-template',
  cloudSession: 'ledger-cloud-session',
  cloudConnected: 'ledger-cloud-connected',
  /** The ID of the sign-in in progress. */
  cloudSignIn: 'ledger-cloud-sign-in',
} as const
