import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db/ledger'
import { newId } from '@/db/ids'
import { resetDb } from '@/db/test-utils'
import { programs } from '@/db/repos/programs'
import { programDays } from '@/db/repos/programDays'
import { programExercises } from '@/db/repos/programExercises'
import { workouts } from '@/db/repos/workouts'
import { workoutExercises } from '@/db/repos/workoutExercises'
import { sets } from '@/db/repos/sets'
import { programTreeToDraft } from '@/programs/model'
import { useProgramDraftStore } from '@/stores/programDraftStore'
import type { DraftExercise, ProgramDraft } from '@/programs/model'
import type { ExerciseRef, Program } from '@/db/types'

const ref = (exerciseId: string) => ({ source: 'db' as const, exerciseId })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const COMPLETE = { workingSets: 3, repMin: 8, repMax: 12 }

function exercise(exerciseId: string, targets: Partial<DraftExercise> = COMPLETE): DraftExercise {
  return { id: newId(), exerciseRef: ref(exerciseId), ...targets }
}

function pplDraft(): ProgramDraft {
  return {
    id: newId(),
    isNew: true,
    name: 'PPL',
    notes: 'Six days',
    isActive: false,
    isArchived: false,
    days: [
      { id: newId(), name: 'Push', notes: 'heavy', exercises: [exercise('a'), exercise('b')] },
      { id: newId(), name: 'Pull', exercises: [exercise('c')] },
      { id: newId(), name: 'Legs', exercises: [exercise('d')] },
      { id: newId(), name: 'Rest', exercises: [] },
    ],
  }
}

async function insertProgram(name: string, patch: Partial<Program> = {}) {
  return programs.create({
    name,
    isActive: false,
    isArchived: false,
    currentDayIndex: 0,
    currentCycleIndex: 0,
    ...patch,
  })
}

