import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@/App'
import { BODY, DELT_CLIPS } from '@/components/library/bodyPaths'
import { db } from '@/db/ledger'
import { settings } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { Set as SetRecord, Workout } from '@/db/types'
import type { Muscle } from '@/exercises/types'
import { resetAndHydrateCustomExercises } from '@/test/customExercises'

const base = { createdAt: 1, updatedAt: 1, deletedAt: null }
const MINUTE = 60_000
const at = (month: number, day: number, hour = 18, minute = 0) =>
  new Date(2026, month - 1, day, hour, minute).getTime()

type LoggedExercise = {
  id: string
  source?: 'db' | 'custom'
  sets: Partial<SetRecord>[]
}

/** `count` checked working sets. */
const checked = (count: number, weight = 20, reps = 10): Partial<SetRecord>[] =>
  Array.from({ length: count }, () => ({ weight, reps, completedAt: 1 }))

const bench: LoggedExercise = { id: 'barbell-bench-press', sets: checked(1) }

/** Stores one workout, finished after an hour unless the overrides say otherwise. */
async function seedWorkout(
  workout: Pick<Workout, 'id' | 'name' | 'startedAt'> & Partial<Workout>,
  exercises: LoggedExercise[] = [bench],
) {
  await db.workouts.put({
    ...base,
    status: 'finished',
    finishedAt: workout.startedAt + 60 * MINUTE,
    ...workout,
  })
  for (const [i, { id, source = 'db', sets }] of exercises.entries()) {
    const workoutExerciseId = `${workout.id}-${i}`
    await db.workoutExercises.put({
      ...base,
      id: workoutExerciseId,
      workoutId: workout.id,
      orderIndex: i,
      exerciseRef: { source, exerciseId: id },
    })
    await db.sets.bulkPut(
      sets.map((set, n) => ({
        ...base,
        id: `${workoutExerciseId}-${n}`,
        workoutExerciseId,
        orderIndex: n,
        type: 'working' as const,
        weight: 20,
        reps: 10,
        rir: 1,
        rirIsPlus: false,
        ...set,
      })),
    )
  }
}

const rows = () => [...document.querySelectorAll<HTMLElement>('a[href^="/workouts/"]')]
const row = (id: string) => document.querySelector<HTMLElement>(`a[href="/workouts/${id}"]`)!

/** Waits until the list shows exactly these workouts, in this order. */
const expectList = (ids: string[]) =>
  waitFor(() =>
    expect(rows().map((link) => link.getAttribute('href'))).toEqual(
      ids.map((id) => `/workouts/${id}`),
    ),
  )

/** Opens the page through the app's own routes and waits for the full list. */
async function openHistory(ids: string[]) {
  render(<App />)
  await expectList(ids)
  return userEvent.setup()
}

async function search(user: ReturnType<typeof userEvent.setup>, query: string) {
  const field = screen.getByRole('searchbox', { name: 'Search workouts' })
  await user.clear(field)
  await user.type(field, query)
}

/** Opens the program filter and returns its sheet. */
async function openProgramFilter(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Program' }))
  return within(await screen.findByRole('dialog', { name: 'Program' }))
}

beforeEach(async () => {
  await resetDb()
  await resetAndHydrateCustomExercises()
  // jsdom has no IntersectionObserver; tests/e2e/history.spec.ts covers the rows it adds.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  window.history.pushState({}, '', '/history')
})

