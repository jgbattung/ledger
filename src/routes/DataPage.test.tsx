import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { db } from '@/db/ledger'
import { settings as settingsRepo } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { ExerciseRef, Set as SetRecord, Workout } from '@/db/types'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'

/**
 * The Data page's backup status card, exports and storage row, driven through
 * its route. The backup file's content is proven elsewhere. The object URL, the
 * anchor click and `navigator.storage` are browser boundaries that jsdom lacks.
 */

const realCreateObjectURL = URL.createObjectURL
const realRevokeObjectURL = URL.revokeObjectURL

/** Fakes only the clock reading, so timers and Dexie keep running. */
function setClock(date: Date) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(date)
}

/**
 * Stands in for the browser's StorageManager. Like the real one, its methods
 * only work when called on the object itself.
 */
function stubStorage({
  persisted,
  onPersist,
}: {
  persisted: boolean
  onPersist?: () => Promise<boolean>
}) {
  const storage = {
    granted: persisted,
    async persisted() {
      return this.granted
    },
    async persist() {
      this.granted = onPersist ? await onPersist() : this.granted
      return this.granted
    },
  }
  Object.defineProperty(navigator, 'storage', { value: storage, configurable: true })
}

function renderDataPage() {
  window.history.pushState({}, '', '/more/data')
  render(<App />)
}

beforeEach(async () => {
  await resetDb()
  await settingsRepo.getOrInit()
  URL.createObjectURL = () => 'blob:backup'
  URL.revokeObjectURL = () => {}
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  URL.createObjectURL = realCreateObjectURL
  URL.revokeObjectURL = realRevokeObjectURL
  Reflect.deleteProperty(navigator, 'storage')
  window.history.pushState({}, '', '/')
})

describe('Data page backup card', () => {
  it('goes from "Never" to "Today" on export, keeping what another tab saved meanwhile', async () => {
    const exportedAt = new Date(2026, 11, 25, 9, 30)
    setClock(exportedAt)
    const user = userEvent.setup()
    renderDataPage()

    expect(await screen.findByText('Never')).toBeInTheDocument()
    expect(screen.getByText('No backup yet')).toBeInTheDocument()

    // This tab still shows the older values.
    await settingsRepo.update({ unit: 'lb' })
    await db.settings.update('settings', { backup: { reminderSnoozedUntil: 1_800_000_000_000 } })
    const before = await settingsRepo.get()
    const outbox = await db.syncState.toArray()
    vi.setSystemTime(exportedAt.getTime() + 1)

    await user.click(screen.getByRole('button', { name: 'Export backup' }))

    expect(await screen.findByText('Today')).toBeInTheDocument()
    expect(screen.getByText('Dec 25, 2026 · Full backup, can be restored')).toBeInTheDocument()
    expect(screen.queryByText('Never')).not.toBeInTheDocument()
    // Bookkeeping only: the local revision, `updatedAt` and the outbox stay as they were.
    await waitFor(async () => {
      expect(await settingsRepo.get()).toEqual({
        ...before,
        backup: {
          lastExportAt: exportedAt.getTime() + 1,
          reminderSnoozedUntil: 1_800_000_000_000,
        },
      })
    })
    expect(await db.syncState.toArray()).toEqual(outbox)
  })

  it('shows an error and keeps the previous backup date when the export fails', async () => {
    setClock(new Date(2026, 11, 25, 9, 30))
    const lastExportAt = new Date(2026, 11, 22, 18, 0).getTime()
    await settingsRepo.update({ backup: { lastExportAt } })
    URL.createObjectURL = () => {
      throw new Error('forced')
    }
    const user = userEvent.setup()
    renderDataPage()

    expect(await screen.findByText('3 days ago')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Export backup' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't export your backup. Try again.",
    )
    expect(screen.getByText('3 days ago')).toBeInTheDocument()
    expect((await settingsRepo.get())?.backup).toEqual({ lastExportAt })
  })

  it.each([
    {
      name: 'three days ago',
      viewedAt: new Date(2026, 11, 25, 9, 30),
      lastExportAt: new Date(2026, 11, 22, 18, 0),
      relative: '3 days ago',
      detail: 'Dec 22, 2026 · Full backup, can be restored',
    },
    {
      name: 'minutes ago but before midnight',
      viewedAt: new Date(2026, 11, 25, 0, 5),
      lastExportAt: new Date(2026, 11, 24, 23, 50),
      relative: 'Yesterday',
      detail: 'Dec 24, 2026 · Full backup, can be restored',
    },
  ])(
    'counts calendar days for a backup made $name',
    async ({ viewedAt, lastExportAt, relative, detail }) => {
      setClock(viewedAt)
      await settingsRepo.update({ backup: { lastExportAt: lastExportAt.getTime() } })
      renderDataPage()

      expect(await screen.findByText(relative)).toBeInTheDocument()
      expect(screen.getByText(detail)).toBeInTheDocument()
    },
  )
})

