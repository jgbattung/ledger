import { create } from 'zustand'
import { newId } from '@/db/ids'
import { programs } from '@/db/repos'
import { refKey } from '@/exercises/listing'
import { emptyDraft, nextDayName, programTreeToDraft } from '@/programs/model'
import type { DraftDay, DraftExercise, ExerciseTargets, ProgramDraft } from '@/programs/model'
import type { ExerciseRef } from '@/db/types'

/**
 * In-memory program editor draft. Not persisted: the draft only reaches
 * Dexie through `commit`, which hands it to `programs.saveTree`.
 */
type PersistedFlags = Pick<ProgramDraft, 'isActive' | 'isArchived'>

type ProgramDraftState = {
  draft: ProgramDraft | null
  /** JSON snapshot of the draft at load/commit, for dirty checks. */
  baseline: string
  selectedDayId: string | null
  namePromptOpen: boolean
  /** Exercises ticked in the picker, in add order. Lives here (not in the
   * picker) so it survives the trip to the create form and back. */
  pickerSelection: ExerciseRef[]

  startNew: () => void
  /** Resolves false when the program does not exist (or is deleted). */
  load: (id: string) => Promise<boolean>
  setName: (name: string) => void
  setNotes: (notes: string) => void
  /** 0 or undefined means no target (stored as absent). */
  setTargetCycleCount: (value: number | undefined) => void
  addDay: () => void
  /** Appends a copy of the day, with new ids, and selects it. */
  duplicateDay: (dayId: string) => void
  renameDay: (dayId: string, name: string) => void
  setDayNotes: (dayId: string, notes: string) => void
  removeDay: (dayId: string) => void
  changeDayToRest: (dayId: string) => void
  selectDay: (dayId: string) => void
  addExercises: (dayId: string, refs: ExerciseRef[]) => void
  togglePick: (ref: ExerciseRef) => void
  clearPicks: () => void
  removeExercise: (dayId: string, exerciseId: string) => void
  /** Reorders the days; ignored unless `orderedIds` is a permutation of the day ids. */
  reorderDays: (orderedIds: string[]) => void
  /** Reorders one day's exercises; ignored unless `orderedIds` is a permutation. */
  reorderExercises: (dayId: string, orderedIds: string[]) => void
  updateExercise: (dayId: string, exerciseId: string, targets: ExerciseTargets) => void
  closeNamePrompt: () => void
  commit: (opts?: { activate?: boolean }) => Promise<void>
  applyPersistedFlags: (patch: Partial<PersistedFlags>) => void
  reset: () => void
}

const INITIAL = {
  draft: null,
  baseline: '',
  selectedDayId: null,
  namePromptOpen: false,
  pickerSelection: [] as ExerciseRef[],
} as const

const snapshot = (draft: ProgramDraft | null) => JSON.stringify(draft)

/** Replaces one day by id; no-op when the day does not exist. */
function mapDay(
  draft: ProgramDraft | null,
  dayId: string,
  fn: (day: DraftDay) => DraftDay,
): ProgramDraft | null {
  if (!draft || !draft.days.some((day) => day.id === dayId)) return draft
  return { ...draft, days: draft.days.map((day) => (day.id === dayId ? fn(day) : day)) }
}

/** Items rebuilt in `orderedIds` order, or null when it is not a permutation of their ids. */
function permute<T extends { id: string }>(items: T[], orderedIds: string[]): T[] | null {
  if (orderedIds.length !== items.length) return null
  const byId = new Map(items.map((item) => [item.id, item]))
  const result: T[] = []
  for (const id of orderedIds) {
    const item = byId.get(id)
    if (!item) return null
    byId.delete(id)
    result.push(item)
  }
  return result
}