describe('programs repo', () => {
  beforeEach(async () => {
    await resetDb()
  })

  it('setActive enforces at most one active program', async () => {
    const programA = await programs.create({
      name: 'Program A',
      isActive: true,
      isArchived: false,
      currentDayIndex: 0,
      currentCycleIndex: 0,
    })
    const programB = await programs.create({
      name: 'Program B',
      isActive: false,
      isArchived: false,
      currentDayIndex: 0,
      currentCycleIndex: 0,
    })

    await db.syncState.clear()
    await programs.setActive(programB.id)

    const refreshedA = await programs.get(programA.id)
    const refreshedB = await programs.get(programB.id)
    expect(refreshedA?.isActive).toBe(false)
    expect(refreshedB?.isActive).toBe(true)

    const dirtyA = await db.syncState.get(['programs', programA.id])
    const dirtyB = await db.syncState.get(['programs', programB.id])
    expect(dirtyA).toBeDefined()
    expect(dirtyB).toBeDefined()
  })

  it('saveTree creates a 4-day tree and loadTree round-trips it', async () => {
    const draft = pplDraft()
    draft.days[0].exercises[0] = exercise('a', {})
    await programs.saveTree(draft)

    const tree = await programs.loadTree(draft.id)
    expect(tree?.program).toMatchObject({ name: 'PPL', notes: 'Six days', isActive: false })
    expect(tree?.days.map((d) => d.day.name)).toEqual(['Push', 'Pull', 'Legs', 'Rest'])
    expect(tree?.days.map((d) => d.day.orderIndex)).toEqual([0, 1, 2, 3])
    expect(tree?.days[0].day.notes).toBe('heavy')
    expect(tree?.days[3].exercises).toHaveLength(0)
    expect(tree?.days[0].exercises.map((e) => e.exerciseRef.exerciseId)).toEqual(['a', 'b'])
    expect(tree?.days[0].exercises[0].repMin).toBeUndefined()
    expect(tree?.days[0].exercises[0].workingSets).toBeUndefined()
    expect(tree?.days[0].exercises[1]).toMatchObject(COMPLETE)
    expect(tree?.days.every((d) => d.day.isRestDay === undefined)).toBe(true)

    const draftBack = programTreeToDraft(tree!)
    expect(draftBack.days.map((d) => d.exercises.length)).toEqual([2, 1, 1, 0])
  })

  it('saveTree reorders, removes and renames; removed rows soft-delete and untouched rows are not rewritten', async () => {
    const draft = pplDraft()
    await programs.saveTree(draft)
    const [push, pull, legs, rest] = draft.days
    const legsRowBefore = await db.programDays.get(legs.id)
    const legsExerciseBefore = await db.programExercises.get(legs.exercises[0].id)
    await wait(5)

    const edited: ProgramDraft = {
      ...draft,
      name: 'Renamed',
      days: [legs, { ...push, exercises: [push.exercises[1]] }, rest],
    }
    await programs.saveTree(edited)

    const tree = await programs.loadTree(draft.id)
    expect(tree?.program.name).toBe('Renamed')
    expect(tree?.days.map((d) => d.day.name)).toEqual(['Legs', 'Push', 'Rest'])
    expect(tree?.days.map((d) => d.day.orderIndex)).toEqual([0, 1, 2])
    expect(tree?.days[1].exercises.map((e) => e.exerciseRef.exerciseId)).toEqual(['b'])

    expect((await db.programDays.get(pull.id))?.deletedAt).not.toBeNull()
    expect((await db.programExercises.get(pull.exercises[0].id))?.deletedAt).not.toBeNull()
    expect((await db.programExercises.get(push.exercises[0].id))?.deletedAt).not.toBeNull()

    // Legs moved from position 2 to 0 so it is rewritten; its exercise is untouched.
    expect((await db.programDays.get(legs.id))?.updatedAt).toBeGreaterThan(legsRowBefore!.updatedAt)
    expect((await db.programExercises.get(legs.exercises[0].id))?.updatedAt).toBe(
      legsExerciseBefore!.updatedAt,
    )

    // A repeat save with no changes writes nothing.
    const daysSnapshot = await db.programDays.toArray()
    const exercisesSnapshot = await db.programExercises.toArray()
    const programSnapshot = await db.programs.toArray()
    await wait(5)
    await programs.saveTree(edited)
    expect(await db.programDays.toArray()).toEqual(daysSnapshot)
    expect(await db.programExercises.toArray()).toEqual(exercisesSnapshot)
    expect(await db.programs.toArray()).toEqual(programSnapshot)
  })

  it('removing a day soft-deletes its programExercises and loadTree omits them', async () => {
    const draft = pplDraft()
    await programs.saveTree(draft)
    const [push, pull, legs, rest] = draft.days
    await programs.saveTree({ ...draft, days: [push, legs, rest] })

    for (const row of pull.exercises) {
      expect((await db.programExercises.get(row.id))?.deletedAt).not.toBeNull()
    }
    expect((await db.programDays.get(pull.id))?.deletedAt).not.toBeNull()
    const tree = await programs.loadTree(draft.id)
    expect(tree?.days.map((d) => d.day.name)).toEqual(['Push', 'Legs', 'Rest'])
    const loadedIds = tree!.days.flatMap((d) => d.exercises.map((e) => e.id))
    expect(loadedIds).not.toContain(pull.exercises[0].id)
    expect((await db.programExercises.get(push.exercises[0].id))?.deletedAt).toBeNull()
  })

  it('clearing program and day notes through the store is not a change', async () => {
    const draft = pplDraft()
    delete draft.notes
    delete draft.days[0].notes
    await programs.saveTree(draft)
    const programBefore = await db.programs.get(draft.id)
    const dayBefore = await db.programDays.get(draft.days[0].id)
    await wait(5)

    // The store normalises "" to absent, so type-then-clear leaves the draft unchanged.
    const store = useProgramDraftStore
    store.getState().reset()
    expect(await store.getState().load(draft.id)).toBe(true)
    store.getState().setNotes('x')
    store.getState().setDayNotes(draft.days[0].id, 'y')
    store.getState().setNotes('')
    store.getState().setDayNotes(draft.days[0].id, '')
    await programs.saveTree(store.getState().draft!)
    store.getState().reset()

    expect(await db.programs.get(draft.id)).toEqual(programBefore)
    expect(await db.programDays.get(draft.days[0].id)).toEqual(dayBefore)
  })

  it('saveTree on a soft-deleted program rejects with "Program not found" and writes nothing', async () => {
    const draft = pplDraft()
    await programs.saveTree(draft)
    await programs.softDeleteCascade(draft.id)
    const programRows = await db.programs.toArray()
    const dayRows = await db.programDays.toArray()
    const exerciseRows = await db.programExercises.toArray()
    const syncRows = await db.syncState.toArray()
    await wait(5)

    const edited: ProgramDraft = { ...draft, name: 'Zombie', days: [{ id: newId(), name: 'New', exercises: [exercise('z')] }] }
    await expect(programs.saveTree(edited)).rejects.toThrow('Program not found')

    expect(await db.programs.toArray()).toEqual(programRows)
    expect(await db.programDays.toArray()).toEqual(dayRows)
    expect(await db.programExercises.toArray()).toEqual(exerciseRows)
    expect(await db.syncState.toArray()).toEqual(syncRows)
  })

  it('marks every written row dirty in syncState', async () => {
    const draft = pplDraft()
    await programs.saveTree(draft)
    const expected = [
      ['programs', draft.id],
      ...draft.days.map((d) => ['programDays', d.id]),
      ...draft.days.flatMap((d) => d.exercises.map((e) => ['programExercises', e.id])),
    ]
    for (const [table, id] of expected) {
      expect(await db.syncState.get([table, id]), `${table}:${id}`).toBeDefined()
    }
  })

  it('saveTree with activate leaves exactly one active program', async () => {
    const other = await insertProgram('Other', { isActive: true })
    const draft = pplDraft()
    await programs.saveTree(draft, { activate: true })

    const live = await programs.listLive()
    expect(live.filter((p) => p.isActive).map((p) => p.id)).toEqual([draft.id])
    expect((await programs.get(other.id))?.isActive).toBe(false)
  })

  it('saveTree refuses to activate an archived program', async () => {
    const draft = pplDraft()
    await programs.saveTree(draft)
    await programs.archive(draft.id)
    await expect(programs.saveTree(draft, { activate: true })).rejects.toThrow()
  })

  it('saveTree with activate rejects a draft with missing targets and changes nothing active', async () => {
    const other = await insertProgram('Other', { isActive: true })
    const draft = pplDraft()
    draft.days[1].exercises[0] = exercise('c', { workingSets: 3, repMin: 8 })

    await expect(programs.saveTree(draft, { activate: true })).rejects.toThrow(
      'Programs with missing targets cannot be activated',
    )
    expect(await programs.get(draft.id)).toBeUndefined()
    expect((await programs.get(other.id))?.isActive).toBe(true)

    await programs.saveTree(draft)
    expect((await programs.get(draft.id))?.isActive).toBe(false)
    expect((await programs.get(other.id))?.isActive).toBe(true)
  })

  it('setActive rejects a program with missing targets and accepts a complete one', async () => {
    const draft = pplDraft()
    draft.days[0].exercises[1] = exercise('b', {})
    await programs.saveTree(draft)

    await expect(programs.setActive(draft.id)).rejects.toThrow(
      'Programs with missing targets cannot be activated',
    )
    expect((await programs.get(draft.id))?.isActive).toBe(false)

    draft.days[0].exercises[1] = { ...draft.days[0].exercises[1], ...COMPLETE }
    await programs.saveTree(draft)
    await programs.setActive(draft.id)
    expect((await programs.get(draft.id))?.isActive).toBe(true)
  })

  it('setActive ignores soft-deleted incomplete exercises', async () => {
    const draft = pplDraft()
    draft.days[0].exercises.push(exercise('z', {}))
    await programs.saveTree(draft)
    draft.days[0].exercises.pop()
    await programs.saveTree(draft)
    await programs.setActive(draft.id)
    expect((await programs.get(draft.id))?.isActive).toBe(true)
  })

  it('setActive on an archived program throws', async () => {
    const archived = await insertProgram('Old', { isArchived: true })
    await expect(programs.setActive(archived.id)).rejects.toThrow()
    expect((await programs.get(archived.id))?.isActive).toBe(false)
  })

  it('archive and softDeleteCascade clear isActive; deactivate and unarchive flip flags', async () => {
    const a = await insertProgram('A', { isActive: true })
    await programs.deactivate(a.id)
    expect((await programs.get(a.id))?.isActive).toBe(false)

    await programs.setActive(a.id)
    await programs.archive(a.id)
    expect(await programs.get(a.id)).toMatchObject({ isActive: false, isArchived: true })
    await programs.unarchive(a.id)
    expect((await programs.get(a.id))?.isArchived).toBe(false)

    const b = pplDraft()
    await programs.saveTree(b, { activate: true })
    await programs.softDeleteCascade(b.id)
    expect((await db.programs.get(b.id))?.isActive).toBe(false)
  })

  it('softDeleteCascade hides the program, days and exercises from every list method', async () => {
    const draft = pplDraft()
    await programs.saveTree(draft)
    await programs.softDeleteCascade(draft.id)

    expect(await programs.get(draft.id)).toBeUndefined()
    expect((await programs.listLive()).map((p) => p.id)).not.toContain(draft.id)
    expect(await programs.loadTree(draft.id)).toBeUndefined()
    expect(await programs.listTrees()).toEqual([])
    expect(await programDays.listByProgram(draft.id)).toEqual([])
    for (const day of draft.days) {
      expect(await programExercises.listByDay(day.id)).toEqual([])
    }
    expect(await db.syncState.get(['programs', draft.id])).toBeDefined()
  })

  it('HISTORY GUARD: archive and softDeleteCascade never touch workouts, workoutExercises or sets', async () => {
    const draft = pplDraft()
    await programs.saveTree(draft)
    const workout = await workouts.create({
      programId: draft.id,
      programDayId: draft.days[0].id,
      name: 'Push',
      startedAt: 1,
      finishedAt: 2,
      status: 'finished',
    })
    const workoutExercise = await workoutExercises.create({
      workoutId: workout.id,
      orderIndex: 0,
      exerciseRef: ref('a'),
    })
    const set = await sets.create({
      workoutExerciseId: workoutExercise.id,
      orderIndex: 0,
      type: 'working',
      weight: 100,
      reps: 5,
      rir: 1,
      rirIsPlus: false,
    })
    await wait(5)

    await programs.archive(draft.id)
    await programs.softDeleteCascade(draft.id)

    expect(await workouts.get(workout.id)).toEqual(workout)
    expect(await workoutExercises.get(workoutExercise.id)).toEqual(workoutExercise)
    expect(await sets.get(set.id)).toEqual(set)
  })
})