describe('History list', () => {
  it('lists only finished, non-deleted workouts, newest first, under the month they started in', async () => {
    // Started in November, finished in December.
    await seedWorkout({ id: 'late', name: 'Late', startedAt: at(11, 30, 23, 30) })
    await seedWorkout({ id: 'newest', name: 'Pull', startedAt: at(12, 24) })
    await seedWorkout({ id: 'older', name: 'Push', startedAt: at(12, 3) })
    await seedWorkout({ id: 'deleted', name: 'Gone', startedAt: at(12, 10), deletedAt: 5 })
    await seedWorkout({ id: 'thrown', name: 'Thrown', startedAt: at(12, 11), status: 'discarded' })
    await seedWorkout({
      id: 'running',
      name: 'Running',
      startedAt: at(12, 25),
      finishedAt: undefined,
      status: 'in_progress',
    })

    await openHistory(['newest', 'older', 'late'])

    const months = screen.getAllByRole('heading', { level: 2 })
    const monthOf = (id: string) =>
      months
        .filter(
          (month) =>
            month.compareDocumentPosition(row(id)) & Node.DOCUMENT_POSITION_FOLLOWING,
        )
        .at(-1)
    expect(months).toHaveLength(2)
    expect(monthOf('newest')).toHaveTextContent('December 2026')
    expect(monthOf('older')).toHaveTextContent('December 2026')
    expect(monthOf('late')).toHaveTextContent('November 2026')
    expect(document.body).toHaveTextContent(/December 2026\s*2 workouts/)
    expect(document.body).toHaveTextContent(/November 2026\s*1 workout(?!s)/)
  })

  it.each([
    ['kg', '2 sets · 2,000 kg · 1h 10m'],
    ['lb', '2 sets · 4,409 lb · 1h 10m'],
  ] as const)('a row totals its checked working sets in %s', async (unit, totals) => {
    await settings.getOrInit()
    await settings.update({ unit })
    const startedAt = at(12, 24)
    await seedWorkout(
      {
        id: 'w1',
        name: 'Push',
        programName: 'PPL',
        startedAt,
        finishedAt: startedAt + 70 * MINUTE,
      },
      [
        {
          id: 'barbell-bench-press',
          sets: [
            { type: 'warmup', weight: 50, reps: 10, completedAt: 1 },
            ...checked(2, 100, 10),
            { weight: 100, reps: 10 },
          ],
        },
      ],
    )

    await openHistory(['w1'])

    await waitFor(() => expect(row('w1')).toHaveTextContent(totals))
    expect(row('w1')).toHaveTextContent(/24.*Thu.*Push.*PPL/i)
  })
})

describe('History search', () => {
  it('finds a workout by part of its own name, ignoring case', async () => {
    await seedWorkout({ id: 'heavy', name: 'Heavy Push', startedAt: at(12, 2) })
    await seedWorkout({ id: 'pull', name: 'Pull', startedAt: at(12, 1) })
    const user = await openHistory(['heavy', 'pull'])

    await search(user, 'hEAv')

    await expectList(['heavy'])
  })

  it('finds a workout by partly typed words of one exercise name and shows that name', async () => {
    await seedWorkout({ id: 'incline', name: 'A', startedAt: at(12, 3) }, [
      { id: 'barbell-squat', sets: checked(1) },
      { id: 'incline-barbell-bench-press', sets: checked(1) },
    ])
    // Holds both words of the second query, but in two different names.
    await seedWorkout({ id: 'split', name: 'B', startedAt: at(12, 2) }, [
      { id: 'incline-dumbbell-press', sets: checked(1) },
      { id: 'barbell-bench-press', sets: checked(1) },
    ])
    await seedWorkout({ id: 'curls', name: 'C', startedAt: at(12, 1) }, [
      { id: 'hammer-curls', sets: checked(1) },
    ])
    const user = await openHistory(['incline', 'split', 'curls'])

    await search(user, 'INC')
    await expectList(['incline', 'split'])
    expect(row('incline')).toHaveTextContent('Incline Barbell Bench Press')
    expect(row('incline')).not.toHaveTextContent('Barbell Squat')

    await search(user, 'ben inc')
    await expectList(['incline'])

    await search(user, 'curl')
    await expectList(['curls'])
  })

  it('finds a workout by a custom exercise that was deleted since', async () => {
    await db.customExercises.put({
      ...base,
      id: 'zercher',
      name: 'Zercher Carry',
      primaryMuscles: ['quads'],
      secondaryMuscles: [],
      deletedAt: 9,
    })
    await resetAndHydrateCustomExercises()
    await seedWorkout({ id: 'carry', name: 'Odd lifts', startedAt: at(12, 2) }, [
      { id: 'zercher', source: 'custom', sets: checked(1) },
    ])
    await seedWorkout({ id: 'push', name: 'Push', startedAt: at(12, 1) })
    const user = await openHistory(['carry', 'push'])

    await search(user, 'zerch')

    await expectList(['carry'])
    expect(row('carry')).toHaveTextContent('Zercher Carry')
  })
})

