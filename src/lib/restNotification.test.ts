import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetRestNotificationForTests } from '@/lib/restNotification'
import { __resetAudioForTests } from '@/lib/restChime'
import { __resetRestTimerForTests, useRestTimerStore } from '@/stores/restTimerStore'
import { useSessionStore } from '@/stores/sessionStore'

// jsdom has no Notification. Install a fake before the store module loads, so a
// permission request made at import time (app launch) would be recorded.
const FakeNotification = vi.hoisted(() => {
  const fake = {
    permission: 'default' as NotificationPermission,
    requestPermission: vi.fn(() => Promise.resolve('default' as NotificationPermission)),
  }
  ;(globalThis as Record<string, unknown>).Notification = fake
  return fake
})

const requestsAtModuleLoad = FakeNotification.requestPermission.mock.calls.length

const T0 = new Date('2026-11-10T10:00:00Z').getTime()
const timer = () => useRestTimerStore.getState()

let visibility: DocumentVisibilityState = 'visible'

function setVisibility(state: DocumentVisibilityState) {
  visibility = state
}

function seedWorkout(id: string) {
  useSessionStore.setState({ workout: { id } as never, exercises: [] })
}

/** Service worker registration, chime (AudioContext) and vibrate at the browser boundary. */
function installDevice() {
  const openNotification = { close: vi.fn() }
  const registration = {
    showNotification: vi.fn((..._args: unknown[]) => Promise.resolve()),
    getNotifications: vi.fn((..._args: unknown[]) => Promise.resolve([openNotification])),
  }
  const vibrate = vi.fn()
  vi.stubGlobal('navigator', {
    ...navigator,
    vibrate,
    serviceWorker: { ready: Promise.resolve(registration) },
  })
  const tones: number[] = []
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running'
      currentTime = 0
      destination = {}
      resume = () => Promise.resolve()
      createOscillator() {
        tones.push(1)
        return { type: 'sine', frequency: { value: 0 }, connect() {}, start() {}, stop() {} }
      }
      createGain() {
        return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }
      }
    },
  )
  return { registration, openNotification, vibrate, tones }
}

/** Let the `serviceWorker.ready` promise chains settle. */
async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

describe('rest notifications', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    })
    setVisibility('visible')
    FakeNotification.permission = 'default'
    FakeNotification.requestPermission.mockClear()
    __resetAudioForTests()
    __resetRestNotificationForTests()
    __resetRestTimerForTests()
    seedWorkout('w1')
  })

  afterEach(() => {
    vi.useRealTimers()
    setVisibility('visible')
    __resetRestTimerForTests()
    useSessionStore.setState({ workout: null, exercises: [] })
  })

  describe('permission prompt', () => {
    it('is not requested at app launch or when a saved rest is restored', () => {
      expect(requestsAtModuleLoad).toBe(0)
      localStorage.setItem(
        'ledger-rest-timer',
        JSON.stringify({ workoutId: 'w1', endsAt: T0 + 60_000, totalSeconds: 60 }),
      )
      __resetRestTimerForTests()
      timer().reconcile('w1')
      expect(FakeNotification.requestPermission).not.toHaveBeenCalled()
    })

    it('is requested once per workout at the first rest, and again for the next workout', () => {
      timer().onSetCompleted('we1')
      timer().setRemaining(60)
      timer().start(90)
      expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1)

      seedWorkout('w2')
      timer().start(90)
      expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(2)
    })
  })

  describe('rest end', () => {
    it('shows one rest-timer notification and no chime when hidden with permission granted', async () => {
      const { registration, vibrate, tones } = installDevice()
      FakeNotification.permission = 'granted'
      timer().start(30)
      setVisibility('hidden')
      vi.advanceTimersByTime(30_000)
      await flush()

      expect(registration.showNotification).toHaveBeenCalledTimes(1)
      expect(registration.showNotification).toHaveBeenCalledWith(
        'Rest over',
        expect.objectContaining({ tag: 'rest-timer' }),
      )
      expect(tones).toHaveLength(0)
      expect(vibrate).not.toHaveBeenCalled()
      expect(timer().endsAt).toBeNull()
    })

    it('still notifies a hidden page when the end timeout fires late', async () => {
      const { registration } = installDevice()
      FakeNotification.permission = 'granted'
      timer().start(30)
      setVisibility('hidden')
      vi.setSystemTime(T0 + 30_000 + 20_000)
      vi.runOnlyPendingTimers()
      await flush()

      expect(registration.showNotification).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['the page is visible with permission granted', 'visible', 'granted'],
      ['permission is denied', 'hidden', 'denied'],
    ] as const)('chimes and vibrates with no notification when %s', async (_, page, permission) => {
      const { registration, vibrate, tones } = installDevice()
      FakeNotification.permission = permission
      timer().start(30)
      setVisibility(page)
      vi.advanceTimersByTime(30_000)
      await flush()

      expect(registration.showNotification).not.toHaveBeenCalled()
      expect(tones).toHaveLength(2)
      expect(vibrate).toHaveBeenCalledWith([200, 100, 200])
    })

    it('chimes and vibrates on a hidden page when notifications are unsupported', async () => {
      const { registration, vibrate, tones } = installDevice()
      const globals = globalThis as Record<string, unknown>
      delete globals.Notification
      try {
        timer().start(30)
        setVisibility('hidden')
        vi.advanceTimersByTime(30_000)
        await flush()
      } finally {
        globals.Notification = FakeNotification
      }

      expect(registration.showNotification).not.toHaveBeenCalled()
      expect(tones).toHaveLength(2)
      expect(vibrate).toHaveBeenCalledWith([200, 100, 200])
    })
  })

  describe('cancelled rests', () => {
    it('shows no notification for a rest skipped before 0:00', async () => {
      const { registration } = installDevice()
      FakeNotification.permission = 'granted'
      timer().start(30)
      setVisibility('hidden')
      timer().skip()
      vi.advanceTimersByTime(60_000)
      await flush()

      expect(registration.showNotification).not.toHaveBeenCalled()
    })

    it('shows one notification, at the new end, for a rest restarted before 0:00', async () => {
      const { registration } = installDevice()
      FakeNotification.permission = 'granted'
      timer().start(30)
      timer().setRemaining(90)
      setVisibility('hidden')
      vi.advanceTimersByTime(30_000)
      await flush()
      expect(registration.showNotification).not.toHaveBeenCalled()

      vi.advanceTimersByTime(60_000)
      await flush()
      expect(registration.showNotification).toHaveBeenCalledTimes(1)
    })
  })

  it('returning to the app closes the outstanding rest notification', async () => {
    const { registration, openNotification } = installDevice()
    setVisibility('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()

    expect(registration.getNotifications).toHaveBeenCalledWith({ tag: 'rest-timer' })
    expect(openNotification.close).toHaveBeenCalledTimes(1)
  })
})