describe('programs rotation (LG-021)', () => {
  beforeEach(async () => {
    await resetDb()
  })

  async function saveProgram(dayNames: string[], restNames: string[] = []) {
    const draft: ProgramDraft = {
      id: newId(),
      isNew: true,
      name: 'Rotation',
      isActive: false,
      isArchived: false,
      days: dayNames.map((name) => ({
        id: newId(),
        name,
        exercises: restNames.includes(name) ? [] : [exercise('a')],
      })),
    }
    await programs.saveTree(draft)
    return draft
  }

  const state = async (id: string) => {
    const program = (await programs.get(id))!
    return { done: program.completedDayIds, index: program.currentDayIndex }
  }

  it('new programs start with an empty pass', async () => {
    const draft = await saveProgram(['A'])
    expect(await state(draft.id)).toEqual({ done: [], index: 0 })
  })

  it('PROG-1: an 8-day program wraps to Day 1 after Day 8', async () => {
    const draft = await saveProgram(['1', '2', '3', '4', '5', '6', '7', '8'])
    const ids = draft.days.map((d) => d.id)
    for (const [i, dayId] of ids.slice(0, 7).entries()) {
      await programs.completeDay(draft.id, dayId)
      expect((await state(draft.id)).index).toBe(i + 1)
    }
    await programs.completeDay(draft.id, ids[7])
    expect(await state(draft.id)).toEqual({ done: [], index: 0 })
  })

  it('Push, Rest, Pull: training Pull while Rest is next swaps rather than skips', async () => {
    const draft = await saveProgram(['Push', 'Rest', 'Pull'], ['Rest'])
    const [push, rest, pull] = draft.days.map((d) => d.id)
    await programs.completeDay(draft.id, push)
    expect((await state(draft.id)).index).toBe(1)
    await programs.completeDay(draft.id, pull)
    expect(await state(draft.id)).toEqual({ done: [push, pull], index: 1 })
    await programs.completeDay(draft.id, rest)
    expect(await state(draft.id)).toEqual({ done: [], index: 0 })
  })

  it('manual jump: unticking Day 1 makes it up next again', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    const [d1, d2] = draft.days.map((d) => d.id)
    await programs.completeDay(draft.id, d1)
    await programs.completeDay(draft.id, d2)
    expect((await state(draft.id)).index).toBe(2)
    await programs.uncompleteDay(draft.id, d1)
    expect(await state(draft.id)).toEqual({ done: [d2], index: 0 })
  })

  it('completeDay and uncompleteDay are idempotent and skip markDirty on no-ops', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    const [d1] = draft.days.map((d) => d.id)
    await programs.uncompleteDay(draft.id, d1)
    await programs.completeDay(draft.id, d1)
    const after = await programs.get(draft.id)
    await db.syncState.clear()
    await wait(5)
    await programs.completeDay(draft.id, d1)
    expect((await programs.get(draft.id))?.updatedAt).toBe(after!.updatedAt)
    expect(await db.syncState.toArray()).toEqual([])

    await programs.uncompleteDay(draft.id, d1)
    expect(await db.syncState.get(['programs', draft.id])).toBeDefined()
    await db.syncState.clear()
    const afterUntick = await programs.get(draft.id)
    await wait(5)
    await programs.uncompleteDay(draft.id, d1)
    expect((await programs.get(draft.id))?.updatedAt).toBe(afterUntick!.updatedAt)
    expect(await db.syncState.toArray()).toEqual([])
  })

  it('a real write marks the program dirty and bumps updatedAt', async () => {
    const draft = await saveProgram(['1', '2'])
    const before = await programs.get(draft.id)
    await db.syncState.clear()
    await wait(5)
    await programs.completeDay(draft.id, draft.days[0].id)
    expect(await db.syncState.get(['programs', draft.id])).toBeDefined()
    expect((await programs.get(draft.id))!.updatedAt).toBeGreaterThan(before!.updatedAt)
  })

  it('rejects a missing program and days that are foreign or soft-deleted', async () => {
    const draft = await saveProgram(['1', '2'])
    const other = await saveProgram(['x'])
    await expect(programs.completeDay('nope', draft.days[0].id)).rejects.toThrow('Program not found')
    await expect(programs.completeDay(draft.id, other.days[0].id)).rejects.toThrow('Day not found')
    await expect(programs.uncompleteDay(draft.id, other.days[0].id)).rejects.toThrow('Day not found')

    await db.programDays.update(draft.days[1].id, { deletedAt: 5 })
    await expect(programs.completeDay(draft.id, draft.days[1].id)).rejects.toThrow('Day not found')

    await programs.softDeleteCascade(other.id)
    await expect(programs.completeDay(other.id, other.days[0].id)).rejects.toThrow('Program not found')
  })

  it('setActive, deactivate and re-setActive keep the pass (Decision 2)', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    const [d1] = draft.days.map((d) => d.id)
    await programs.setActive(draft.id)
    await programs.completeDay(draft.id, d1)
    await programs.deactivate(draft.id)
    expect(await state(draft.id)).toEqual({ done: [d1], index: 1 })
    await programs.setActive(draft.id)
    expect(await state(draft.id)).toEqual({ done: [d1], index: 1 })
  })

  it('saveTree drops a removed done day from the pass', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    const [d1, d2, d3] = draft.days
    await programs.completeDay(draft.id, d1.id)
    await programs.completeDay(draft.id, d2.id)
    await programs.saveTree({ ...draft, isNew: false, days: [d2, d3] })
    expect(await state(draft.id)).toEqual({ done: [d2.id], index: 1 })
  })

  it('saveTree reordering moves currentDayIndex', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    const [d1, d2, d3] = draft.days
    await programs.completeDay(draft.id, d1.id)
    expect((await state(draft.id)).index).toBe(1)
    await programs.saveTree({ ...draft, isNew: false, days: [d2, d3, d1] })
    expect(await state(draft.id)).toEqual({ done: [d1.id], index: 0 })
  })

  it('saveTree removing the only undone day resets the pass and counts one cycle', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    const [d1, d2] = draft.days
    await programs.completeDay(draft.id, d1.id)
    await programs.completeDay(draft.id, d2.id)
    await programs.saveTree({ ...draft, isNew: false, days: [d1, d2] })
    expect(await state(draft.id)).toEqual({ done: [], index: 0 })
    expect((await programs.get(draft.id))!.currentCycleIndex).toBe(1)
  })

  it('saveTree with unchanged days, name and notes writes nothing extra', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    await programs.completeDay(draft.id, draft.days[0].id)
    const before = await programs.get(draft.id)
    await db.syncState.clear()
    await wait(5)
    await programs.saveTree({ ...draft, isNew: false })
    expect(await programs.get(draft.id)).toEqual(before)
    expect(await db.syncState.toArray()).toEqual([])
  })

  it('saveTree with activate does not touch the pass', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    await programs.completeDay(draft.id, draft.days[0].id)
    await programs.saveTree({ ...draft, isNew: false }, { activate: true })
    expect(await state(draft.id)).toEqual({ done: [draft.days[0].id], index: 1 })
  })

  it('works on a program of any length, including one day', async () => {
    const draft = await saveProgram(['Solo'])
    await programs.completeDay(draft.id, draft.days[0].id)
    expect(await state(draft.id)).toEqual({ done: [], index: 0 })
  })

  it('saveTree drops the tick of a done rest day that gains exercises', async () => {
    const draft = await saveProgram(['Push', 'Rest', 'Pull'], ['Rest'])
    const [push, rest, pull] = draft.days
    await programs.completeDay(draft.id, push.id)
    await programs.completeDay(draft.id, rest.id)
    expect(await state(draft.id)).toEqual({ done: [push.id, rest.id], index: 2 })
    await programs.saveTree({
      ...draft,
      isNew: false,
      days: [push, { ...rest, exercises: [exercise('z')] }, pull],
    })
    expect(await state(draft.id)).toEqual({ done: [push.id], index: 1 })
  })

  it('saveTree keeps the tick of a done workout day that becomes a rest day', async () => {
    const draft = await saveProgram(['Push', 'Pull', 'Legs'])
    const [push, pull, legs] = draft.days
    await programs.completeDay(draft.id, push.id)
    await programs.saveTree({ ...draft, isNew: false, days: [{ ...push, exercises: [] }, pull, legs] })
    expect(await state(draft.id)).toEqual({ done: [push.id], index: 1 })
  })

  it('saveTree keeps the tick of a done workout day whose exercises are edited', async () => {
    const draft = await saveProgram(['Push', 'Pull'])
    const [push, pull] = draft.days
    await programs.completeDay(draft.id, push.id)
    await programs.saveTree({
      ...draft,
      isNew: false,
      days: [{ ...push, exercises: [exercise('swap')] }, pull],
    })
    expect(await state(draft.id)).toEqual({ done: [push.id], index: 1 })
  })

  it('concurrent completeDay calls for the same day record it once', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    const [d1] = draft.days
    await db.syncState.clear()
    await Promise.all([
      programs.completeDay(draft.id, d1.id),
      programs.completeDay(draft.id, d1.id),
    ])
    expect(await state(draft.id)).toEqual({ done: [d1.id], index: 1 })
    expect(await db.syncState.toArray()).toHaveLength(1)
  })

  const cycle = async (id: string) => (await programs.get(id))!.currentCycleIndex

  it('PROG-6: completing the last undone day counts one cycle; re-ticks and unticks never do', async () => {
    const draft = await saveProgram(['1', '2', '3'])
    const [d1, d2, d3] = draft.days.map((d) => d.id)
    await programs.completeDay(draft.id, d1)
    await programs.completeDay(draft.id, d1)
    await programs.completeDay(draft.id, d2)
    await programs.uncompleteDay(draft.id, d2)
    await programs.completeDay(draft.id, d2)
    expect(await cycle(draft.id)).toBe(0)

    await programs.completeDay(draft.id, d3)
    expect(await cycle(draft.id)).toBe(1)

    await programs.uncompleteDay(draft.id, d3)
    await programs.completeDay(draft.id, d1)
    await programs.uncompleteDay(draft.id, d1)
    expect(await cycle(draft.id)).toBe(1)
  })

  it('completeDay reports targetReached only on the tick that brings the count to the target', async () => {
    const draft = await saveProgram(['1', '2'])
    await programs.saveTree({ ...draft, isNew: false, targetCycleCount: 2 })
    const [d1, d2] = draft.days.map((d) => d.id)
    const ticks: boolean[] = []
    for (const dayId of [d1, d2, d1, d1, d2, d1, d2]) {
      ticks.push((await programs.completeDay(draft.id, dayId)).targetReached)
    }
    // Pass 1 ends at tick 2 (count 1), pass 2 at tick 5 (count 2 = target),
    // pass 3 at tick 7 (count 3, past the target). Tick 4 is a no-op re-tick.
    expect(ticks).toEqual([false, false, false, false, true, false, false])
    expect(await cycle(draft.id)).toBe(3)
  })

  it('a program whose only day is rest: ticking it ends the pass and resets (UX note)', async () => {
    const draft = await saveProgram(['Rest'], ['Rest'])
    await programs.setActive(draft.id)
    await programs.completeDay(draft.id, draft.days[0].id)
    expect(await state(draft.id)).toEqual({ done: [], index: 0 })
  })
})