export const useProgramDraftStore = create<ProgramDraftState>((set, get) => ({
  ...INITIAL,

  startNew: () => {
    const draft = emptyDraft()
    set({
      draft,
      baseline: snapshot(draft),
      selectedDayId: draft.days[0].id,
      namePromptOpen: true,
    })
  },

  load: async (id) => {
    const tree = await programs.loadTree(id)
    if (!tree) return false
    const draft = programTreeToDraft(tree)
    set({
      draft,
      baseline: snapshot(draft),
      selectedDayId: draft.days[0]?.id ?? null,
      namePromptOpen: false,
    })
    return true
  },

  setName: (name) => set(({ draft }) => ({ draft: draft && { ...draft, name } })),

  // Empty notes are stored as absent so clearing a field never reads as dirty.
  setNotes: (notes) =>
    set(({ draft }) => ({ draft: draft && { ...draft, notes: notes || undefined } })),

  setTargetCycleCount: (value) =>
    set(({ draft }) => ({ draft: draft && { ...draft, targetCycleCount: value || undefined } })),

  addDay: () =>
    set(({ draft }) => {
      if (!draft) return {}
      const day: DraftDay = { id: newId(), name: nextDayName(draft.days), exercises: [] }
      return { draft: { ...draft, days: [...draft.days, day] }, selectedDayId: day.id }
    }),

  duplicateDay: (dayId) =>
    set(({ draft }) => {
      const day = draft?.days.find((d) => d.id === dayId)
      if (!draft || !day) return {}
      const copy: DraftDay = {
        ...day,
        id: newId(),
        name: `${day.name} copy`,
        exercises: day.exercises.map((e) => ({ ...e, id: newId(), exerciseRef: { ...e.exerciseRef } })),
      }
      return { draft: { ...draft, days: [...draft.days, copy] }, selectedDayId: copy.id }
    }),

  renameDay: (dayId, name) =>
    set(({ draft }) => ({ draft: mapDay(draft, dayId, (day) => ({ ...day, name })) })),

  setDayNotes: (dayId, notes) =>
    set(({ draft }) => ({ draft: mapDay(draft, dayId, (day) => ({ ...day, notes: notes || undefined })) })),

  removeDay: (dayId) =>
    set(({ draft, selectedDayId }) => {
      if (!draft || draft.days.length <= 1) return {}
      const index = draft.days.findIndex((day) => day.id === dayId)
      if (index === -1) return {}
      const days = draft.days.filter((day) => day.id !== dayId)
      const neighbour = days[Math.min(index, days.length - 1)]
      return {
        draft: { ...draft, days },
        selectedDayId: selectedDayId === dayId ? neighbour.id : selectedDayId,
      }
    }),

  changeDayToRest: (dayId) =>
    set(({ draft }) => ({ draft: mapDay(draft, dayId, (day) => ({ ...day, exercises: [] })) })),

  selectDay: (dayId) =>
    set(({ draft }) =>
      draft?.days.some((day) => day.id === dayId) ? { selectedDayId: dayId } : {},
    ),

  addExercises: (dayId, refs) =>
    set(({ draft }) => ({
      draft: mapDay(draft, dayId, (day) => {
        const present = new Set(day.exercises.map((e) => refKey(e.exerciseRef)))
        const added: DraftExercise[] = []
        for (const ref of refs) {
          if (present.has(refKey(ref))) continue
          present.add(refKey(ref))
          added.push({ id: newId(), exerciseRef: ref })
        }
        return { ...day, exercises: [...day.exercises, ...added] }
      }),
    })),

  togglePick: (ref) =>
    set(({ pickerSelection }) => ({
      pickerSelection: pickerSelection.some((r) => refKey(r) === refKey(ref))
        ? pickerSelection.filter((r) => refKey(r) !== refKey(ref))
        : [...pickerSelection, ref],
    })),

  clearPicks: () => set({ pickerSelection: [] }),

  removeExercise: (dayId, exerciseId) =>
    set(({ draft }) => ({
      draft: mapDay(draft, dayId, (day) => ({
        ...day,
        exercises: day.exercises.filter((e) => e.id !== exerciseId),
      })),
    })),

  reorderDays: (orderedIds) =>
    set(({ draft }) => {
      const days = draft && permute(draft.days, orderedIds)
      return draft && days ? { draft: { ...draft, days } } : {}
    }),

  reorderExercises: (dayId, orderedIds) =>
    set(({ draft }) => ({
      draft: mapDay(draft, dayId, (day) => {
        const exercises = permute(day.exercises, orderedIds)
        return exercises ? { ...day, exercises } : day
      }),
    })),

  // Absent values stay undefined (never null or ""), in canonical key order,
  // so clearing a field and re-saving the original values reads clean.
  updateExercise: (dayId, exerciseId, targets) =>
    set(({ draft }) => ({
      draft: mapDay(draft, dayId, (day) => ({
        ...day,
        exercises: day.exercises.map((e) =>
          e.id === exerciseId
            ? {
                id: e.id,
                exerciseRef: e.exerciseRef,
                workingSets: targets.workingSets ?? undefined,
                repMin: targets.repMin ?? undefined,
                repMax: targets.repMax ?? undefined,
                rirTarget: targets.rirTarget ?? undefined,
                restSeconds: targets.restSeconds ?? undefined,
                warmupSetCount: targets.warmupSetCount ?? undefined,
                notes: targets.notes || undefined,
              }
            : e,
        ),
      })),
    })),

  closeNamePrompt: () => set({ namePromptOpen: false }),

  commit: async (opts = {}) => {
    const { draft } = get()
    if (!draft) return
    const activate = opts.activate ?? false
    await programs.saveTree(draft, { activate })
    // Only the saved snapshot becomes the baseline, so an edit made while
    // the save was in flight still reads as dirty.
    const saved: ProgramDraft = {
      ...draft,
      isNew: false,
      isActive: activate ? true : draft.isActive,
    }
    set(({ draft: current }) => ({
      draft:
        current && current.id === saved.id
          ? { ...current, isNew: false, isActive: saved.isActive }
          : current,
      baseline: snapshot(saved),
    }))
  },

  applyPersistedFlags: (patch) =>
    set(({ draft, baseline }) => {
      if (!draft) return {}
      return {
        draft: { ...draft, ...patch },
        baseline: baseline ? JSON.stringify({ ...JSON.parse(baseline), ...patch }) : baseline,
      }
    }),

  reset: () => set({ ...INITIAL }),
}))

/** True when the draft differs from what was last loaded or saved. */
export const selectIsDirty = (state: ProgramDraftState): boolean =>
  state.draft !== null && snapshot(state.draft) !== state.baseline
