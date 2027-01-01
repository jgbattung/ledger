import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { db } from '@/db/ledger'
import { settings, workouts } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import { useSessionStore } from '@/stores/sessionStore'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'
import { storeLayout, widgetTitles } from '@/test/dashboardLayout'
import { in2026, seedFinishedWorkout } from '@/test/finishedWorkouts'

/** Customize and the exercise picker, driven through the app's own routes. */

const BENCH = 'barbell-bench-press'
const SQUAT = 'barbell-squat'
const exercise = (exerciseId: string) => ({
  type: 'exercise',
  exerciseRef: { source: 'db', exerciseId },
})

type User = ReturnType<typeof userEvent.setup>

/** Widget names in Customize, top to bottom. */
const rows = () =>
  screen
    .queryAllByRole('button', { name: /^Drag / })
    .map((handle) => handle.getAttribute('aria-label')!.replace('Drag ', ''))
const expectRows = (names: string[]) => waitFor(() => expect(rows()).toEqual(names))

const expectStored = (widgets: object[]) =>
  waitFor(async () => expect((await settings.getOrInit()).dashboardWidgets).toEqual(widgets))

/** Exercise rows of the picker, each a name and the last date. */
const choices = () =>
  screen.queryAllByRole('button', { name: /\d (Nov|Dec)$/ }).map((row) => row.textContent)

const press = async (user: User, name: string | RegExp) =>
  user.click(await screen.findByRole('button', { name }))

async function openCustomize() {
  const view = render(<App />)
  const user = userEvent.setup()
  await press(user, 'Customize dashboard')
  await screen.findByRole('button', { name: 'Done' })
  return { user, view }
}

/** Opens the picker from the Add widget sheet. */
async function addExercise(user: User) {
  await press(user, 'Add widget')
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: /^Exercise progress/ }),
  )
  await screen.findByRole('heading', { level: 1, name: 'Choose exercise' })
}

/** Starts the app again on the Dashboard, from what is stored. */
function reload(view: ReturnType<typeof render>) {
  view.unmount()
  window.history.pushState({}, '', '/')
  return render(<App />)
}

beforeEach(async () => {
  // Fakes only the clock reading, so timers and Dexie keep running.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(in2026(12, 24, 20))
  await resetDb()
  await resetAndHydrateCustomExercises()
  useSessionStore.getState().reset()
  window.history.pushState({}, '', '/')
})

afterEach(() => {
  vi.useRealTimers()
  window.history.pushState({}, '', '/')
})