describe('programs.namesUsingExercise', () => {
  beforeEach(async () => {
    await resetDb()
  })

  const custom = { source: 'custom' as const, exerciseId: 'ssb' }

  function draftWith(name: string, refs: ExerciseRef[]): ProgramDraft {
    return {
      id: newId(),
      isNew: true,
      name,
      isActive: false,
      isArchived: false,
      days: [
        {
          id: newId(),
          name: 'Legs',
          exercises: refs.map((exerciseRef) => ({ id: newId(), exerciseRef, ...COMPLETE })),
        },
      ],
    }
  }

  it('lists active and inactive programs, skipping archived, deleted and unrelated ones', async () => {
    const active = draftWith('Active', [custom])
    const inactive = draftWith('Inactive', [ref('a'), custom])
    const archived = draftWith('Archived', [custom])
    const deleted = draftWith('Deleted', [custom])
    const unrelated = draftWith('Unrelated', [ref('a')])
    for (const draft of [active, inactive, archived, deleted, unrelated]) {
      await programs.saveTree(draft)
    }
    await programs.setActive(active.id)
    await programs.archive(archived.id)
    await programs.softDeleteCascade(deleted.id)

    expect((await programs.namesUsingExercise(custom)).sort()).toEqual(['Active', 'Inactive'])
    expect(await programs.namesUsingExercise({ source: 'db', exerciseId: 'a' })).toEqual([
      'Inactive',
      'Unrelated',
    ])
  })
})
