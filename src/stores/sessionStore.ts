import { create } from 'zustand'
import { sets, workoutExercises, workouts } from '@/db/repos'
import type { SetFields, WarmupFields } from '@/db/repos/sets'
import { LastExerciseError, type InsertPosition, type SwapMode } from '@/db/repos/workoutExercises'
import { refKey } from '@/exercises/listing'
import type { ExerciseRef, Set as SetRecord, Unit, Workout, WorkoutExercise } from '@/db/types'
import { STORAGE_KEYS } from '@/lib/storageKeys'
import { useRestTimerStore } from '@/stores/restTimerStore'
import {
  applyEntry,
  applyPadKey,
  canCheck,
  firstEmptyReps,
  fromUnilateral,
  nextCursor,
  nextIncompleteExercise,
  padEntryFor,
  toUnilateral,
  type PadEntry,
  type PadField,
  type PadKey,
  type Side,
} from '@/workouts/model'
import { WARMUP_LAST_REST_SECONDS, WARMUP_MAX, warmupRamp } from '@/workouts/warmups'

/**
 * Live-workout session store (write-through). Actions update memory
 * synchronously so every key press shows instantly, then persist through the
 * repos in the background. Writes wait in one ordered list so they land in the
 * order they were made. A failed write never reverts memory: the list halts
 * with the edit still at its place, `saveIssue` names it and `retrySave` writes
 * everything outstanding. The exceptions are adding and swapping exercises,
 * which roll back whole and are dropped so the picker can try again.
 */

/** `sets` are the working sets; `warmups` are kept apart so no working-set rule sees them. */
export type SessionExercise = { exercise: WorkoutExercise; sets: SetRecord[]; warmups: SetRecord[] }

export type PadState = { setId: string; entry: PadEntry }

/** Names an unsaved edit for the recovery alert. */
export type SaveEdit = {
  label: string
  workoutExerciseId: string | null
  /** Taken when the edit is made, so an exercise that has left the workout is still named. */
  exerciseRef?: ExerciseRef
}

type FinishResult = Awaited<ReturnType<typeof workouts.finish>>

/** Thrown by `finish` while an edit is not saved. */
export class UnsavedEditsError extends Error {
  constructor() {
    super('Some edits are not saved yet')
    this.name = 'UnsavedEditsError'
  }
}

type SessionState = {
  workout: Workout | null
  exercises: SessionExercise[]
  focusedExerciseId: string | null
  pad: PadState | null
  openSwipeSetId: string | null
  /** Previous sets keyed by workout exercise id. */
  previousByExercise: Record<string, SetRecord[]>
  /** True once hydrate() has settled, with or without a workout. */
  hydrated: boolean
  hydratedWorkoutId: string | null
  error: string | null
  /** The failed edit that holds the writes behind it, or `null`. */
  saveIssue: { status: 'failed' | 'retrying'; edit: SaveEdit } | null
  /** A finish whose commit failed; the workout is still in progress. Memory only. */
  finishIssue: 'failed' | 'retrying' | null
  /** Exercises picked on the add picker, in pick order. Memory only. */
  addSelection: ExerciseRef[]
  addPosition: InsertPosition

  hydrate: () => Promise<void>
  start: (programId: string, dayId: string) => Promise<string>
  focusExercise: (workoutExerciseId: string) => void
  openPad: (setId: string, field: PadField, side: Side | undefined, unit: Unit) => void
  syncPadUnit: (unit: Unit) => void
  padKey: (key: PadKey) => void
  padNext: () => void
  closePad: () => void
  setRir: (setId: string, rir: number, rirIsPlus: boolean) => void
  /** `unit` is the display unit, used when checking opens the pad for the missing reps. */
  toggleComplete: (setId: string, unit: Unit) => void
  addSet: (workoutExerciseId: string) => Promise<void>
  /** Checks or unchecks a warm-up: no rest, no auto-advance, except the last one checked. */
  toggleWarmup: (setId: string, unit: Unit) => void
  /** Sets the exercise warm-up count (0..5), re-ramping while none is checked. */
  setWarmupCount: (workoutExerciseId: string, count: number, unit: Unit) => Promise<void>
  /** Switches every set of the exercise to or from L/R (the exercise-level chip). */
  setUnilateral: (workoutExerciseId: string, on: boolean) => void
  removeSet: (setId: string) => void
  setSwipeOpen: (setId: string | null) => void
  /** Resolves true when the exercise was swapped. */
  swap: (workoutExerciseId: string, newRef: ExerciseRef, mode: SwapMode) => Promise<boolean>
  toggleAddPick: (ref: ExerciseRef) => void
  clearAddPicks: () => void
  setAddPosition: (position: InsertPosition) => void
  /** Adds the exercises to the workout. Resolves true when they were added. */
  addExercises: (refs: ExerciseRef[], position: InsertPosition) => Promise<boolean>
  /** Removes an exercise from this workout. Rejects with LastExerciseError for the only one. */
  removeExercise: (workoutExerciseId: string) => Promise<void>
  setExerciseNote: (workoutExerciseId: string, notes: string) => void
  setWorkoutNote: (notes: string) => void
  flushNotes: () => Promise<void>
  /** Writes everything outstanding. True when nothing is failed, queued, running or in the note debounce. */
  retrySave: () => Promise<boolean>
  /** Starts every pending write right now (pagehide / tab hidden). Does not wait. */
  flushPending: () => void
  /** Freezes the workout clock. No-op when there is no workout or it is already paused. */
  pause: () => void
  /** Unfreezes the workout clock. No-op unless paused. */
  resume: () => void
  /**
   * Finishes the workout; calls made while one runs share it. `targetReached`:
   * this finish completed the program's target cycle count. `programChanges`:
   * what the workout changed in its program day. `null`: it did not
   * close the workout, because there was none or it left the store first.
   * Rejects with UnsavedEditsError while an edit is not saved, and when the
   * commit fails, which sets `finishIssue`.
   */
  finish: () => Promise<FinishResult | null>
  discard: () => Promise<void>
  reset: () => void
}

const NOTE_DEBOUNCE_MS = 400

/** `edit` is the first edit of the entry that changed the set. */
type SetChange = { workoutExerciseId: string; edit: SaveEdit; fields: SetFields }

/** The warm-ups of one count increase that are not stored yet, in order. */
type PendingWarmups = { workoutExerciseId: string; rows: WarmupFields[] }

