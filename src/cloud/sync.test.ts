import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runSync, type SyncRemote } from '@/cloud/sync'
import { parseBackup, serializeBackup } from '@/db/backup/backupFile'
import { db } from '@/db/ledger'
import { bodyMetrics, dataTransfer, exerciseMeta, programs, sets, settings, workouts } from '@/db/repos'
import type { StoredRecord, Upload } from '@/db/sync/records'
import { emptyDraft, programTreeToDraft } from '@/programs/model'
import { LAUNCH_BACKUPS, type Row } from '@/test/launchBackups'

/**
 * Sync runs of several phones against one account, where the clock and the order
 * of every step are fixed. `tests/cloud/sync.spec.ts` covers what does not need
 * that, on the real upload function.
 */

const CLOCK = 1_800_000_000_000
const at = (ms: number) => vi.setSystemTime(CLOCK + ms)

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const record = (table_name: string, data: Row): Upload => ({ table_name, schema_version: 1, data })

/** The server: `push` follows `push_records`, and a download comes in small pages. */
class Account {
  readonly records = new Map<string, StoredRecord>()
  private seq = 0
  readonly account: string

  constructor(account = 'project.example.test/owner') {
    this.account = account
  }

  /** Stores a record whatever it holds, as a newer app could have. */
  put(upload: Upload) {
    this.records.set(`${upload.table_name}/${upload.data.id}`, { ...copy(upload), seq: ++this.seq })
  }

  pull = async (after: number) =>
    copy(
      [...this.records.values()]
        .filter((stored) => stored.seq > after)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, 7),
    )

  push = async (uploads: Upload[]) => {
    const kept: StoredRecord[] = []
    for (const upload of uploads) {
      const stored = this.records.get(`${upload.table_name}/${upload.data.id}`)
      if (stored && Number(stored.data.updatedAt) >= Number(upload.data.updatedAt)) kept.push(copy(stored))
      else this.put(upload)
    }
    return kept
  }

  row = (table: string, id: string) => this.records.get(`${table}/${id}`)?.data as Row
}

/** A phone is the content of its database. One at a time is in Dexie. */
type Phone = { tables: Record<string, Row[]> }

async function readDatabase(): Promise<Phone['tables']> {
  const tables: Phone['tables'] = {}
  for (const table of db.tables) tables[table.name] = await table.toArray()
  return tables
}

async function load(tables: Phone['tables']) {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear()
      await table.bulkAdd(tables[table.name] ?? [])
    }
  })
}

/** Does something on a phone, also in the middle of another phone's run. */
async function on<T>(phone: Phone, act: () => Promise<T>): Promise<T> {
  const before = await readDatabase()
  await load(phone.tables)
  try {
    return await act()
  } finally {
    phone.tables = await readDatabase()
    await load(before)
  }
}

async function newPhone(): Promise<Phone> {
  const phone: Phone = { tables: {} }
  await on(phone, () => settings.getOrInit())
  return phone
}

/** A phone with the launch data, which never synced. */
function launchPhone(): Phone {
  const { photos: _photos, ...tables } = LAUNCH_BACKUPS.finished().tables
  return { tables }
}

/** `firstUpload` replaces the reply of the first upload of the run. */
function syncHere(account: Account, firstUpload?: (uploads: Upload[]) => Promise<StoredRecord[]>) {
  let first = firstUpload
  const remote: SyncRemote = {
    account: account.account,
    pull: account.pull,
    push: (uploads) => {
      const push = first ?? account.push
      first = undefined
      return push(uploads)
    },
  }
  return runSync(remote)
}

const sync = (phone: Phone, ...args: Parameters<typeof syncHere>) => on(phone, () => syncHere(...args))

const exportFile = async () => (await serializeBackup(await dataTransfer.exportSnapshot())).text()
const parse = (file: string) => parseBackup(file, dataTransfer.schema())

const waiting = (phone: Phone) => phone.tables.syncState.filter((mark) => mark.state !== 'sent')

/** The rows that sync keeps equal, in id order. */
function shared({ tables }: Phone) {
  const { syncState: _marks, photos: _photos, ...rest } = tables
  rest.settings = rest.settings.map(({ backup: _b, sync: _s, device: _d, ...row }) => row)
  for (const name of Object.keys(rest)) {
    rest[name] = [...rest[name]].sort((a, b) => (a.id < b.id ? -1 : 1))
  }
  return rest
}