describe('Data page sets export', () => {
  const base = { createdAt: 1, updatedAt: 1, deletedAt: null }

  const workout = (id: string, startedAt: Date, fields: Partial<Workout> = {}): Workout => ({
    ...base,
    id,
    name: id,
    startedAt: startedAt.getTime(),
    status: 'finished',
    ...fields,
  })

  const exercise = (id: string, workoutId: string, orderIndex: number, exerciseRef: ExerciseRef) => ({
    ...base,
    id,
    workoutId,
    orderIndex,
    exerciseRef,
  })

  const set = (
    id: string,
    workoutExerciseId: string,
    orderIndex: number,
    fields: Partial<SetRecord> = {},
  ): SetRecord => ({
    ...base,
    id,
    workoutExerciseId,
    orderIndex,
    type: 'working',
    weight: 60,
    reps: 5,
    rir: 0,
    rirIsPlus: false,
    completedAt: 1,
    ...fields,
  })

  const bundled = (exerciseId: string): ExerciseRef => ({ source: 'db', exerciseId })
  const custom = (exerciseId: string): ExerciseRef => ({ source: 'custom', exerciseId })

  it('exports each completed set of finished workouts in stored kg and leaves the backup status alone', async () => {
    setClock(new Date(2026, 11, 25, 9, 30))
    const backup = {
      lastExportAt: new Date(2026, 11, 22, 18, 0).getTime(),
      reminderSnoozedUntil: 1_800_000_000_000,
    }
    await settingsRepo.update({ unit: 'lb', backup })

    const muscles = { primaryMuscles: [], secondaryMuscles: [] }
    await db.customExercises.bulkAdd([
      { ...base, ...muscles, id: 'c1', name: 'SSB Squat' },
      { ...base, ...muscles, id: 'c2', name: 'Zercher Squat', deletedAt: 3 },
    ])
    await resetAndHydrateCustomExercises()

    // The live program was renamed after the workout; the file keeps the old name.
    await db.programs.add({
      ...base,
      id: 'p1',
      name: 'Renamed',
      isActive: false,
      isArchived: false,
      currentDayIndex: 0,
      currentCycleIndex: 0,
    })
    // Ids sort against the expected order, so only a real sort passes.
    await db.workouts.bulkAdd([
      workout('a-later', new Date(2026, 11, 20, 12), { name: 'Legs' }),
      workout('b-earlier', new Date(2026, 11, 10, 12), {
        name: 'Push',
        programId: 'p1',
        programName: 'PPL',
      }),
      workout('deleted', new Date(2026, 11, 11, 12), { deletedAt: 2 }),
      workout('discarded', new Date(2026, 11, 12, 12), { status: 'discarded' }),
      workout('running', new Date(2026, 11, 13, 12), { status: 'in_progress' }),
    ])
    await db.workoutExercises.bulkAdd([
      exercise('e1-squat', 'b-earlier', 1, bundled('barbell-squat')),
      exercise('e2-bench', 'b-earlier', 0, bundled('barbell-bench-press')),
      { ...exercise('e3-removed', 'b-earlier', 2, bundled('dumbbell-lunges')), deletedAt: 2 },
      exercise('e4-custom', 'a-later', 0, custom('c1')),
      exercise('e5-old-custom', 'a-later', 1, custom('c2')),
      exercise('e6', 'deleted', 0, bundled('dumbbell-lunges')),
      exercise('e7', 'discarded', 0, bundled('dumbbell-lunges')),
      exercise('e8', 'running', 0, bundled('dumbbell-lunges')),
    ])
    await db.sets.bulkAdd([
      set('s1', 'e2-bench', 4, { weight: 61.23496995, reps: 6, rir: 4, rirIsPlus: true }),
      set('s2', 'e2-bench', 3, { completedAt: undefined }),
      set('s3', 'e2-bench', 2, { reps: 7, rir: 1 }),
      set('s4', 'e2-bench', 1, { deletedAt: 2 }),
      set('s5', 'e2-bench', 0, { reps: 8, rir: 2 }),
      set('s6', 'e2-bench', 2, { type: 'warmup', weight: 40 }),
      set('s7', 'e2-bench', 1, { type: 'warmup', deletedAt: 2 }),
      set('s8', 'e2-bench', 0, { type: 'warmup', weight: 20, reps: 10 }),
      set('s9', 'e1-squat', 0, { weight: 100 }),
      set('t1', 'e3-removed', 0),
      set('t2', 'e4-custom', 0, { weight: 80 }),
      set('t3', 'e5-old-custom', 0, { weight: 70 }),
      set('t4', 'e6', 0),
      set('t5', 'e7', 0),
      set('t6', 'e8', 0),
    ])

    let file: Blob | undefined
    URL.createObjectURL = (blob) => {
      file = blob as Blob
      return 'blob:sets'
    }
    const user = userEvent.setup()
    renderDataPage()
    expect(await screen.findByText('3 days ago')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Export sets as CSV/ }))
    await waitFor(() => expect(file).toBeDefined())

    // The header is asserted with the builder; these are the data rows.
    expect((await file!.text()).split('\r\n').slice(1)).toEqual([
      '2026-12-10,Push,PPL,Barbell Bench Press,1,warmup,20,10,0,false,,,,,,,',
      '2026-12-10,Push,PPL,Barbell Bench Press,2,warmup,40,5,0,false,,,,,,,',
      '2026-12-10,Push,PPL,Barbell Bench Press,1,working,60,8,2,false,,,,,,,',
      '2026-12-10,Push,PPL,Barbell Bench Press,2,working,60,7,1,false,,,,,,,',
      '2026-12-10,Push,PPL,Barbell Bench Press,3,working,61.23496995,6,4,true,,,,,,,',
      '2026-12-10,Push,PPL,Barbell Squat,1,working,100,5,0,false,,,,,,,',
      '2026-12-20,Legs,,SSB Squat,1,working,80,5,0,false,,,,,,,',
      '2026-12-20,Legs,,Zercher Squat,1,working,70,5,0,false,,,,,,,',
      '',
    ])

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Export sets as CSV/ })).toBeEnabled(),
    )
    expect(screen.getByText('3 days ago')).toBeInTheDocument()
    expect((await settingsRepo.get())?.backup).toEqual(backup)
  })
})