describe('History program filter', () => {
  const squat: LoggedExercise = { id: 'barbell-squat', sets: checked(1) }

  /** Three trained programs (live, archived, deleted) and one never trained. */
  async function seedPrograms() {
    const program = {
      ...base,
      isActive: false,
      isArchived: false,
      currentDayIndex: 0,
      currentCycleIndex: 0,
    }
    await db.programs.bulkPut([
      { ...program, id: 'live', name: 'Current Plan', isActive: true },
      { ...program, id: 'archived', name: 'Summer Plan', isArchived: true },
      { ...program, id: 'deleted', name: 'Old Split', deletedAt: 9 },
      { ...program, id: 'untrained', name: 'Someday Plan' },
    ])
    const live = { programId: 'live', programName: 'Current Plan' }
    const archived = { programId: 'archived', programName: 'Summer Plan' }
    const deleted = { programId: 'deleted', programName: 'Old Split' }
    await seedWorkout({ id: 'live-legs', name: 'Legs', startedAt: at(12, 5), ...live }, [squat])
    await seedWorkout({ id: 'summer', name: 'Push', startedAt: at(12, 4), ...archived })
    await seedWorkout({ id: 'old-push', name: 'Push', startedAt: at(12, 3), ...deleted })
    await seedWorkout({ id: 'old-legs', name: 'Legs', startedAt: at(12, 2), ...deleted }, [squat])
  }
  const ALL = ['live-legs', 'summer', 'old-push', 'old-legs']

  it('offers every trained program, tagging the archived and the deleted one', async () => {
    await seedPrograms()
    const user = await openHistory(ALL)

    const sheet = await openProgramFilter(user)

    expect(sheet.getByRole('button', { name: /Current Plan/ })).not.toHaveTextContent(
      /Archived|Deleted/,
    )
    expect(sheet.getByRole('button', { name: /Summer Plan/ })).toHaveTextContent('Archived')
    expect(sheet.getByRole('button', { name: /Old Split/ })).toHaveTextContent('Deleted')
    expect(sheet.queryByRole('button', { name: /Someday Plan/ })).toBeNull()
  })

  it('shows only the workouts of a deleted program, and combines with search', async () => {
    await seedPrograms()
    const user = await openHistory(ALL)

    const sheet = await openProgramFilter(user)
    await user.click(sheet.getByRole('button', { name: /Old Split/ }))
    await expectList(['old-push', 'old-legs'])

    await search(user, 'squat')
    await expectList(['old-legs'])
  })

  it('names the query and program when nothing matches, and clearing each brings the list back', async () => {
    await seedPrograms()
    const user = await openHistory(ALL)

    await search(user, 'zercher')
    expect(await screen.findByText('No workouts match')).toBeInTheDocument()
    expect(
      screen.getByText('Nothing logged with "zercher" in its name or exercises.'),
    ).toBeInTheDocument()
    await user.click(screen.getByText('Clear search'))
    await expectList(ALL)

    const sheet = await openProgramFilter(user)
    await user.click(sheet.getByRole('button', { name: /Old Split/ }))
    await search(user, 'zercher')
    expect(
      await screen.findByText(
        'Nothing logged in Old Split with "zercher" in its name or exercises.',
      ),
    ).toBeInTheDocument()
    await user.click(screen.getByText('Clear search'))
    await expectList(['old-push', 'old-legs'])
    await user.click(screen.getByRole('button', { name: 'Clear Program filter' }))
    await expectList(ALL)
  })
})