/** A bounded number of syncs, after which all phones are equal, valid and done. */
async function converge(account: Account, ...phones: Phone[]) {
  for (let round = 0; round < 3; round++) {
    for (const phone of phones) expect(await sync(phone, account)).toBe('done')
  }
  for (const phone of phones) {
    expect(shared(phone)).toEqual(shared(phones[0]))
    expect(waiting(phone)).toEqual([])
  }
  parse(await on(phones[0], exportFile))
  const tables = shared(phones[0])
  return (table: string, id: string) => tables[table].find((row) => row.id === id) as Row
}

async function twoSyncedPhones() {
  const account = new Account()
  const [a, b] = [launchPhone(), launchPhone()]
  await converge(account, a, b)
  return { account, a, b }
}

async function renameProgram(id: string, name: string) {
  await programs.saveTree({ ...programTreeToDraft((await programs.loadTree(id))!), name })
}

/** Another device deletes day `b`, so every day left in `block` is ticked. */
const deleteDayB = (account: Account) =>
  account.push([
    record('programDays', {
      ...account.row('programDays', 'b'),
      updatedAt: CLOCK,
      deletedAt: CLOCK,
    }),
  ])

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  at(0)
  // Every phone has its own locks, and a run on one can start inside another's.
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, run: () => unknown) => run() },
  })
  return () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})

