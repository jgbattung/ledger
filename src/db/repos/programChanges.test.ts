import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db/ledger'
import { resetDb } from '@/db/test-utils'
import { programs } from '@/db/repos/programs'
import { sets } from '@/db/repos/sets'
import { workoutExercises, type InsertPosition } from '@/db/repos/workoutExercises'
import { workouts } from '@/db/repos/workouts'
import type { DraftExercise, ProgramDraft } from '@/programs/model'
import { COMPLETE, exercise, seedProgram } from '@/workouts/test-fixtures'

/**
 * LG-085: what a finished workout changed against its program day
 * (`workouts.finish`), and writing the picked changes (`programs.updateDay`).
 */

const ref = (exerciseId: string) => ({ source: 'db' as const, exerciseId })

type Change = { kind: string; exerciseRef?: { exerciseId: string } }

/** Planned rows are told apart by their timestamp, so time passes between steps. */
const later = () => vi.setSystemTime(Date.now() + 60_000)

/**
 * A workout in progress on Push. `exercises` is the day, in order, and Pull has
 * the same first exercise. `rows` are the program rows of Push.
 */
async function startPush(
  exercises: DraftExercise[] = [
    exercise('bench', { ...COMPLETE, notes: 'Pause', warmupSetCount: 1 }),
    exercise('fly', { workingSets: 2, repMin: 12, repMax: 12, rirTarget: 2, restSeconds: 60 }),
  ],
) {
  const seeded = await seedProgram(exercises)
  const draft: ProgramDraft = { ...seeded.draft, isNew: false }
  draft.days[1].exercises.push(exercise(exercises[0].exerciseRef.exerciseId))
  await programs.saveTree(draft)
  const id = await workouts.startFromProgramDay(seeded.programId, seeded.pushId)
  later()
  return { ...seeded, draft, id }
}

/** The row of an exercise in the workout in progress. */
async function rowId(workoutId: string, exerciseId: string) {
  const rows = await workoutExercises.listByWorkout(workoutId)
  return rows.find((row) => row.exerciseRef.exerciseId === exerciseId)!.id
}

async function addSets(workoutId: string, exerciseId: string, count: number) {
  for (let i = 0; i < count; i += 1) await sets.add(await rowId(workoutId, exerciseId))
}

async function removeLastSet(workoutId: string, exerciseId: string) {
  const rows = await sets.listByWorkoutExercise(await rowId(workoutId, exerciseId))
  await sets.patch(rows[rows.length - 1].id, { deletedAt: Date.now() })
}

/** Checks the first sets of an exercise, one per entry of `reps`. */
async function log(workoutId: string, exerciseId: string, reps: number[], weight = 60) {
  const rows = await sets.listByWorkoutExercise(await rowId(workoutId, exerciseId))
  for (const [i, count] of reps.entries()) {
    await sets.patch(rows[i].id, { weight, reps: count })
    await sets.setCompleted(rows[i].id, true)
  }
}

/** Adds an exercise with one checked set per entry of `reps`, and one unchecked set. */
async function addLogged(
  workoutId: string,
  exerciseId: string,
  reps: number[],
  after?: string,
) {
  const position: InsertPosition = after
    ? { kind: 'after', workoutExerciseId: await rowId(workoutId, after) }
    : { kind: 'start' }
  await workoutExercises.insert(workoutId, [ref(exerciseId)], position)
  await addSets(workoutId, exerciseId, reps.length)
  await log(workoutId, exerciseId, reps)
}

const swap = async (workoutId: string, from: string, to: string, mode: 'keep' | 'reset' = 'keep') =>
  workoutExercises.swap(await rowId(workoutId, from), ref(to), mode)

const remove = async (workoutId: string, exerciseId: string) =>
  workoutExercises.remove(await rowId(workoutId, exerciseId))

/** Finishes the workout and returns the changes it reports. */
async function finish(workoutId: string) {
  const result = (await workouts.finish(workoutId)) as { programChanges?: Change[] }
  later()
  return result.programChanges
}

/** Finishes a changed workout whose changes, by kind, must be `kinds`. */
async function finishWith(workoutId: string, kinds: string[]) {
  const changes = await finish(workoutId)
  expect(changes?.map((change) => change.kind)).toEqual(kinds)
  return changes!
}