describe('Customize', () => {
  it('saves each removal, move and addition at once, and the layout holds after a reload', async () => {
    const { user, view } = await openCustomize()
    await expectRows(['Consistency', 'Weekly volume', 'Recent records'])

    await press(user, 'Remove Weekly volume')
    await expectRows(['Consistency', 'Recent records'])
    await expectStored([{ type: 'consistency' }, { type: 'records' }])

    await press(user, 'Move Recent records up')
    await expectRows(['Recent records', 'Consistency'])
    await expectStored([{ type: 'records' }, { type: 'consistency' }])

    await press(user, 'Add widget')
    const sheet = within(await screen.findByRole('dialog'))
    // Only what is not placed yet.
    expect(sheet.queryByRole('button', { name: /^(Consistency|Recent records)/ })).toBeNull()
    expect(sheet.getByRole('button', { name: /^Weekly volume/ })).toBeInTheDocument()
    await user.click(sheet.getByRole('button', { name: /^Muscles trained/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expectRows(['Recent records', 'Consistency', 'Muscles trained'])
    await expectStored([{ type: 'records' }, { type: 'consistency' }, { type: 'muscles' }])

    reload(view)
    await waitFor(() =>
      expect(widgetTitles()).toEqual(['Recent records', 'Consistency', 'Muscles trained']),
    )
  })

  it('offers Bodyweight without placing it, then stores it added, moved and removed, also after a reload', async () => {
    const own = [{ type: 'records' }, { type: 'consistency' }]
    await storeLayout(own)
    let view = render(<App />)
    await waitFor(() => expect(widgetTitles()).toEqual(['Recent records', 'Consistency']))
    const user = userEvent.setup()
    await press(user, 'Customize dashboard')
    await expectRows(['Recent records', 'Consistency'])

    await press(user, 'Add widget')
    const sheet = within(await screen.findByRole('dialog'))
    const offer = sheet.getByRole('button', { name: /^Bodyweight\s*Your last 3 months$/ })
    await expectStored(own)
    await user.click(offer)
    await expectRows(['Recent records', 'Consistency', 'Bodyweight'])
    await expectStored([...own, { type: 'bodyweight' }])

    await press(user, 'Move Bodyweight up')
    await expectRows(['Recent records', 'Bodyweight', 'Consistency'])
    await expectStored([own[0], { type: 'bodyweight' }, own[1]])
    view = reload(view)
    await waitFor(() =>
      expect(widgetTitles()).toEqual(['Recent records', 'Bodyweight', 'Consistency']),
    )

    await press(user, 'Customize dashboard')
    await press(user, 'Remove Bodyweight')
    await expectRows(['Recent records', 'Consistency'])
    await expectStored(own)
    reload(view)
    await waitFor(() => expect(widgetTitles()).toEqual(['Recent records', 'Consistency']))
  })

  it('removes the exercise widget only after a confirmation', async () => {
    await storeLayout([{ type: 'records' }, exercise(BENCH)])
    const { user } = await openCustomize()

    await press(user, 'Remove Barbell Bench Press')
    const question = { name: 'Remove Barbell Bench Press?' }
    await user.click(
      within(await screen.findByRole('dialog', question)).getByRole('button', { name: 'Cancel' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(rows()).toEqual(['Recent records', 'Barbell Bench Press'])
    await expectStored([{ type: 'records' }, exercise(BENCH)])

    await press(user, 'Remove Barbell Bench Press')
    await user.click(
      within(await screen.findByRole('dialog', question)).getByRole('button', { name: 'Remove' }),
    )
    await expectRows(['Recent records'])
    await expectStored([{ type: 'records' }])
  })

  it('leaves the Dashboard empty after a reload once every widget is removed, and offers "Add widget"', async () => {
    await storeLayout([{ type: 'consistency' }])
    const { user, view } = await openCustomize()
    await press(user, 'Remove Consistency')
    await expectStored([])
    await press(user, 'Done')
    expect(await screen.findByText('No widgets on your dashboard.')).toBeInTheDocument()

    reload(view)
    expect(await screen.findByText('No widgets on your dashboard.')).toBeInTheDocument()
    expect(widgetTitles()).toEqual([])
    await press(user, 'Add widget')
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /^Weekly volume/ }),
    )
    await expectRows(['Weekly volume'])
  })

  // Minimizing a workout opens the last tab's address, Customize included.
  it('goes to the Dashboard on Done when another page is behind Customize', async () => {
    window.history.pushState({}, '', '/workout')
    window.history.pushState({}, '', '/?customize=1')
    render(<App />)
    await press(userEvent.setup(), 'Done')

    expect(await screen.findByRole('button', { name: 'Customize dashboard' })).toBeInTheDocument()
    expect(window.location.pathname + window.location.search).toBe('/')
  })
})

describe('Choosing the exercise', () => {
  beforeEach(async () => {
    await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 1 })
    await seedFinishedWorkout(in2026(12, 15), { [SQUAT]: 1 })
  })

  it('adds the widget last, changes its exercise in place, and both hold after a reload', async () => {
    const { user, view } = await openCustomize()
    await addExercise(user)
    await press(user, /^Barbell Squat\s*15 Dec$/)
    await expectRows(['Consistency', 'Weekly volume', 'Recent records', 'Barbell Squat'])
    const defaults = [{ type: 'consistency' }, { type: 'volume' }, { type: 'records' }]
    await expectStored([...defaults, exercise(SQUAT)])

    await press(user, 'Move Barbell Squat up')
    await user.click(screen.getByText('Change exercise'))
    await press(user, /^Barbell Bench Press\s*8 Dec$/)
    const changed = ['Consistency', 'Weekly volume', 'Barbell Bench Press', 'Recent records']
    await expectRows(changed)
    await expectStored([defaults[0], defaults[1], exercise(BENCH), defaults[2]])

    reload(view)
    await waitFor(() => expect(widgetTitles()).toEqual(changed))
  })

  it('changes nothing when the picker is left while adding', async () => {
    const { user } = await openCustomize()
    const before = await settings.getOrInit()
    await addExercise(user)
    await press(user, 'Back')

    await expectRows(['Consistency', 'Weekly volume', 'Recent records'])
    expect(await settings.getOrInit()).toEqual(before)
  })

  it('changes nothing when the picker is left while changing', async () => {
    await storeLayout([exercise(BENCH), { type: 'records' }])
    const { user } = await openCustomize()
    const before = await settings.getOrInit()
    await user.click(await screen.findByText('Change exercise'))
    await screen.findByRole('heading', { level: 1, name: 'Choose exercise' })
    await press(user, 'Back')

    await expectRows(['Barbell Bench Press', 'Recent records'])
    expect(await settings.getOrInit()).toEqual(before)
  })

  it('no longer offers an exercise whose only workout was removed since the last visit', async () => {
    const { user } = await openCustomize()
    await addExercise(user)
    await waitFor(() => expect(choices()).toHaveLength(2))
    await press(user, 'Back')
    await screen.findByRole('button', { name: 'Done' })

    await workouts.softDelete(`w${in2026(12, 15)}`)
    await addExercise(user)
    await waitFor(() => expect(choices()).toEqual([expect.stringMatching(/^Barbell Bench Press/)]))
  })
})

it('the picker lists exercises with a counted set, latest first, and its search narrows them', async () => {
  await db.customExercises.put({
    id: 'zercher',
    name: 'Zercher Carry',
    primaryMuscles: ['quads'],
    secondaryMuscles: [],
    createdAt: 1,
    updatedAt: 1,
    deletedAt: 9,
  })
  await resetAndHydrateCustomExercises()
  await seedFinishedWorkout(in2026(12, 1), { [SQUAT]: 1, 'cable-lateral-raise': 1 })
  await seedFinishedWorkout(in2026(12, 8), { [BENCH]: 1, 'barbell-shrug': 1 })
  await seedFinishedWorkout(in2026(12, 15), { [SQUAT]: 1, 'barbell-curl': 1, 'pull-up': 1 })
  const logged = (id: string, day: number) => `${id}-${in2026(12, day)}`
  const relog = (id: string, day: number, exerciseId: string) =>
    db.workoutExercises.update(logged(id, day), { exerciseRef: { source: 'custom', exerciseId } })
  await relog('cable-lateral-raise', 1, 'zercher')
  await relog('barbell-shrug', 8, 'gone')
  // Neither a warm-up nor an unchecked set counts.
  await db.sets.update(`${logged('barbell-curl', 15)}-0`, { type: 'warmup' })
  await db.sets.update(`${logged('pull-up', 15)}-0`, { completedAt: undefined })
  window.history.pushState({}, '', '/dashboard/exercise')
  render(<App />)
  const user = userEvent.setup()

  const search = await screen.findByRole('searchbox', { name: 'Search your exercises' })
  const all = [
    expect.stringMatching(/^Barbell Squat\s*15 Dec$/),
    expect.stringMatching(/^Barbell Bench Press\s*8 Dec$/),
    expect.stringMatching(/^Zercher Carry\s*1 Dec$/),
  ]
  await waitFor(() => expect(choices()).toEqual(all))

  await user.type(search, 'pre BEN')
  await waitFor(() => expect(choices()).toEqual([all[1]]))
  await user.clear(search)
  await user.type(search, 'plank')
  expect(await screen.findByText('No exercises match')).toBeInTheDocument()
  expect(choices()).toEqual([])
  await user.click(screen.getByText('Clear search'))
  await waitFor(() => expect(choices()).toEqual(all))
})