describe('an edit and a repair of the same program', () => {
  it.each(['the repair', 'the edit'])(
    'both hold when the edit is dated exactly as the repair and %s uploads first',
    async (first) => {
      const { account, a, b } = await twoSyncedPhones()
      const { updatedAt, currentCycleIndex } = account.row('programs', 'block')
      await deleteDayB(account)
      if (first === 'the repair') expect(await sync(a, account)).toBe('done')
      else {
        const offline = sync(a, account, () => Promise.reject(new Error('offline')))
        await expect(offline).rejects.toThrow('offline')
      }
      const repaired = a.tables.programs.find((row) => row.id === 'block')!
      expect(repaired.updatedAt).toBe(updatedAt + 1)

      vi.setSystemTime(updatedAt + 1)
      await on(b, () => renameProgram('block', 'Renamed'))
      at(10)
      expect(await sync(b, account)).toBe('done')

      const row = await converge(account, a, b)
      expect(row('programs', 'block')).toMatchObject({
        name: 'Renamed',
        completedDayIds: [],
        currentDayIndex: 0,
        currentCycleIndex: currentCycleIndex + 1,
      })
    },
  )

  /**
   * A repairs P twice, and delivers both, before B can deliver a rename made
   * 1 ms after the version under them. `file` is a backup made on A then.
   */
  async function twoRepairsBeforeTheEdit(ticked: boolean) {
    const base = { createdAt: 1, updatedAt: CLOCK, deletedAt: null }
    const tick = { completedDayIds: ['d1'], currentDayIndex: 1 }
    const program = (id: string, fields: Row) => ({
      ...base,
      id,
      name: id,
      isActive: false,
      isArchived: false,
      currentDayIndex: 0,
      completedDayIds: [],
      currentCycleIndex: 0,
      ...fields,
    })
    const day = (id: string, programId: string, orderIndex: number) => ({
      ...base,
      updatedAt: 1,
      id,
      programId,
      orderIndex,
      name: id,
    })
    const days = [day('d1', 'P', 0), day('d2', 'P', 1)]
    const phoneWith = async (p: Row) => {
      const { tables } = await newPhone()
      const mark = { table: 'programs', recordId: 'P', dirtyAt: 1 }
      return { tables: { ...tables, programs: [p], programDays: days, syncState: [mark] } }
    }

    const account = new Account()
    await account.push([
      record('programs', program('O', { isActive: true })),
      record('programDays', day('o1', 'O', 0)),
    ])
    const a: Phone = await phoneWith(program('P', { isActive: true, ...tick }))
    const b: Phone = await phoneWith(program('P', ticked ? tick : {}))
    at(1)
    await on(b, async () => {
      const draft = programTreeToDraft((await programs.loadTree('P'))!)
      // With the tick, the app would end the pass itself: another device deletes the day.
      if (!ticked) draft.days.pop()
      await programs.saveTree({ ...draft, name: 'Renamed' })
    })

    let file = ''
    const run = sync(b, account, async (fromB) => {
      let reply: StoredRecord[] = []
      await on(a, async () => {
        at(5)
        const outcome = await syncHere(account, async (fromA) => {
          const replyToA = await account.push(fromA)
          if (ticked) {
            await account.push([
              record('programDays', { ...days[1], updatedAt: CLOCK + 1, deletedAt: CLOCK + 1 }),
            ])
          }
          reply = await account.push(fromB)
          return replyToA
        })
        expect(outcome).toBe('done')
        file = await exportFile()
      })
      // The case holds only if A delivered both repairs and B's rename was refused.
      expect(account.row('programs', 'P')).toMatchObject({
        name: 'P',
        updatedAt: CLOCK + 2,
        editedAt: CLOCK,
      })
      expect(reply.map((stored) => stored.data.id)).toContain('P')
      at(9)
      return reply
    })
    expect(await run).toBe('done')
    const expected = {
      name: 'Renamed',
      completedDayIds: [],
      currentDayIndex: 0,
      currentCycleIndex: ticked ? 1 : 0,
    }
    return { account, a, b, file, expected }
  }

  it.each([false, true])(
    'both hold after two repairs were delivered before the edit, day ticked on both: %s',
    async (ticked) => {
      const { account, a, b, expected } = await twoRepairsBeforeTheEdit(ticked)

      const row = await converge(account, a, b)
      expect(row('programs', 'P')).toMatchObject(expected)
    },
  )

  it.each([false, true])(
    'both hold when a backup made after the repairs is restored on a new phone, day ticked on both: %s',
    async (ticked) => {
      const { account, a, b, file, expected } = await twoRepairsBeforeTheEdit(ticked)
      const c = await newPhone()
      at(20)
      await on(c, async () => {
        const { state } = await dataTransfer.inspectDestination()
        await dataTransfer.restoreSnapshot(parse(file), state)
      })

      const row = await converge(account, c, a, b)
      expect(row('programs', 'P')).toMatchObject(expected)
    },
  )

  it('a backup of a repaired phone restores on that phone, dated with the edit', async () => {
    const { account, a } = await twoSyncedPhones()
    const { updatedAt, currentCycleIndex } = account.row('programs', 'block')
    await deleteDayB(account)
    expect(await sync(a, account)).toBe('done')

    await on(a, async () => {
      const snapshot = await dataTransfer.exportSnapshot()
      const file = await (await serializeBackup(snapshot)).text()
      await dataTransfer.restoreSnapshot(parse(file), snapshot.state)
    })

    expect(a.tables.programs.find((row) => row.id === 'block')).toMatchObject({
      updatedAt,
      currentCycleIndex: currentCycleIndex + 1,
    })
  })
})

describe('an edit in the same millisecond as the version uploading', () => {
  it.each(['arrives', 'is lost'])('reaches the other phone when the reply %s', async (reply) => {
    const { account, a, b } = await twoSyncedPhones()

    const run = on(a, async () => {
      await bodyMetrics.update('mass', { value: 81 })
      return syncHere(account, async (uploads) => {
        const stored = await account.push(uploads)
        await bodyMetrics.update('mass', { value: 82 })
        if (reply === 'is lost') throw new Error('offline')
        return stored
      })
    })
    if (reply === 'is lost') await expect(run).rejects.toThrow('offline')
    else expect(await run).toBe('done')
    at(10)

    const row = await converge(account, a, b)
    expect(row('bodyMetrics', 'mass').value).toBe(82)
  })

  it('reaches the other phone when that one already repaired the uploaded version', async () => {
    const { account, a, b } = await twoSyncedPhones()
    const { currentCycleIndex } = account.row('programs', 'block')

    const run = on(a, async () => {
      await renameProgram('block', 'First')
      return syncHere(account, async (uploads) => {
        const stored = await account.push(uploads)
        await renameProgram('block', 'Second')
        await deleteDayB(account)
        expect(await sync(b, account)).toBe('done')
        expect(account.row('programs', 'block')).toMatchObject({
          name: 'First',
          updatedAt: CLOCK + 1,
        })
        return stored
      })
    })
    expect(await run).toBe('done')
    at(10)

    const row = await converge(account, a, b)
    expect(row('programs', 'block')).toMatchObject({
      name: 'Second',
      completedDayIds: [],
      currentCycleIndex: currentCycleIndex + 1,
    })
  })
})

