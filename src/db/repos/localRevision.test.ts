import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/ledger'
import { customExercises, dataTransfer, programs, sets, settings, workouts } from '@/db/repos'
import { resetDb } from '@/db/test-utils'
import type { Settings } from '@/db/types'
import { programTreeToDraft } from '@/programs/model'
import { seedProgram } from '@/routes/editorTestUtils'

/** The local revision that guards a restore: every user edit moves it, nothing else does. */

type Device = { generation: string; revision: number }

const storedDevice = async () =>
  ((await db.settings.get('settings')) as (Settings & { device?: Device }) | undefined)?.device

/** Every row of every table, the outbox included. */
async function readDatabase() {
  const entries = await Promise.all(
    db.tables.map(async (table) => [table.name, await table.toArray()] as const),
  )
  return Object.fromEntries(entries)
}

const forced = () => {
  throw new Error('forced')
}

/** Runs `write` while every new or changed row of `table` is refused. */
async function whileRefusing(table: typeof db.settings | typeof db.syncState, write: () => Promise<unknown>) {
  const { creating, updating } = { creating: table.hook('creating'), updating: table.hook('updating') }
  creating.subscribe(forced)
  updating.subscribe(forced)
  try {
    return await write().then(
      () => 'committed',
      () => 'rejected',
    )
  } finally {
    creating.unsubscribe(forced)
    updating.unsubscribe(forced)
  }
}

const EXERCISE = { name: 'SSB Squat', primaryMuscles: ['quads' as const], secondaryMuscles: [] }

beforeEach(async () => {
  await resetDb()
})

describe('local revision', () => {
  /** An active program with a workout in progress, and a custom exercise. */
  async function fillPhone() {
    await settings.getOrInit()
    const programId = await seedProgram(
      'PPL',
      [{ name: 'Push', ids: ['barbell-bench-press'] }, { name: 'Pull', ids: ['pull-up'] }],
      { activate: true },
    )
    const tree = (await programs.loadTree(programId))!
    const workoutId = await workouts.startFromProgramDay(programId, tree.days[0].day.id)
    const exercise = await customExercises.create(EXERCISE)
    const [set] = await db.sets.toArray()
    return { tree, workoutId, exerciseId: exercise.id, setId: set.id }
  }
  type Phone = Awaited<ReturnType<typeof fillPhone>>

  it.each<{ edit: string; write: (phone: Phone) => Promise<unknown> }>([
    { edit: 'a create', write: () => customExercises.create(EXERCISE) },
    { edit: 'an update', write: ({ exerciseId }) => customExercises.update(exerciseId, { name: 'Box squat' }) },
    { edit: 'a soft delete', write: ({ exerciseId }) => customExercises.softDelete(exerciseId) },
    { edit: 'a program save', write: ({ tree }) => programs.saveTree({ ...programTreeToDraft(tree), name: 'Renamed' }) },
    { edit: 'a set edit', write: ({ setId }) => sets.patch(setId, { weight: 62.5, reps: 8 }) },
    { edit: 'a finish', write: ({ workoutId }) => workouts.finish(workoutId) },
    { edit: 'a preference', write: () => settings.update({ unit: 'lb' }) },
  ])('advances with $edit, and neither is stored when the other cannot be', async ({ write }) => {
    const phone = await fillPhone()
    const before = await readDatabase()
    const device = await storedDevice()

    expect(await whileRefusing(db.settings, () => write(phone))).toBe('rejected')
    expect(await readDatabase()).toEqual(before)
    expect(await whileRefusing(db.syncState, () => write(phone))).toBe('rejected')
    expect(await readDatabase()).toEqual(before)

    await write(phone)
    expect(await readDatabase()).not.toEqual(before)
    const after = await storedDevice()
    expect(after).toEqual({ generation: device?.generation, revision: expect.any(Number) })
    expect(after!.revision).toBeGreaterThan(device!.revision)
  })

  it('is not added by opening or exporting a launch database, only by the first edit', async () => {
    const { device: _device, ...launchRow } = (await settings.getOrInit()) as Settings & { device?: Device }
    await db.settings.put(launchRow)

    await settings.getOrInit()
    await dataTransfer.exportSnapshot()
    expect(await db.settings.toArray()).toEqual([launchRow])

    await customExercises.create(EXERCISE)
    expect(await storedDevice()).toEqual({ generation: expect.any(String), revision: 1 })
  })

  describe('after an erase, before the settings are created again', () => {
    const edits = [
      {
        edit: 'a custom exercise',
        write: () => customExercises.create(EXERCISE),
        stored: async () => (await customExercises.list()).map((row) => row.name),
        expected: ['SSB Squat'],
      },
      {
        edit: 'a preference',
        write: () => settings.update({ unit: 'lb' }),
        stored: async () => (await db.settings.toArray()).map((row) => row.unit),
        expected: ['lb'],
      },
    ]

    it.each(edits)('$edit is stored and starts a new generation', async ({ write, stored, expected }) => {
      await customExercises.create(EXERCISE)
      const erased = await storedDevice()
      await dataTransfer.eraseAll()

      await write()

      expect(await stored()).toEqual(expected)
      const device = await storedDevice()
      expect(device).toEqual({ generation: expect.any(String), revision: expect.any(Number) })
      expect(device!.generation).not.toBe(erased!.generation)
      expect(device!.revision).toBeGreaterThan(0)

      await settings.getOrInit()
      expect(await storedDevice()).toEqual(device)
    })

    it.each(edits)('$edit leaves nothing behind when the settings cannot be written', async ({ write }) => {
      await dataTransfer.eraseAll()

      expect(await whileRefusing(db.settings, write)).toBe('rejected')

      for (const [table, rows] of Object.entries(await readDatabase())) expect(rows, table).toEqual([])
    })
  })
})