it('History with no finished workouts says so and offers no search or filter', async () => {
  render(<App />)

  expect(await screen.findByText('No workouts yet')).toBeInTheDocument()
  expect(screen.getByText('Finish a workout and it shows up here.')).toBeInTheDocument()
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Program' })).toBeNull()
})

describe('History row body map', () => {
  type Shape = { muscle: string; heat: string; outline: string; clip: string[] | null }
  const sorted = (shapes: Shape[]) =>
    shapes.sort((a, b) => (a.muscle + a.outline).localeCompare(b.muscle + b.outline))
  const outline = (d: string) => d.replace(/\s+/g, '')

  /** Every trained shape drawn in a row, with the polygons that clip it. */
  function drawnShapes(link: HTMLElement): Shape[] {
    return sorted(
      [...link.querySelectorAll('[data-muscle]')].map((el) => {
        const clipId = el.getAttribute('clip-path')?.match(/^url\(#(.+)\)$/)?.[1]
        const clip = clipId ? link.querySelector(`[id="${clipId}"]`) : null
        return {
          muscle: el.getAttribute('data-muscle')!,
          heat: `${el.getAttribute('data-heat')} ${el.outerHTML.match(/--heat-\w+/)?.[0]}`,
          outline: outline(el.getAttribute('d') ?? ''),
          clip: clip
            ? [...clip.querySelectorAll('polygon')].map((shape) => shape.getAttribute('points')!)
            : null,
        }
      }),
    )
  }

  /** The approved drawing's shapes for these muscles, front and back. */
  function approvedShapes(heat: Partial<Record<Muscle, number>>): Shape[] {
    return sorted(
      Object.entries(heat).flatMap(([muscle, step]) => {
        const clip = muscle in DELT_CLIPS ? DELT_CLIPS[muscle as keyof typeof DELT_CLIPS] : null
        return [BODY.front, BODY.back].flatMap(({ regions }) =>
          regions
            .filter(({ part }) => part === (clip ? 'delts' : muscle))
            .map(({ d }) => ({
              muscle,
              heat: `${step} --heat-${step}`,
              outline: outline(d.join('')),
              clip: clip ? [...clip] : null,
            })),
        )
      }),
    )
  }

  it("fills each trained muscle at that workout's level, no other muscle, and names them in text", async () => {
    await seedWorkout({ id: 'side', name: 'Side', startedAt: at(12, 2) }, [
      { id: 'barbell-bench-press', sets: checked(2) },
      { id: 'cable-lateral-raise', sets: checked(4) },
      { id: 'rope-triceps-pushdown', sets: checked(7) },
    ])
    await seedWorkout({ id: 'front', name: 'Front', startedAt: at(12, 1) }, [
      { id: 'barbell-shoulder-press', sets: checked(3) },
    ])
    await openHistory(['side', 'front'])

    expect(drawnShapes(row('side'))).toEqual(
      approvedShapes({ chest: 1, 'side delts': 2, triceps: 3 }),
    )
    expect(drawnShapes(row('front'))).toEqual(approvedShapes({ 'front delts': 1 }))
    expect(row('side')).toHaveTextContent('Muscles: Triceps 7, Side delts 4, Chest 2')
    expect(row('front')).toHaveTextContent('Muscles: Front delts 3')

    // What is left of the figure carries no training colour.
    for (const id of ['side', 'front']) {
      const rest = row(id).cloneNode(true) as HTMLElement
      rest.querySelectorAll('[data-muscle]').forEach((el) => el.remove())
      expect(rest.innerHTML).toContain('--heat-0')
      expect(rest.innerHTML).not.toMatch(/--heat-[123]/)
    }
  })
})