it.each(['the changed phone first', 'the new phone first', 'both at once'])(
  'default settings never replace changed ones, signing in %s',
  async (order) => {
    const account = new Account()
    const changed = await newPhone()
    await on(changed, () => settings.update({ unit: 'lb', defaultRestSeconds: 75 }))
    at(1_000)
    const unchanged = await newPhone()

    if (order === 'both at once') {
      await sync(unchanged, account, async (uploads) => {
        expect(await sync(changed, account)).toBe('done')
        return account.push(uploads)
      })
    } else {
      const phones = [changed, unchanged]
      if (order === 'the new phone first') phones.reverse()
      for (const phone of phones) expect(await sync(phone, account)).toBe('done')
    }

    const row = await converge(account, changed, unchanged)
    expect(row('settings', 'settings')).toMatchObject({ unit: 'lb', defaultRestSeconds: 75 })
  },
)

describe.each([
  { ids: 'first', earlier: 'id-1', later: 'id-2' },
  { ids: 'last', earlier: 'id-2', later: 'id-1' },
])('two first preferences for one exercise, the earlier id sorting $ids', ({ earlier, later }) => {
  it.each(['earlier', 'later'])(
    'end as the later one on both phones, and stay one, when the %s one syncs first',
    async (first) => {
      const ref = { source: 'db' as const, exerciseId: 'preferred' }
      const used = (weight: number) => ({ lastUsed: { weight, reps: 5, unit: 'kg' as const, at: 1 } })
      const { account, a, b } = await twoSyncedPhones()
      const create = (phone: Phone, id: string, weight: number) =>
        on(phone, async () => {
          vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce(id as ReturnType<Crypto['randomUUID']>)
          expect((await exerciseMeta.upsertByRef(ref, used(weight))).id).toBe(id)
        })
      const preferences = (phone: Phone) =>
        on(phone, async () => ({
          found: (await exerciseMeta.getByRef(ref))?.lastUsed?.weight,
          live: (await exerciseMeta.list())
            .filter((row) => row.exerciseId === ref.exerciseId)
            .map((row) => row.lastUsed?.weight),
        }))
      const order = first === 'earlier' ? [a, b] : [b, a]

      at(1)
      await create(a, earlier, 50)
      at(5)
      await create(b, later, 60)
      at(10)
      await converge(account, ...order)
      for (const phone of [a, b]) expect(await preferences(phone)).toEqual({ found: 60, live: [60] })

      at(20)
      expect((await on(a, () => exerciseMeta.upsertByRef(ref, used(70)))).id).toBe(later)
      // Checked before the next sync, which would hide a third row by deleting the one before it.
      const rows = a.tables.exerciseMeta.filter((row) => row.exerciseId === ref.exerciseId)
      expect(rows.map((row) => row.id).sort()).toEqual(['id-1', 'id-2'])
      await converge(account, ...order)
      for (const phone of [a, b]) expect(await preferences(phone)).toEqual({ found: 70, live: [70] })
    },
  )
})

it('a workout survives when another phone replaced its exercise while this one uploaded the old one', async () => {
  const { account, a, b } = await twoSyncedPhones()
  const draftOf = async () => {
    const { workout, exercises } = (await workouts.loadSession('w0'))!
    return { notes: workout.notes, exercises: exercises.map(({ exercise, sets }) => ({ exercise, sets })) }
  }

  const run = on(a, async () => {
    const draft = await draftOf()
    draft.exercises[0].exercise = { ...draft.exercises[0].exercise, notes: 'Wide grip' }
    await workouts.saveEdit('w0', draft)
    return syncHere(account, async (uploads) => {
      at(10)
      await on(b, async () => {
        const replaced = await draftOf()
        const [{ exercise, sets: [set] }] = replaced.exercises
        replaced.exercises = [
          {
            exercise: { ...exercise, id: 'replacement' },
            sets: [{ ...set, id: 'replacement-set', workoutExerciseId: 'replacement' }],
          },
        ]
        await workouts.saveEdit('w0', replaced)
        expect(await syncHere(account)).toBe('done')
      })
      return account.push(uploads)
    })
  })
  expect(await run).toBe('done')

  const row = await converge(account, a, b)
  expect(row('workouts', 'w0').deletedAt).toBeNull()
  expect(row('workoutExercises', 'replacement').deletedAt).toBeNull()
  expect(row('workoutExercises', 'e0').deletedAt).toBe(CLOCK + 10)
})