/** Throws at once, not as a rejection, when the method does not exist. */
const updateDay = (dayId: string, changes: Change[]): Promise<void> =>
  (programs as unknown as { updateDay: (dayId: string, changes: Change[]) => Promise<void> }).updateDay(
    dayId,
    changes,
  )

const dayRows = async (programId: string, dayIndex = 0) =>
  (await programs.loadTree(programId))!.days[dayIndex].exercises

const dayExercises = async (programId: string) =>
  (await dayRows(programId)).map((row) => row.exerciseRef.exerciseId)

/** Every stored row, sync marks included. */
const everything = () => Promise.all(db.tables.map((table) => table.toArray()))

beforeEach(async () => {
  await resetDb()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(1_000_000_000)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('workouts.finish reports what the workout changed in its program day', () => {
  it('reports a swap, sets added and removed, an added and a removed exercise, in workout order', async () => {
    const { id, draft } = await startPush([exercise('bench'), exercise('dip'), exercise('fly')])
    const [bench, dip, fly] = draft.days[0].exercises
    await swap(id, 'bench', 'incline')
    await addSets(id, 'incline', 1)
    await addLogged(id, 'curl', [15, 12], 'incline')
    await remove(id, 'dip')
    await removeLastSet(id, 'fly')

    expect(await finish(id)).toMatchObject([
      { kind: 'swap', programExerciseId: bench.id, from: ref('bench'), to: ref('incline') },
      { kind: 'sets', programExerciseId: bench.id, exerciseRef: ref('bench'), from: 3, to: 4 },
      { kind: 'add', exerciseRef: ref('curl'), workingSets: 2, repMin: 12, repMax: 15 },
      { kind: 'sets', programExerciseId: fly.id, exerciseRef: ref('fly'), from: 3, to: 2 },
      { kind: 'remove', programExerciseId: dip.id, exerciseRef: ref('dip') },
    ])
  })

  it.each<{ name: string; change: (id: string, draft: ProgramDraft) => Promise<unknown> }>([
    {
      name: 'unchecked sets, other weights and other reps',
      change: (id) => log(id, 'bench', [3], 200),
    },
    {
      name: 'an exercise swapped and swapped back',
      change: async (id) => {
        await swap(id, 'bench', 'incline')
        await swap(id, 'incline', 'bench')
      },
    },
    {
      name: 'an added exercise with only a warm-up checked',
      change: async (id) => {
        await workoutExercises.insert(id, [ref('curl')], { kind: 'end' })
        const added = (await workouts.loadSession(id))!.exercises.find(
          (entry) => entry.exercise.exerciseRef.exerciseId === 'curl',
        )!
        await sets.setCompleted(added.warmups[0].id, true)
      },
    },
    {
      name: 'an exercise removed and added again with other sets',
      change: async (id) => {
        await remove(id, 'bench')
        await addLogged(id, 'bench', [5])
      },
    },
    {
      name: 'a changed workout whose day is gone',
      change: async (id, draft) => {
        await addLogged(id, 'curl', [8], 'bench')
        await programs.saveTree({ ...draft, days: draft.days.slice(1) })
      },
    },
    {
      name: 'a changed workout whose program is gone',
      change: async (id, draft) => {
        await addLogged(id, 'curl', [8], 'bench')
        await programs.softDeleteCascade(draft.id)
      },
    },
  ])('reports nothing for $name', async ({ change }) => {
    const { id, draft } = await startPush()
    await change(id, draft)
    expect(await finish(id)).toEqual([])
  })

  it('reports nothing when the same workout is finished again', async () => {
    const { id } = await startPush()
    await swap(id, 'bench', 'incline')
    await finishWith(id, ['swap'])
    expect(await finish(id)).toEqual([])
  })

  it('reports a swap and an addition when the swapped-out exercise is added back', async () => {
    const { id } = await startPush()
    await swap(id, 'bench', 'incline')
    await addLogged(id, 'bench', [8], 'incline')
    expect(await finish(id)).toMatchObject([
      { kind: 'swap', from: ref('bench'), to: ref('incline') },
      { kind: 'add', exerciseRef: ref('bench'), workingSets: 1, repMin: 8, repMax: 8 },
    ])
  })

  it('keeps a set change when the exercise is then swapped with its targets reset', async () => {
    const { id } = await startPush()
    await addSets(id, 'bench', 1)
    await swap(id, 'bench', 'incline', 'reset')
    expect(await finish(id)).toMatchObject([
      { kind: 'swap', to: ref('incline') },
      { kind: 'sets', from: 3, to: 4 },
    ])
  })

  it('caps sets at 20 and reps at 100, and drops a change the cap undoes', async () => {
    const { id } = await startPush([exercise('bench'), exercise('fly', { ...COMPLETE, workingSets: 20 })])
    await addSets(id, 'bench', 18)
    await addSets(id, 'fly', 1)
    await addLogged(id, 'curl', [95, 105, ...Array(19).fill(100)], 'fly')
    expect(await finish(id)).toMatchObject([
      { kind: 'sets', exerciseRef: ref('bench'), from: 3, to: 20 },
      { kind: 'add', exerciseRef: ref('curl'), workingSets: 20, repMin: 95, repMax: 100 },
    ])
  })

  it('reports no set change for a program row edited during the workout', async () => {
    const { id, draft } = await startPush([exercise('bench'), exercise('fly'), exercise('squat')])
    const [bench, fly, squat] = draft.days[0].exercises
    await addSets(id, 'bench', 1)
    await addSets(id, 'fly', 1)
    await addSets(id, 'squat', 1)
    await programs.saveTree({
      ...draft,
      days: [
        {
          ...draft.days[0],
          exercises: [{ ...bench, workingSets: 5 }, { ...fly, exerciseRef: ref('dip') }, squat],
        },
        ...draft.days.slice(1),
      ],
    })
    expect(await finish(id)).toMatchObject([{ kind: 'sets', programExerciseId: squat.id }])
  })
})

describe('programs.updateDay', () => {
  it('writes only the picked changes, to the trained day alone', async () => {
    const { id, programId, pushId, draft } = await startPush([
      exercise('bench', { ...COMPLETE, notes: 'Pause', warmupSetCount: 1 }),
      exercise('fly'),
      exercise('dip'),
      exercise('squat'),
    ])
    const [bench, fly, dip, squat] = draft.days[0].exercises
    await swap(id, 'bench', 'incline')
    await addLogged(id, 'curl', [15, 12], 'incline')
    await addSets(id, 'fly', 1)
    await remove(id, 'dip')
    await remove(id, 'squat')
    const changes = await finishWith(id, ['swap', 'add', 'sets', 'remove', 'remove'])

    const before = await dayRows(programId)
    const pull = await dayRows(programId, 1)
    const untouched = () =>
      Promise.all(
        [db.programs, db.programDays, db.workouts, db.workoutExercises, db.sets].map((table) =>
          table.toArray(),
        ),
      )
    const others = await untouched()
    await db.syncState.clear()
    await updateDay(
      pushId,
      changes.filter((change) => change.exerciseRef?.exerciseId !== 'squat'),
    )

    const after = await dayRows(programId)
    expect(after.map((row) => row.orderIndex)).toEqual([0, 1, 2, 3])
    expect(after[0]).toEqual({
      ...before[0],
      exerciseRef: ref('incline'),
      updatedAt: after[0].updatedAt,
    })
    expect(after[1]).toMatchObject({
      exerciseRef: ref('curl'),
      workingSets: 2,
      repMin: 12,
      repMax: 15,
    })
    expect(after[2]).toMatchObject({ id: fly.id, exerciseRef: ref('fly'), workingSets: 4, repMin: 8 })
    expect(after[3]).toEqual(before[3])
    expect(after[3].id).toBe(squat.id)

    expect(await dayRows(programId, 1)).toEqual(pull)
    expect(await untouched()).toEqual(others)
    const dirty = await db.syncState.toArray()
    expect(dirty.map((row) => `${row.table} ${row.recordId}`).sort()).toEqual(
      [bench.id, after[1].id, fly.id, dip.id].map((rowId) => `programExercises ${rowId}`).sort(),
    )
  })

  it.each([
    { picks: ['press', 'dip', 'curl'], swapped: false, day: ['press', 'bench', 'dip', 'curl', 'fly'] },
    { picks: ['curl'], swapped: false, day: ['bench', 'curl', 'fly'] },
    { picks: ['press', 'curl'], swapped: true, day: ['press', 'incline', 'curl', 'fly'] },
  ])(
    'places $picks where they were trained (swap before them picked: $swapped)',
    async ({ picks, swapped, day }) => {
      const { id, programId, pushId } = await startPush()
      await swap(id, 'bench', 'incline')
      await addLogged(id, 'press', [8])
      await addLogged(id, 'dip', [8], 'incline')
      await addLogged(id, 'curl', [8], 'dip')
      const changes = await finishWith(id, ['add', 'swap', 'add', 'add'])
      await updateDay(
        pushId,
        changes.filter((change) =>
          change.kind === 'swap' ? swapped : picks.includes(change.exerciseRef!.exerciseId),
        ),
      )
      expect(await dayExercises(programId)).toEqual(day)
    },
  )

  it.each([
    { picks: [], exerciseId: 'bench', count: 3 },
    { picks: ['swap'], exerciseId: 'incline', count: 3 },
    { picks: ['sets'], exerciseId: 'bench', count: 4 },
    { picks: ['swap', 'sets'], exerciseId: 'incline', count: 4 },
  ])(
    'with $picks picked of a swap and a set change, the next start has $count sets of $exerciseId',
    async ({ picks, exerciseId, count }) => {
      const { id, programId, pushId } = await startPush()
      await swap(id, 'bench', 'incline')
      await addSets(id, 'incline', 1)
      const changes = await finishWith(id, ['swap', 'sets'])
      await updateDay(
        pushId,
        changes.filter((change) => (picks as string[]).includes(change.kind)),
      )

      const next = (await workouts.loadSession(await workouts.startFromProgramDay(programId, pushId)))!
      expect(next.exercises[0].exercise.exerciseRef.exerciseId).toBe(exerciseId)
      expect(next.exercises[0].sets).toHaveLength(count)
    },
  )

  /** Push with bench swapped and one set longer, and fly removed; then a program edit after Finish. */
  async function finishThenEdit(bench: Partial<DraftExercise>, fly: Partial<DraftExercise>) {
    const { id, programId, pushId, draft } = await startPush()
    await swap(id, 'bench', 'incline')
    await addSets(id, 'incline', 1)
    await remove(id, 'fly')
    const changes = await finishWith(id, ['swap', 'sets', 'remove'])
    const [first, second] = draft.days[0].exercises
    await programs.saveTree({
      ...draft,
      days: [
        { ...draft.days[0], exercises: [{ ...first, ...bench }, { ...second, ...fly }] },
        ...draft.days.slice(1),
      ],
    })
    later()
    const pick = (...kinds: string[]) => changes.filter((change) => kinds.includes(change.kind))
    return { programId, pushId, pick }
  }

  it.each<{ edit: string; bench?: Partial<DraftExercise>; fly?: Partial<DraftExercise>; picks: string[] }>([
    { edit: 'the sets of a row with a set change', bench: { workingSets: 5 }, picks: ['sets', 'remove'] },
    { edit: 'the exercise of a swapped row', bench: { exerciseRef: ref('dip') }, picks: ['swap', 'remove'] },
    { edit: 'the sets of a removed row', fly: { workingSets: 5 }, picks: ['swap', 'remove'] },
    { edit: 'the reps of a removed row', fly: { repMax: 15 }, picks: ['swap', 'remove'] },
    { edit: 'the RIR of a removed row', fly: { rirTarget: 0 }, picks: ['swap', 'remove'] },
    { edit: 'the rest of a removed row', fly: { restSeconds: 120 }, picks: ['swap', 'remove'] },
  ])('writes nothing when $edit was edited after Finish', async ({ bench = {}, fly = {}, picks }) => {
    const { pushId, pick } = await finishThenEdit(bench, fly)
    const before = await everything()
    await expect(updateDay(pushId, pick(...picks))).rejects.toThrow()
    expect(await everything()).toEqual(before)
  })

  it('keeps other targets edited after Finish when it writes a swap and a set change', async () => {
    const { programId, pushId, pick } = await finishThenEdit({ repMax: 15, restSeconds: 120 }, {})
    await updateDay(pushId, pick('swap', 'sets'))
    expect((await dayRows(programId))[0]).toMatchObject({
      exerciseRef: ref('incline'),
      workingSets: 4,
      repMin: 8,
      repMax: 15,
      restSeconds: 120,
    })
  })
})
