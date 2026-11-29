/**
 * Rest-end notification (LG-018). Shown from the page through the service
 * worker registration, because `new Notification()` throws on Android Chrome.
 * Everything is feature-detected and wrapped in try/catch; failure is silent.
 */
export const REST_NOTIFICATION_TAG = 'rest-timer'

let askedForWorkoutId: string | null = null

function hasNotifications(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

function hasServiceWorker(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator
}

/** Ask once per workout while permission is undecided. Call it from the tap that starts a rest. */
export function requestRestNotificationPermission(workoutId: string): void {
  try {
    if (!hasNotifications() || Notification.permission !== 'default') return
    if (askedForWorkoutId === workoutId) return
    askedForWorkoutId = workoutId
    void Promise.resolve(Notification.requestPermission()).catch(() => {})
  } catch {
    // Notifications are optional.
  }
}

export function canNotifyRestEnd(): boolean {
  try {
    return hasNotifications() && Notification.permission === 'granted' && hasServiceWorker()
  } catch {
    return false
  }
}

export function showRestNotification(): void {
  try {
    if (!hasServiceWorker()) return
    void navigator.serviceWorker.ready
      .then((registration) =>
        registration.showNotification('Rest over', {
          body: 'Time for your next set.',
          tag: REST_NOTIFICATION_TAG,
          renotify: true,
          vibrate: [200, 100, 200],
          icon: '/pwa-192x192.png',
        } as NotificationOptions),
      )
      .catch(() => {})
  } catch {
    // Notifications are optional.
  }
}

export function closeRestNotification(): void {
  try {
    if (!hasServiceWorker()) return
    void navigator.serviceWorker.ready
      .then((registration) => registration.getNotifications({ tag: REST_NOTIFICATION_TAG }))
      .then((notifications) => notifications.forEach((notification) => notification.close()))
      .catch(() => {})
  } catch {
    // Notifications are optional.
  }
}

/** Test-only: forget which workout already asked for permission. */
export function __resetRestNotificationForTests() {
  askedForWorkoutId = null
}