describe('a record this version cannot store', () => {
  const launch = launchPhone().tables
  const metric = launch.bodyMetrics[0]
  const { finishedAt: _finished, ...workout } = launch.workouts[0]
  const later = { updatedAt: CLOCK + 5 }

  describe.each<{ name: string; bad: Upload }>([
    {
      name: 'from a newer version',
      bad: { ...record('bodyMetrics', { ...metric, ...later }), schema_version: db.verno + 1 },
    },
    { name: 'that is not valid', bad: record('bodyMetrics', { ...metric, ...later, value: 'x' }) },
    {
      name: 'with an edit time that is not valid',
      bad: record('bodyMetrics', { ...metric, ...later, editedAt: CLOCK + 5 }),
    },
    {
      name: 'of an open workout',
      bad: record('workouts', { ...workout, ...later, status: 'in_progress' }),
    },
  ])('$name', ({ bad }) => {
    it.each(['download', 'upload reply'])('in the %s stops the sync and changes nothing', async (via) => {
      const { account, a } = await twoSyncedPhones()
      await on(a, () => bodyMetrics.create({ type: 'bodyweight', value: 80, measuredAt: 1 }))
      const before = structuredClone(a.tables)
      const good = record('bodyMetrics', { ...metric, ...later, id: 'good' })

      if (via === 'download') {
        account.put(good)
        account.put(bad)
        expect(await sync(a, account)).toBe('update-needed')
      } else {
        const outcome = await sync(a, account, async () => {
          account.put(good)
          return [{ ...bad, seq: 1_000 }]
        })
        expect(outcome).toBe('update-needed')
      }

      expect(a.tables).toEqual(before)
    })
  })
})

it('a broken row on the phone stops the sync before anything is uploaded', async () => {
  const account = new Account()
  const phone = launchPhone()
  phone.tables.sets[0].reps = 'x'

  expect(await sync(phone, account)).toBe('invalid')
  expect(account.records.size).toBe(0)
})

it('everything uploads again when the account moves to another project', async () => {
  const { a } = await twoSyncedPhones()
  const moved = new Account('other-project.example.test/owner')

  expect(await sync(a, moved)).toBe('done')

  const onPhone = Object.entries(shared(a)).flatMap(([table, rows]) => rows.map((row) => `${table}/${row.id}`))
  expect([...moved.records.keys()].sort()).toEqual(onPhone.sort())
})

it.each([
  { what: 'an erase', replace: () => dataTransfer.eraseAll() },
  {
    what: 'a restore',
    replace: async () => {
      const file = JSON.stringify({ ...LAUNCH_BACKUPS.finished(), exportedAt: CLOCK })
      const { state } = await dataTransfer.inspectDestination()
      await dataTransfer.restoreSnapshot(parseWithoutPhotos(file), state)
    },
  },
])('$what during a run stops it from storing', async ({ replace }) => {
  const { account, a } = await twoSyncedPhones()
  let after: Phone['tables'] = {}

  const outcome = await on(a, async () => {
    await bodyMetrics.update('mass', { value: 81 })
    const result = await syncHere(account, async (uploads) => {
      await replace()
      after = await readDatabase()
      return account.push(uploads)
    })
    return result
  })

  expect(outcome).toBe('replaced')
  expect(a.tables).toEqual(after)
})

/** fake-indexeddb cannot store a Blob in jsdom. */
function parseWithoutPhotos(text: string) {
  const file = JSON.parse(text)
  file.tables.photos = []
  return parse(JSON.stringify(file))
}