/** One unsaved write. `running` counts the writes in progress that include it. */
type Entry = { edit: SaveEdit; running: number } & (
  | { kind: 'set'; changes: Map<string, SetChange> }
  | { kind: 'note'; workoutId: string; key: string; text: string }
  | {
      kind: 'action'
      run: () => Promise<unknown>
      /** Rolls back whole, so it is dropped on failure instead of held. */
      once: boolean
      /** Set on an Add set: an L/R change of that exercise waits for it. */
      addFor?: string
      /** Set on a warm-up count increase: another count change waits for it. */
      warmups?: PendingWarmups
      settle: (saved: boolean) => void
    }
)
type SetEntry = Extract<Entry, { kind: 'set' }>
type NoteEntry = Extract<Entry, { kind: 'note' }>
type ActionEntry = Extract<Entry, { kind: 'action' }>

/** Unsaved writes, in the order they were made. */
let list: Entry[] = []
/** The drain loop, while one runs. */
let loop: Promise<void> | null = null
/** Background writes that have not ended. */
const flushes = new Set<Promise<void>>()
/** Failed writes, judged once no write is running: another one may have saved them. */
let failures: { entries: Entry[]; error: unknown }[] = []
let failedEntry: Entry | null = null
let retrying: Promise<boolean> | null = null
let finishRun: Promise<FinishResult | null> | null = null
/** The finish commit or the discard, while one runs: no other write starts. */
let closing: Promise<unknown> | null = null
/** True while the finish commits: an edit accepted now would be lost on success. */
let committing = false
/** L/R and warm-up count changes waiting for new rows of their exercise to be saved. */
const waitingChanges = new Set<Promise<void>>()
/**
 * Exercises with a Reset targets swap that has not settled. `edit` is the last
 * edit of a working set made meanwhile, `null` with none.
 */
const pendingResets = new Map<string, { edit: SaveEdit | null }>()
/** Bumped on every clear, so a write that ends later changes nothing. */
let generation = 0
let inflightHydrate: Promise<void> | null = null
const noteTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingNotes = new Map<string, string>()

const WORKOUT_NOTE_KEY = 'workout'

/**
 * Debounced notes are mirrored to localStorage synchronously. A reload can
 * cancel an in-flight IndexedDB write (the connection is force-closed), so the
 * journal is replayed on the next hydrate and dropped once the write lands.
 */
type NoteJournal = { workoutId: string; notes: Record<string, string> }

function readNoteJournal(): NoteJournal | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.pendingNotes)
    return raw ? (JSON.parse(raw) as NoteJournal) : null
  } catch {
    return null
  }
}

function writeNoteJournal(journal: NoteJournal | null) {
  try {
    if (journal && Object.keys(journal.notes).length > 0) {
      localStorage.setItem(STORAGE_KEYS.pendingNotes, JSON.stringify(journal))
    } else localStorage.removeItem(STORAGE_KEYS.pendingNotes)
  } catch {
    // Storage can be blocked: the write-through path still runs.
  }
}

function journalNote(workoutId: string, key: string, value: string) {
  const current = readNoteJournal()
  const notes = current?.workoutId === workoutId ? current.notes : {}
  writeNoteJournal({ workoutId, notes: { ...notes, [key]: value } })
}

function unjournalNote(key: string) {
  const current = readNoteJournal()
  if (!current || !(key in current.notes)) return
  const { [key]: _done, ...rest } = current.notes
  writeNoteJournal({ workoutId: current.workoutId, notes: rest })
}

/** A saved note leaves the journal only when no later edit of it is unsaved. */
function unjournalSavedNote(key: string) {
  if (pendingNotes.has(key)) return
  if (list.some((entry) => entry.kind === 'note' && entry.key === key)) return
  unjournalNote(key)
}

/** Every field a set edit can write; an absent one removes it from the row. */
const loggedFields = ({
  weight,
  reps,
  partialReps,
  unilateral,
  rir,
  rirIsPlus,
  completedAt,
}: SetRecord): SetFields => ({
  weight,
  reps,
  partialReps,
  unilateral,
  rir,
  rirIsPlus,
  completedAt,
})

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Could not save')

const writeNoteText = (entry: NoteEntry) =>
  entry.key === WORKOUT_NOTE_KEY
    ? workouts.setNotes(entry.workoutId, entry.text)
    : workoutExercises.setNotes(entry.key, entry.text)

function take(saved: Entry[]) {
  list = list.filter((entry) => !saved.includes(entry))
}

async function flushesDone() {
  while (flushes.size > 0) await Promise.allSettled(flushes)
}

/** Resolves when the loop is idle or halted and no flush is running. */
async function settled() {
  while (loop || flushes.size > 0) {
    await loop
    await flushesDone()
  }
}

const initial = {
  workout: null,
  exercises: [],
  focusedExerciseId: null,
  pad: null,
  openSwipeSetId: null,
  previousByExercise: {},
  hydrated: false,
  hydratedWorkoutId: null,
  error: null,
  saveIssue: null,
  finishIssue: null,
  addSelection: [],
  addPosition: { kind: 'end' },
} satisfies Partial<SessionState>

/** Forgets every unsaved edit. The note journal is left to the caller. */
function clearQueue() {
  generation += 1
  for (const entry of list) if (entry.kind === 'action') entry.settle(false)
  list = []
  loop = null
  flushes.clear()
  failures = []
  failedEntry = null
  retrying = null
  finishRun = null
  closing = null
  committing = false
  waitingChanges.clear()
  pendingResets.clear()
  for (const timer of noteTimers.values()) clearTimeout(timer)
  noteTimers.clear()
  pendingNotes.clear()
}