describe('Data page storage row', () => {
  it('reads "Persisted" with nothing to retry when the browser keeps the data', async () => {
    stubStorage({ persisted: true })
    renderDataPage()

    expect(await screen.findByText('Persisted')).toBeInTheDocument()
    expect(screen.queryByText('Best-effort')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('goes from "Best-effort" to "Persisted" when "Try again" is granted', async () => {
    stubStorage({ persisted: false, onPersist: async () => true })
    const user = userEvent.setup()
    renderDataPage()

    expect(await screen.findByText('Best-effort')).toBeInTheDocument()
    expect(screen.queryByText('Persisted')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Persisted')).toBeInTheDocument()
    expect(screen.queryByText('Best-effort')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it.each([
    { how: 'answers no', onPersist: async () => false },
    {
      how: 'rejects',
      onPersist: async () => {
        throw new Error('forced')
      },
    },
  ])('says Chrome refused and keeps "Try again" when persist() $how', async ({ onPersist }) => {
    const refusal =
      "Chrome didn't allow it yet. Installing the app or allowing notifications can help."
    stubStorage({ persisted: false, onPersist })
    const user = userEvent.setup()
    renderDataPage()

    expect(await screen.findByText('Best-effort')).toBeInTheDocument()
    expect(screen.queryByText(refusal)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText(refusal)).toBeInTheDocument()
    expect(screen.getByText('Best-effort')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('reads "Best-effort" with no "Try again" when the browser has no Storage API', async () => {
    renderDataPage()

    expect(await screen.findByText('Best-effort')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })
})