/** The same seed gives the same edits, times, failures and ids. */
function randomFrom(seed: number) {
  let state = seed
  const below = (count: number) => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % count
  }
  return { below, pick: <T>(list: T[]): T | undefined => list[below(list.length || 1)] }
}

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'random edits, failures and interrupted uploads on two phones end equal and valid, seed %i',
  async (seed) => {
    const { below, pick } = randomFrom(seed)
    let ids = 0
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `id-${++ids}` as ReturnType<Crypto['randomUUID']>)
    const { account, a, b } = await twoSyncedPhones()
    const phones = [a, b]
    let clock = 0
    let mass = 0

    const edit = async () => {
      at((clock += 1 + below(3)))
      const open = await workouts.getInProgress()
      if (open) {
        const session = (await workouts.loadSession(open.id))!
        const set = pick(session.exercises.flatMap((exercise) => exercise.sets))
        if (set && below(2)) await sets.patch(set.id, { reps: 5, completedAt: CLOCK + clock })
        else if (below(3)) await workouts.finish(open.id)
        else await workouts.discard(open.id)
        return
      }
      const tree = pick(await programs.listTrees())
      const session = pick(await workouts.finishedSessions())
      const choice = below(10)
      if (choice === 0 || !tree) {
        const draft = emptyDraft()
        draft.days = [0, 1].map((n) => ({
          id: crypto.randomUUID(),
          name: `Day ${n}`,
          exercises: [
            {
              id: crypto.randomUUID(),
              exerciseRef: { source: 'db', exerciseId: 'barbell-bench-press' },
              workingSets: 2,
              repMin: 5,
              repMax: 8,
            },
          ],
        }))
        await programs.saveTree(draft, { activate: true })
      } else if (choice === 1) await programs.setActive(tree.program.id)
      else if (choice === 2) await programs.completeDay(tree.program.id, pick(tree.days)!.day.id)
      else if (choice === 3) {
        const draft = programTreeToDraft(tree)
        if (draft.days.length > 1) draft.days.splice(below(draft.days.length), 1)
        else draft.days.push({ id: crypto.randomUUID(), name: 'Rest', exercises: [] })
        await programs.saveTree({ ...draft, name: `Renamed ${clock}` })
      } else if (choice === 4) await programs.softDeleteCascade(tree.program.id)
      else if (choice === 5 || choice === 6) {
        const day = pick(tree.days.filter((candidate) => candidate.exercises.length > 0))
        if (day) await workouts.startFromProgramDay(tree.program.id, day.day.id)
      } else if (choice === 7 && session) {
        const exercises = session.exercises.map(({ exercise, sets }) => ({ exercise, sets }))
        const [{ exercise, sets: logged }] = exercises
        const id = crypto.randomUUID()
        const added = {
          exercise: { ...exercise, id },
          sets: logged.map((set) => ({ ...set, id: crypto.randomUUID(), workoutExerciseId: id })),
        }
        if (below(2)) exercises.push(added)
        else exercises[0] = added
        await workouts.saveEdit(session.workout.id, { notes: `Edited ${clock}`, exercises })
      } else if (choice === 8) await settings.update({ unit: below(2) ? 'kg' : 'lb' })
      else await bodyMetrics.update('mass', { value: (mass = clock) })
    }

    const offline = new Error('offline')
    const run = (phone: Phone, nested = false): Promise<unknown> =>
      sync(phone, account, async (uploads) => {
        const event = below(5)
        if (event === 0) throw offline
        const reply = await account.push(uploads)
        if (event === 1) throw offline
        if (event === 2) await edit()
        if (event === 3 && !nested) await run(phones.find((other) => other !== phone)!, true)
        return reply
      }).then(
        (outcome) => expect(['done', 'waiting', 'workout-open']).toContain(outcome),
        (error) => expect(error).toBe(offline),
      )

    for (let step = 0; step < 60; step++) {
      const phone = phones[below(2)]
      if (below(3)) await on(phone, edit)
      else await run(phone)
    }
    at((clock += 10))
    for (const phone of phones) {
      await on(phone, async () => {
        const open = await workouts.getInProgress()
        if (open) await workouts.discard(open.id)
      })
    }

    const row = await converge(account, a, b)
    if (mass) expect(row('bodyMetrics', 'mass').value).toBe(mass)
  },
  60_000,
)