export const useSessionStore = create<SessionState>((set, get) => {
  const mapSets = (setId: string, change: (row: SetRecord) => SetRecord) =>
    set((state) => ({
      exercises: state.exercises.map((entry) => {
        const swap = (row: SetRecord) => (row.id === setId ? change(row) : row)
        if (entry.sets.some((row) => row.id === setId)) return { ...entry, sets: entry.sets.map(swap) }
        if (entry.warmups.some((row) => row.id === setId)) {
          return { ...entry, warmups: entry.warmups.map(swap) }
        }
        return entry
      }),
    }))

  const findSet = (setId: string) => {
    for (const entry of get().exercises) {
      const found = entry.sets.find((row) => row.id === setId)
      if (found) return { entry, set: found, warmup: false }
      const warmup = entry.warmups.find((row) => row.id === setId)
      if (warmup) return { entry, set: warmup, warmup: true }
    }
    return undefined
  }

  /** The warm-ups of an exercise still to be inserted, if any. */
  const pendingWarmups = (workoutExerciseId: string) => {
    for (const item of list) {
      if (item.kind !== 'action' || !item.warmups) continue
      const { warmups } = item
      if (warmups.workoutExerciseId === workoutExerciseId && warmups.rows.length > 0) return warmups
    }
    return undefined
  }

  /**
   * Re-ramps the exercise warm-ups (same ids) from the given set 1 weight, in
   * memory; returns the changes to save. Rows still to be inserted count towards
   * the ramp and take their new values on the queued insert.
   */
  const reramp = (
    workoutExerciseId: string,
    firstWeightKg: number,
    unit: Unit,
    count?: number,
  ): Array<[string, SetFields]> => {
    const entry = get().exercises.find((candidate) => candidate.exercise.id === workoutExerciseId)
    const pending = pendingWarmups(workoutExerciseId)
    const total = count ?? (entry?.warmups.length ?? 0) + (pending?.rows.length ?? 0)
    if (!entry || (entry.warmups.length === 0 && !pending)) return []
    const ramp = warmupRamp(firstWeightKg, total, unit)
    if (pending) pending.rows = ramp.slice(entry.warmups.length)
    const byId = new Map(entry.warmups.map((row, i) => [row.id, ramp[i]]))
    set((state) => ({
      exercises: state.exercises.map((item) =>
        item.exercise.id === workoutExerciseId
          ? { ...item, warmups: item.warmups.map((row) => ({ ...row, ...byId.get(row.id) })) }
          : item,
      ),
    }))
    return [...byId].map(([id, step]) => [id, { weight: step.weight, reps: step.reps }])
  }

  const halted = () => get().saveIssue?.status === 'failed'

  /** Names an edit of one exercise; call it while the exercise is still in memory. */
  const exerciseEdit = (label: string, workoutExerciseId: string): SaveEdit => ({
    label,
    workoutExerciseId,
    exerciseRef: get().exercises.find((entry) => entry.exercise.id === workoutExerciseId)?.exercise
      .exerciseRef,
  })

  /** Stops at the failed entry: waiting callers give up and writes that are not held are dropped. */
  const halt = (failed: Entry, error: unknown) => {
    failedEntry = failed
    set({ saveIssue: { status: 'failed', edit: failed.edit }, error: messageOf(error) })
    const actions = list.filter((entry): entry is ActionEntry => entry.kind === 'action')
    list = list.filter((entry) => !(entry.kind === 'action' && entry.once))
    for (const action of actions) action.settle(false)
  }

  /** Call only when no write is running: decides what the ended writes mean. */
  const judge = () => {
    if (flushes.size > 0) return
    const unsaved = failures.flatMap(({ entries, error }) =>
      entries.filter((entry) => list.includes(entry)).map((entry) => ({ entry, error })),
    )
    failures = []
    if (unsaved.length > 0) {
      const first = unsaved.reduce((a, b) => (list.indexOf(b.entry) < list.indexOf(a.entry) ? b : a))
      halt(first.entry, first.error)
      return
    }
    // A flush saved the failed edit while nothing was retrying.
    if (!halted() || !failedEntry || list.includes(failedEntry)) return
    failedEntry = list[0] ?? null
    set(
      failedEntry
        ? { saveIssue: { status: 'failed', edit: failedEntry.edit } }
        : { saveIssue: null, error: null },
    )
  }

  const write = async (entry: Entry) => {
    if (entry.kind === 'action') await entry.run()
    else if (entry.kind === 'note') await writeNoteText(entry)
    else if (entry.changes.size > 0) {
      await sets.patchMany([...entry.changes].map(([id, change]) => [id, change.fields]))
    }
  }

  /** Writes the head of the list, one at a time, until the list is empty or a write is held. */
  async function drain(started: number) {
    for (;;) {
      await flushesDone()
      if (started !== generation) return
      judge()
      const head = list[0]
      if (!head || closing || halted()) break
      head.running += 1
      try {
        await write(head)
        if (started !== generation) return
        take([head])
        if (head.kind === 'action') head.settle(true)
        if (head.kind === 'note') unjournalSavedNote(head.key)
      } catch (error) {
        if (started !== generation) return
        if (head.kind === 'action' && head.once) {
          take([head])
          set({ error: messageOf(error) })
          head.settle(false)
        } else failures.push({ entries: [head], error })
      } finally {
        head.running -= 1
      }
    }
    loop = null
  }

  const kick = () => {
    if (loop || closing || halted() || list.length === 0) return
    const started = generation
    loop = Promise.resolve().then(() => drain(started))
  }

  /** Queues a repo call. Resolves with the result of its first attempt. */
  const enqueue = (
    edit: SaveEdit,
    run: () => Promise<unknown>,
    options: { once?: boolean; addFor?: string; warmups?: PendingWarmups } = {},
  ): Promise<boolean> =>
    new Promise((settle) => {
      const { once = false, addFor, warmups } = options
      if (!(halted() && once)) {
        list.push({ kind: 'action', edit, running: 0, run, once, addFor, warmups, settle })
      }
      if (halted()) settle(false)
      else kick()
    })

  /**
   * Queues what one tap changes in sets. It merges into the last entry while no
   * write includes that one; a removal always starts its own, so it is named.
   */
  const queueSets = (
    edit: SaveEdit,
    workoutExerciseId: string,
    changes: Array<[string, SetFields]>,
    removal = false,
  ) => {
    const reset = removal ? undefined : pendingResets.get(workoutExerciseId)
    if (reset) {
      // The reset may overwrite this edit: queue every working set whole, so it
      // is valid whatever the reset wrote.
      const working =
        get().exercises.find((item) => item.exercise.id === workoutExerciseId)?.sets ?? []
      if (changes.some(([id]) => working.some((row) => row.id === id))) {
        reset.edit = edit
        changes = [
          ...changes,
          ...working.map((row): [string, SetFields] => [row.id, loggedFields(row)]),
        ]
      }
    }
    const last = list[list.length - 1]
    let entry: SetEntry
    if (!removal && last?.kind === 'set' && last.running === 0) entry = last
    else {
      entry = { kind: 'set', edit, running: 0, changes: new Map() }
      list.push(entry)
    }
    for (const [id, fields] of changes) {
      const queued = entry.changes.get(id)
      entry.changes.set(id, {
        workoutExerciseId,
        edit: queued?.edit ?? edit,
        fields: { ...queued?.fields, ...fields },
      })
    }
    kick()
  }

  const setEdit = (found: NonNullable<ReturnType<typeof findSet>>): SaveEdit => {
    const rows = found.warmup ? found.entry.warmups : found.entry.sets
    const number = rows.findIndex((row) => row.id === found.set.id) + 1
    return exerciseEdit(`${found.warmup ? 'Warm-up' : 'Set'} ${number}`, found.entry.exercise.id)
  }

  /** Queues a check (`completedAt`) or an uncheck (`undefined`) of a set. */
  const queueCompleted = (
    found: NonNullable<ReturnType<typeof findSet>>,
    completedAt: number | undefined,
  ) => queueSets(setEdit(found), found.entry.exercise.id, [[found.set.id, { completedAt }]])

  async function loadPrevious(entries: SessionExercise[], workoutId: string) {
    const previous: Record<string, SetRecord[]> = {}
    for (const entry of entries) {
      previous[entry.exercise.id] = await workouts.previousSets(entry.exercise.exerciseRef, workoutId)
    }
    return previous
  }

  /** Applies notes a reload kept from reaching IndexedDB, then clears the journal. */
  async function replayNoteJournal(workoutId: string | undefined) {
    const journal = readNoteJournal()
    if (!journal) return
    writeNoteJournal(null)
    if (!workoutId || journal.workoutId !== workoutId) return
    for (const [key, value] of Object.entries(journal.notes)) {
      if (key === WORKOUT_NOTE_KEY) await workouts.setNotes(workoutId, value)
      else await workoutExercises.setNotes(key, value)
    }
  }

  /**
   * Re-reads the in-progress workout from Dexie, keeping focus where possible.
   * For the workout already in memory, the list on screen says which exercises it
   * holds and in what order, and their rows and notes win: they may be ahead of
   * the disk. Only the exercises in `added` are new from disk. Returns false,
   * changing nothing, when the workout was finished, discarded or replaced while
   * an add was being read.
   */
  async function refresh(changed?: { added: string[] }) {
    const started = generation
    const workout = await workouts.getInProgress()
    const session = workout && (await workouts.loadSession(workout.id))
    const previous = session ? await loadPrevious(session.exercises, session.workout.id) : {}
    if (changed && started !== generation) return false
    if (!workout || !session) {
      clearQueue()
      set({ ...initial, hydrated: true })
      return true
    }
    const state = get()
    const sameWorkout = state.hydratedWorkoutId === workout.id
    if (!sameWorkout) clearQueue()
    let exercises = session.exercises
    if (sameWorkout) {
      const merged = [...state.exercises]
      const position = (id: string) => merged.findIndex((entry) => entry.exercise.id === id)
      session.exercises.forEach((stored, index) => {
        const id = stored.exercise.id
        if (!changed?.added.includes(id) || position(id) >= 0) return
        const before = session.exercises
          .slice(0, index)
          .findLast((entry) => position(entry.exercise.id) >= 0)
        merged.splice(before ? position(before.exercise.id) + 1 : 0, 0, stored)
      })
      exercises = merged.map((entry, orderIndex) => ({
        ...entry,
        exercise: { ...entry.exercise, orderIndex },
      }))
    }
    set({
      ...(sameWorkout
        ? {}
        : {
            addSelection: [],
            addPosition: { kind: 'end' } as InsertPosition,
            saveIssue: null,
            finishIssue: null,
            error: null,
          }),
      workout: sameWorkout && state.workout ? state.workout : session.workout,
      exercises,
      previousByExercise: sameWorkout ? { ...state.previousByExercise, ...previous } : previous,
      focusedExerciseId: exercises.some((entry) => entry.exercise.id === state.focusedExerciseId)
        ? state.focusedExerciseId
        : (exercises[0]?.exercise.id ?? null),
      hydrated: true,
      hydratedWorkoutId: workout.id,
      pad: null,
      openSwipeSetId: null,
    })
    return true
  }

  /** Moves a debounced note into the list, so no timer write follows. */
  const queueNote = (key: string) => {
    clearTimeout(noteTimers.get(key))
    noteTimers.delete(key)
    const text = pendingNotes.get(key)
    pendingNotes.delete(key)
    const workoutId = get().workout?.id
    if (text === undefined || !workoutId) return
    const last = list[list.length - 1]
    if (last?.kind === 'note' && last.key === key && last.running === 0) last.text = text
    else {
      const edit: SaveEdit =
        key === WORKOUT_NOTE_KEY
          ? { label: 'Workout note', workoutExerciseId: null }
          : exerciseEdit('Exercise note', key)
      list.push({ kind: 'note', edit, running: 0, workoutId, key, text })
    }
    kick()
  }

  const queueNotes = () => {
    for (const key of [...pendingNotes.keys()]) queueNote(key)
  }

  const scheduleNote = (key: string, notes: string) => {
    pendingNotes.set(key, notes)
    const workoutId = get().workout?.id
    if (workoutId) journalNote(workoutId, key, notes)
    clearTimeout(noteTimers.get(key))
    noteTimers.set(
      key,
      setTimeout(() => queueNote(key), NOTE_DEBOUNCE_MS),
    )
  }

  const flushNotes = async () => {
    queueNotes()
    await settled()
  }

  /** `settled`, also waiting out a finish or discard that may yet fail and keep everything. */
  const drained = async () => {
    await settled()
    while (closing) {
      await closing.catch(() => undefined)
      await settled()
    }
  }

  const runRetry = async (): Promise<boolean> => {
    const started = generation
    const issue = get().saveIssue
    if (issue) set({ saveIssue: { status: 'retrying', edit: issue.edit } })
    for (;;) {
      queueNotes()
      kick()
      await drained()
      if (started !== generation || halted()) return false
      // Success is reported in the same step that finds nothing left.
      if (list.length === 0 && flushes.size === 0 && pendingNotes.size === 0) {
        set({ saveIssue: null, error: null })
        return true
      }
    }
  }

  const retrySave = () => {
    if (retrying) return retrying
    const run: Promise<boolean> = runRetry().finally(() => {
      if (retrying === run) retrying = null
    })
    retrying = run
    return run
  }

  /** Follows a background write: its entries leave the list only if it succeeds. */
  const track = (entries: Entry[], writing: Promise<void>, saved: () => void = () => {}) => {
    const started = generation
    for (const entry of entries) entry.running += 1
    const tracked: Promise<void> = writing
      .then(
        () => {
          if (started !== generation) return
          take(entries)
          saved()
        },
        (error: unknown) => {
          if (started === generation) failures.push({ entries, error })
        },
      )
      .then(() => {
        for (const entry of entries) entry.running -= 1
        flushes.delete(tracked)
        if (started === generation && !loop) judge()
      })
    flushes.add(tracked)
  }

  /**
   * The page may be gone in milliseconds: hand every edit that no running write
   * includes to IndexedDB immediately instead of waiting for the list or the
   * 400ms debounce. All unsaved set edits go in one transaction, so none reaches
   * disk without an L/R change or removal it depends on; IndexedDB keeps
   * same-store transactions in creation order. Nothing starts during a discard:
   * the repo only changes the workout status, so a flush would write abandoned
   * edits to a discarded workout. Nor during a finish commit, which starts only
   * once nothing is outstanding.
   */
  const flushPending = () => {
    if (closing) return
    queueNotes()
    const uncovered = list.filter((entry) => entry.kind !== 'action' && entry.running === 0)
    if (uncovered.some((entry) => entry.kind === 'set')) {
      const setEntries = list.filter((entry): entry is SetEntry => entry.kind === 'set')
      const folded = new Map<string, SetFields>()
      for (const entry of setEntries) {
        for (const [id, { fields }] of entry.changes) {
          const merged = { ...folded.get(id), ...fields }
          folded.set(id, merged.deletedAt != null ? { deletedAt: merged.deletedAt } : merged)
        }
      }
      track(setEntries, sets.patchMany([...folded]))
    }
    const keys = new Set(uncovered.flatMap((entry) => (entry.kind === 'note' ? [entry.key] : [])))
    for (const key of keys) {
      const notes = list.filter(
        (entry): entry is NoteEntry => entry.kind === 'note' && entry.key === key,
      )
      track(notes, writeNoteText(notes[notes.length - 1]), () => unjournalSavedNote(key))
    }
  }

  const addQueued = (workoutExerciseId: string) =>
    list.some((entry) => entry.kind === 'action' && entry.addFor === workoutExerciseId)

  /** Converts every set of the exercise and queues them as one edit. */
  const convertUnilateral = (workoutExerciseId: string, on: boolean) => {
    const target = get().exercises.find((entry) => entry.exercise.id === workoutExerciseId)
    if (!target) return
    const convert = (row: SetRecord) =>
      (row.unilateral != null) === on ? row : on ? toUnilateral(row) : fromUnilateral(row)
    const changes: Array<[string, SetFields]> = []
    for (const row of target.sets) {
      const next = convert(row)
      if (next === row) continue
      const { weight, reps, partialReps, unilateral } = next
      changes.push([row.id, { weight, reps, partialReps, unilateral }])
    }
    set((state) => ({
      exercises: state.exercises.map((entry) =>
        entry.exercise.id === workoutExerciseId
          ? {
              ...entry,
              sets: entry.sets.map(convert),
            }
          : entry,
      ),
      pad: state.pad && target.sets.some((row) => row.id === state.pad?.setId) ? null : state.pad,
      openSwipeSetId: null,
    }))
    if (changes.length > 0) {
      queueSets(exerciseEdit('L/R change', workoutExerciseId), workoutExerciseId, changes)
    }
  }

  /**
   * Puts a stored swap on screen. Notes and order stay as in memory, and a Keep
   * swap writes no sets, so those stay too. A reset brings its own rows, unless
   * a working set was edited meanwhile: then the sets on screen are saved again.
   */
  const applySwap = (swapped: SessionExercise, previous: SetRecord[], mode: SwapMode) => {
    const id = swapped.exercise.id
    const kept = get().exercises.find((entry) => entry.exercise.id === id)
    if (!kept) return
    const reset = mode === 'reset' ? pendingResets.get(id) : undefined
    const next: SessionExercise = {
      exercise: {
        ...swapped.exercise,
        notes: kept.exercise.notes,
        orderIndex: kept.exercise.orderIndex,
      },
      sets:
        !reset || reset.edit
          ? kept.sets
          : swapped.sets.filter((row) => kept.sets.some((shown) => shown.id === row.id)),
      warmups: reset ? swapped.warmups : kept.warmups,
    }
    set((state) => ({
      exercises: state.exercises.map((entry) => (entry.exercise.id === id ? next : entry)),
      previousByExercise: { ...state.previousByExercise, [id]: previous },
      pad: null,
      openSwipeSetId: null,
    }))
    // A flush may have saved the edit before the reset overwrote it.
    if (reset?.edit && kept.sets.length > 0) {
      queueSets(
        reset.edit,
        id,
        kept.sets.map((row): [string, SetFields] => [row.id, loggedFields(row)]),
      )
    }
  }

  /**
   * Makes a change once the queued rows it depends on are saved, retrying them
   * if they failed. It is dropped when an edit is still unsaved after the wait.
   */
  const afterQueued = (blocked: () => boolean, change: () => void) => {
    const run = async () => {
      const started = generation
      do {
        if (get().saveIssue) await retrySave()
        else await drained()
        if (started !== generation || get().saveIssue) return
      } while (blocked())
      change()
    }
    const waiting: Promise<void> = run().finally(() => {
      waitingChanges.delete(waiting)
    })
    waitingChanges.add(waiting)
    return waiting
  }

  /**
   * Stores the rows of a warm-up count increase one by one, taking each off as
   * it lands, so a retry creates only what is still missing.
   */
  const insertWarmups = async (edit: SaveEdit, pending: PendingWarmups) => {
    const started = generation
    const id = pending.workoutExerciseId
    while (pending.rows.length > 0) {
      if (!get().exercises.some((entry) => entry.exercise.id === id)) return
      const fields = pending.rows[0]
      const created = await sets.addWarmup(id, fields)
      if (started !== generation) return
      // A new set 1 weight may have re-ramped this row while it was being stored.
      const latest = pending.rows[0]
      pending.rows = pending.rows.slice(1)
      set((state) => ({
        exercises: state.exercises.map((item) =>
          item.exercise.id === id
            ? { ...item, warmups: [...item.warmups, { ...created, ...latest }] }
            : item,
        ),
      }))
      if (latest !== fields) {
        queueSets(edit, id, [[created.id, { weight: latest.weight, reps: latest.reps }]])
      }
    }
  }

  /**
   * One warm-up count tap, decided once: existing rows are re-ramped or removed
   * right away, and the values of the new rows are fixed before they are queued.
   */
  const changeWarmupCount = (workoutExerciseId: string, count: number, unit: Unit) => {
    const entry = get().exercises.find((item) => item.exercise.id === workoutExerciseId)
    if (!entry) return
    const target = Math.min(WARMUP_MAX, Math.max(0, Math.round(count)))
    const current = entry.warmups
    if (target === current.length) return
    const edit = exerciseEdit('Warm-ups', workoutExerciseId)
    const noneChecked = current.every((row) => row.completedAt == null)
    const firstWeight = entry.sets[0]?.weight ?? 0

    if (target < current.length) {
      const removable = current.filter((row) => row.completedAt == null).reverse()
      const doomed = removable.slice(0, current.length - target)
      const doomedIds = new Set(doomed.map((row) => row.id))
      set((state) => ({
        exercises: state.exercises.map((item) =>
          item.exercise.id === workoutExerciseId
            ? { ...item, warmups: item.warmups.filter((row) => !doomedIds.has(row.id)) }
            : item,
        ),
        pad: state.pad && doomedIds.has(state.pad.setId) ? null : state.pad,
        openSwipeSetId: null,
      }))
      const deletedAt = Date.now()
      const changes: Array<[string, SetFields]> = doomed.map((row) => [row.id, { deletedAt }])
      if (noneChecked) changes.push(...reramp(workoutExerciseId, firstWeight, unit))
      if (changes.length > 0) queueSets(edit, workoutExerciseId, changes, true)
      return
    }

    // Increase: none checked re-ramps everything, else new rows copy the last warm-up.
    const ramp = warmupRamp(firstWeight, target, unit)
    const last = current[current.length - 1]
    if (noneChecked) {
      const changes = reramp(workoutExerciseId, firstWeight, unit, target)
      if (changes.length > 0) queueSets(edit, workoutExerciseId, changes)
    }
    const warmups: PendingWarmups = {
      workoutExerciseId,
      rows: ramp
        .slice(current.length)
        .map((step) => (noneChecked || !last ? step : { weight: last.weight, reps: last.reps })),
    }
    return enqueue(edit, () => insertWarmups(edit, warmups), { warmups })
  }

  const runFinish = async (): Promise<FinishResult | null> => {
    const workout = get().workout
    if (!workout) return null
    const started = generation
    if (get().finishIssue === 'failed') set({ finishIssue: 'retrying' })
    for (;;) {
      if (get().saveIssue) break
      queueNotes()
      await drained()
      if (started !== generation) return null
      if (get().saveIssue) break
      if (waitingChanges.size > 0) await Promise.allSettled(waitingChanges)
      else if (list.length === 0 && flushes.size === 0 && pendingNotes.size === 0) {
        return commitFinish(workout.id)
      }
    }
    // The save card takes over.
    set({ finishIssue: null })
    throw new UnsavedEditsError()
  }

  /**
   * Call in the same step that finds nothing outstanding: no await comes before
   * the writes are held and edits refused, so no input fits in between.
   */
  const commitFinish = async (workoutId: string) => {
    const commit = workouts.finish(workoutId)
    closing = commit
    committing = true
    set({ pad: null })
    let result: FinishResult
    try {
      result = await commit
    } catch (error) {
      closing = null
      committing = false
      set({ finishIssue: 'failed' })
      kick()
      throw error
    }
    clearQueue()
    writeNoteJournal(null)
    useRestTimerStore.getState().clear()
    set({ ...initial, hydrated: true })
    return result
  }

  return {
    ...initial,

    hydrate() {
      if (inflightHydrate) return inflightHydrate
      inflightHydrate = (async () => {
        const workout = await workouts.getInProgress()
        if (workout && get().hydratedWorkoutId === workout.id) {
          set({ hydrated: true })
        } else {
          await replayNoteJournal(workout?.id)
          await refresh()
        }
        // A stored rest timer survives a reload only for the workout it belongs to.
        useRestTimerStore.getState().reconcile(get().workout?.id ?? null)
      })().finally(() => {
        inflightHydrate = null
      })
      return inflightHydrate
    },

    async start(programId, dayId) {
      const id = await workouts.startFromProgramDay(programId, dayId)
      clearQueue()
      writeNoteJournal(null)
      set({ ...initial })
      await refresh()
      return id
    },

    focusExercise(workoutExerciseId) {
      // The pad belongs to a set on screen: leaving its exercise closes it.
      const pad = get().pad
      const keep =
        pad &&
        get().exercises.some(
          (entry) =>
            entry.exercise.id === workoutExerciseId &&
            [...entry.warmups, ...entry.sets].some((row) => row.id === pad.setId),
        )
      set({ focusedExerciseId: workoutExerciseId, pad: keep ? pad : null, openSwipeSetId: null })
    },

    openPad(setId, field, side, unit) {
      const found = findSet(setId)
      if (!found) return
      const current = get().pad
      if (
        current &&
        current.setId === setId &&
        current.entry.field === field &&
        current.entry.side === side
      ) {
        return
      }
      set({
        pad: { setId, entry: padEntryFor(found.set, field, side, unit) },
        focusedExerciseId: found.entry.exercise.id,
        openSwipeSetId: null,
      })
    },

    syncPadUnit(unit) {
      const pad = get().pad
      if (!pad || pad.entry.unit === unit) return
      const found = findSet(pad.setId)
      if (!found) {
        set({ pad: null })
        return
      }
      set({
        pad: { setId: pad.setId, entry: padEntryFor(found.set, pad.entry.field, pad.entry.side, unit) },
      })
    },

    padKey(key) {
      if (committing) return
      const pad = get().pad
      if (!pad) return
      const entry = applyPadKey(pad.entry, key)
      if (entry === pad.entry) return
      const found = findSet(pad.setId)
      if (!found) return
      const fields = applyEntry(found.set, entry)
      const uncheck = found.set.completedAt != null && !canCheck({ ...found.set, ...fields })
      set({ pad: { setId: pad.setId, entry } })
      mapSets(pad.setId, (row) => {
        const next = { ...row, ...fields }
        if (uncheck) delete next.completedAt
        return next
      })
      const changes: Array<[string, SetFields]> = [
        [pad.setId, uncheck ? { ...fields, completedAt: undefined } : fields],
      ]
      // WARM-4: set 1 weight drives the ramp until a warm-up is checked.
      if (
        !found.warmup &&
        fields.weight !== undefined &&
        found.entry.sets[0]?.id === pad.setId &&
        found.entry.warmups.every((row) => row.completedAt == null)
      ) {
        changes.push(...reramp(found.entry.exercise.id, fields.weight, pad.entry.unit))
      }
      queueSets(setEdit(found), found.entry.exercise.id, changes)
    },

    padNext() {
      const pad = get().pad
      if (!pad) return
      const next = nextCursor(
        { setId: pad.setId, field: pad.entry.field, side: pad.entry.side },
        // Unchecked warm-ups come first, then the working sets (checked warm-ups left the table).
        get().exercises.map((entry) => ({
          sets: [...entry.warmups.filter((row) => row.completedAt == null), ...entry.sets],
        })),
      )
      if (!next) {
        set({ pad: null })
        return
      }
      set({ pad: null })
      get().openPad(next.setId, next.field, next.side, pad.entry.unit)
    },

    closePad() {
      set({ pad: null })
    },

    setRir(setId, rir, rirIsPlus) {
      if (committing) return
      const found = findSet(setId)
      if (!found) return
      mapSets(setId, (row) => ({ ...row, rir, rirIsPlus }))
      queueSets(setEdit(found), found.entry.exercise.id, [[setId, { rir, rirIsPlus }]])
    },

    toggleComplete(setId, unit) {
      if (committing) return
      const found = findSet(setId)
      if (!found) return
      if (found.warmup) {
        get().toggleWarmup(setId, unit)
        return
      }
      if (found.set.completedAt != null) {
        mapSets(setId, (row) => {
          const next = { ...row }
          delete next.completedAt
          return next
        })
        queueCompleted(found, undefined)
        return
      }
      if (!canCheck(found.set)) {
        const target = firstEmptyReps(found.set)
        get().openPad(setId, target.field, target.side, unit)
        return
      }
      const completedAt = Date.now()
      mapSets(setId, (row) => ({ ...row, completedAt }))
      queueCompleted(found, completedAt)
      // Checking a set is training: a paused workout clock starts again.
      get().resume()
      useRestTimerStore.getState().onSetCompleted(found.entry.exercise.id)
      // Checking the last set of an exercise moves on to the next one to do.
      const target = nextIncompleteExercise(
        get().exercises.map((entry) => ({ id: entry.exercise.id, sets: entry.sets })),
        found.entry.exercise.id,
      )
      if (target) set({ focusedExerciseId: target, pad: null, openSwipeSetId: null })
    },

    toggleWarmup(setId, unit) {
      if (committing) return
      const found = findSet(setId)
      if (!found || !found.warmup) return
      if (found.set.completedAt != null) {
        mapSets(setId, (row) => {
          const next = { ...row }
          delete next.completedAt
          return next
        })
        queueCompleted(found, undefined)
        return
      }
      if (!canCheck(found.set)) {
        const target = firstEmptyReps(found.set)
        get().openPad(setId, target.field, target.side, unit)
        return
      }
      const completedAt = Date.now()
      mapSets(setId, (row) => ({ ...row, completedAt }))
      // A checked warm-up leaves the table, so a pad on it closes.
      if (get().pad?.setId === setId) set({ pad: null })
      queueCompleted(found, completedAt)
      get().resume()
      // No rest between warm-ups; only the one that leaves none unchecked starts one.
      const left = found.entry.warmups.filter((row) => row.id !== setId && row.completedAt == null)
      if (left.length === 0) useRestTimerStore.getState().start(WARMUP_LAST_REST_SECONDS)
    },

    async setWarmupCount(workoutExerciseId, count, unit) {
      if (committing) return
      if (get().saveIssue && !(await retrySave())) return
      let inserting: Promise<boolean> | undefined
      const change = () => {
        inserting = changeWarmupCount(workoutExerciseId, count, unit)
      }
      // A second count change must see every row of the first, and a reset replaces them.
      const blocked = () =>
        pendingResets.has(workoutExerciseId) || pendingWarmups(workoutExerciseId) !== undefined
      if (blocked()) await afterQueued(blocked, change)
      else change()
      await inserting
    },

    pause() {
      if (committing) return
      const workout = get().workout
      if (!workout || workout.pausedAt != null) return
      const at = Date.now()
      set({ workout: { ...workout, pausedAt: at } })
      void enqueue({ label: 'Workout timer', workoutExerciseId: null }, () =>
        workouts.pause(workout.id, at),
      )
    },

    resume() {
      if (committing) return
      const workout = get().workout
      if (!workout || workout.pausedAt == null) return
      const at = Date.now()
      set({
        workout: {
          ...workout,
          pausedAt: null,
          pausedMs: (workout.pausedMs ?? 0) + Math.max(0, at - workout.pausedAt),
        },
      })
      void enqueue({ label: 'Workout timer', workoutExerciseId: null }, () =>
        workouts.resume(workout.id, at),
      )
    },

    async addSet(workoutExerciseId) {
      if (committing) return
      if (get().saveIssue && !(await retrySave())) return
      const add = () =>
        enqueue(
          exerciseEdit('New set', workoutExerciseId),
          async () => {
            const created = await sets.add(workoutExerciseId)
            set((state) => ({
              exercises: state.exercises.map((entry) =>
                entry.exercise.id === workoutExerciseId
                  ? { ...entry, sets: [...entry.sets, created] }
                  : entry,
              ),
            }))
          },
          { addFor: workoutExerciseId },
        )
      if (!pendingResets.has(workoutExerciseId)) {
        await add()
        return
      }
      let adding: Promise<boolean> | undefined
      await afterQueued(
        () => pendingResets.has(workoutExerciseId),
        () => {
          // The exercise may have been removed during the wait.
          if (get().exercises.some((entry) => entry.exercise.id === workoutExerciseId)) {
            adding = add()
          }
        },
      )
      await adding
    },

    setUnilateral(workoutExerciseId, on) {
      if (committing) return
      // The new row must be in memory before a conversion is queued, or it would miss
      // it; a reset would overwrite the converted rows.
      const blocked = () => pendingResets.has(workoutExerciseId) || addQueued(workoutExerciseId)
      if (!blocked()) {
        convertUnilateral(workoutExerciseId, on)
        return
      }
      void afterQueued(blocked, () => convertUnilateral(workoutExerciseId, on))
    },

    removeSet(setId) {
      if (committing) return
      const found = findSet(setId)
      if (!found) return
      const workoutExerciseId = found.entry.exercise.id
      set((state) => ({
        exercises: state.exercises.map((entry) => ({
          ...entry,
          sets: entry.sets.filter((row) => row.id !== setId),
          warmups: entry.warmups.filter((row) => row.id !== setId),
        })),
        pad: state.pad?.setId === setId ? null : state.pad,
        openSwipeSetId: null,
      }))
      queueSets(
        exerciseEdit('Set removal', workoutExerciseId),
        workoutExerciseId,
        [[setId, { deletedAt: Date.now() }]],
        true,
      )
    },

    setSwipeOpen(setId) {
      set({ openSwipeSetId: setId })
    },

    async swap(workoutExerciseId, newRef, mode) {
      if (committing) return false
      if (pendingResets.has(workoutExerciseId)) return false
      const reset = mode === 'reset' ? { edit: null } : undefined
      if (reset) pendingResets.set(workoutExerciseId, reset)
      try {
        if (get().saveIssue && !(await retrySave())) return false
        const workoutId = get().workout?.id
        if (!workoutId) return false
        return await enqueue(
          exerciseEdit('Exercise swap', workoutExerciseId),
          async () => {
            const started = generation
            // Read first: once the swap is stored, memory must follow in one step.
            const previous = await workouts.previousSets(newRef, workoutId)
            const swapped = await workoutExercises.swap(workoutExerciseId, newRef, mode)
            if (started === generation) applySwap(swapped, previous, mode)
          },
          { once: true },
        )
      } finally {
        if (reset && pendingResets.get(workoutExerciseId) === reset) {
          pendingResets.delete(workoutExerciseId)
        }
      }
    },

    toggleAddPick(ref) {
      set(({ addSelection }) => ({
        addSelection: addSelection.some((r) => refKey(r) === refKey(ref))
          ? addSelection.filter((r) => refKey(r) !== refKey(ref))
          : [...addSelection, ref],
      }))
    },

    clearAddPicks() {
      set({ addSelection: [], addPosition: { kind: 'end' } })
    },

    setAddPosition(position) {
      set({ addPosition: position })
    },

    async addExercises(refs, position) {
      if (committing) return false
      if (get().saveIssue && !(await retrySave())) return false
      const workoutId = get().workout?.id
      if (!workoutId) return false
      let ids: string[] = []
      const added = await enqueue(
        { label: 'New exercise', workoutExerciseId: null },
        async () => {
          ids = await workoutExercises.insert(workoutId, refs, position)
        },
        { once: true },
      )
      if (!added) return false
      // The exercises are stored even when the workout has since left the screen.
      if (!(await refresh({ added: ids }))) return true
      set({ addSelection: [], addPosition: { kind: 'end' } })
      get().focusExercise(ids[0])
      return true
    },

    async removeExercise(workoutExerciseId) {
      if (committing) return
      if (get().saveIssue && !(await retrySave())) return
      const exercises = get().exercises
      const index = exercises.findIndex((entry) => entry.exercise.id === workoutExerciseId)
      if (index < 0) return
      if (exercises.length <= 1) throw new LastExerciseError()

      const doomed = exercises[index]
      const setIds = new Set([...doomed.sets, ...doomed.warmups].map((row) => row.id))
      // Every unsaved edit of its sets is dropped together, so an L/R change stays whole.
      // An entry is then named by an edit still in it, and leaves the list when none is.
      list = list.filter((entry) => {
        if (entry.kind !== 'set' || entry.running > 0) return true
        let dropped = false
        for (const [id, change] of entry.changes) {
          if (change.workoutExerciseId !== workoutExerciseId) continue
          entry.changes.delete(id)
          dropped = true
        }
        if (!dropped) return true
        const [left] = entry.changes.values()
        if (left) entry.edit = left.edit
        return left !== undefined
      })
      clearTimeout(noteTimers.get(workoutExerciseId))
      noteTimers.delete(workoutExerciseId)
      if (pendingNotes.delete(workoutExerciseId)) unjournalNote(workoutExerciseId)

      const edit = exerciseEdit('Exercise removal', workoutExerciseId)
      const wasFocused = get().focusedExerciseId === workoutExerciseId
      const neighbour = exercises[index + 1] ?? exercises[index - 1]
      set((state) => ({
        exercises: state.exercises
          .filter((entry) => entry.exercise.id !== workoutExerciseId)
          .map((entry, orderIndex) => ({ ...entry, exercise: { ...entry.exercise, orderIndex } })),
        focusedExerciseId: wasFocused ? neighbour.exercise.id : state.focusedExerciseId,
        pad: state.pad && setIds.has(state.pad.setId) ? null : state.pad,
        openSwipeSetId: null,
      }))
      await enqueue(edit, () => workoutExercises.remove(workoutExerciseId))
    },

    setExerciseNote(workoutExerciseId, notes) {
      if (committing) return
      set((state) => ({
        exercises: state.exercises.map((entry) =>
          entry.exercise.id === workoutExerciseId
            ? { ...entry, exercise: { ...entry.exercise, notes } }
            : entry,
        ),
      }))
      scheduleNote(workoutExerciseId, notes)
    },

    setWorkoutNote(notes) {
      if (committing) return
      set((state) => ({ workout: state.workout ? { ...state.workout, notes } : state.workout }))
      scheduleNote(WORKOUT_NOTE_KEY, notes)
    },

    flushNotes,
    flushPending,
    retrySave,

    finish() {
      if (finishRun) return finishRun
      const run: Promise<FinishResult | null> = runFinish().finally(() => {
        if (finishRun === run) finishRun = null
      })
      finishRun = run
      return run
    },

    async discard() {
      const workout = get().workout
      if (!workout) return
      const started = generation
      // A finish that is committing decides first.
      while (closing) await closing.catch(() => undefined)
      if (started !== generation) return
      // Holds the loop: the write in flight and any flush end, nothing new starts.
      const run = (async () => {
        await settled()
        await workouts.discard(workout.id)
      })()
      closing = run
      try {
        await run
      } catch (error) {
        closing = null
        kick()
        throw error
      }
      clearQueue()
      writeNoteJournal(null)
      useRestTimerStore.getState().clear()
      set({ ...initial, hydrated: true })
    },

    reset() {
      clearQueue()
      writeNoteJournal(null)
      useRestTimerStore.getState().clear()
      set({ ...initial })
    },
  }
})

// Persist the last edit if the app is closed, reloaded or backgrounded right after a tap.
if (typeof window !== 'undefined') {
  const flush = () => useSessionStore.getState().flushPending()
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
}
