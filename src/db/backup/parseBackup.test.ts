// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { BackupFileError, parseBackup } from '@/db/backup/backupFile'
import type { Photo } from '@/db/types'
import { addCopy, LAUNCH_BACKUPS, removeRows, rowOf, type BackupFile, type Row } from '@/test/launchBackups'

/**
 * Which files may replace the user's data. Each case breaks one thing in a
 * frozen launch backup, which is itself accepted.
 */

const { finished, paused } = LAUNCH_BACKUPS
const schema = { schemaVersion: 1, tableNames: Object.keys(finished().tables) }
const parse = (file: unknown) => parseBackup(JSON.stringify(file), schema)

/** `accepted`, or the kind the file was refused with. */
function verdict(text: string): unknown {
  try {
    parseBackup(text, schema)
    return 'accepted'
  } catch (error) {
    if (!(error instanceof BackupFileError)) throw error
    return error.kind
  }
}
const verdictOf = (file: unknown) => verdict(JSON.stringify(file))

type Case = [name: string, base: () => BackupFile, change: (file: BackupFile) => void]
const changed = (base: () => BackupFile, change: (file: BackupFile) => void) => {
  const file = base()
  change(file)
  return file
}

/** Workout `w0` under another id, with its exercise still pointing at it. */
const renameWorkout = (file: BackupFile, id: string) => {
  rowOf(file, 'workouts', 'w0').id = id
  rowOf(file, 'workoutExercises', 'e0').workoutId = id
}

const DAY = 86_400_000

describe('parseBackup', () => {
  it.each([
    ['finished', finished],
    ['paused', paused],
  ])('reads the frozen launch %s file, every row and photo byte', async (_name, load) => {
    const { tables, exportedAt } = parse(load())
    expect(exportedAt).toBe(load().exportedAt)
    const photos = await Promise.all(
      (tables.photos as Photo[]).map(async (photo) => {
        const encode = async (blob: Blob) => ({
          $blob: { type: blob.type, base64: Buffer.from(await blob.arrayBuffer()).toString('base64') },
        })
        return { ...photo, blob: await encode(photo.blob), thumbnailBlob: await encode(photo.thumbnailBlob!) }
      }),
    )
    expect({ ...tables, photos }).toEqual(load().tables)
  })

  it.each([
    ['text that is not JSON', 'not a backup', 'foreign'],
    ['JSON that is not an object', 'null', 'foreign'],
    ['another format', JSON.stringify({ ...finished(), format: 'other' }), 'foreign'],
    ['a newer version', JSON.stringify({ ...finished(), schemaVersion: 2 }), 'newer'],
    ['an older version', JSON.stringify({ ...finished(), schemaVersion: 0 }), 'damaged'],
    ['a version that is not a number', JSON.stringify({ ...finished(), schemaVersion: '2' }), 'damaged'],
    ['an export date that is not a number', JSON.stringify({ ...finished(), exportedAt: '1' }), 'damaged'],
    ['an export date out of range', JSON.stringify({ ...finished(), exportedAt: 1e20 }), 'damaged'],
    ['an export date before 1970', JSON.stringify({ ...finished(), exportedAt: -1 }), 'damaged'],
    ['an export date with a fraction', JSON.stringify({ ...finished(), exportedAt: 0.5 }), 'damaged'],
    ['no tables', JSON.stringify({ ...finished(), tables: undefined }), 'damaged'],
  ])('refuses %s with its kind', (_name, text, kind) => {
    expect(verdict(text)).toBe(kind)
  })

  it.each([0, 8.64e15])('reads a file exported at %d, a limit of the export date', (exportedAt) => {
    expect(parse({ ...finished(), exportedAt }).exportedAt).toBe(exportedAt)
  })

  it.each<Case>([
    // Tables and ids.
    ['a missing table', finished, (file) => delete file.tables.bodyMetrics],
    ['an unknown table', finished, (file) => (file.tables.syncState = [])],
    ['a table that is not a list', finished, (file) => (file.tables.sets = {} as Row[])],
    ['a row that is not an object', finished, (file) => file.tables.sets.push(null as never)],
    ['no settings row', finished, (file) => (file.tables.settings = [])],
    ['two settings rows', finished, (file) => addCopy(file, 'settings', 'settings', { id: 'other' })],
    ['a settings row with another id', finished, (file) => (file.tables.settings[0].id = 'other')],
    ['settings with this phone\'s revision', finished, (file) => (file.tables.settings[0].device = { generation: 'g', revision: 1 })],
    // Relationships.
    ['a day of no program', finished, (file) => addCopy(file, 'programDays', 'a', { id: 'x', programId: 'gone' })],
    ['a program exercise of no day', finished, (file) => addCopy(file, 'programExercises', 'p0', { id: 'x', programDayId: 'gone' })],
    ['a workout exercise of no workout', finished, (file) => addCopy(file, 'workoutExercises', 'e0', { id: 'x', workoutId: 'gone' })],
    ['a set of no exercise', finished, (file) => addCopy(file, 'sets', 's0', { id: 'x', workoutExerciseId: 'gone' })],
    // Rules across rows.
    [
      'two workouts in progress',
      paused,
      (file) => {
        addCopy(file, 'workouts', 'w3', { id: 'w4' })
        addCopy(file, 'workoutExercises', 'e3', { id: 'e4', workoutId: 'w4' })
      },
    ],
    [
      'two active programs',
      finished,
      (file) => {
        addCopy(file, 'programs', 'block', { id: 'second' })
        addCopy(file, 'programDays', 'a', { id: 'c', programId: 'second' })
      },
    ],
    ['a finished workout with no finish time', finished, (file) => delete rowOf(file, 'workouts', 'w0').finishedAt],
    [
      'a deleted finished workout with no finish time',
      finished,
      (file) => {
        const workout = rowOf(file, 'workouts', 'w0')
        delete workout.finishedAt
        workout.deletedAt = workout.updatedAt
      },
    ],
    ['a workout in progress with a finish time', paused, (file) => (rowOf(file, 'workouts', 'w3').finishedAt = 1_790_260_000_000)],
    ['a finished workout with a set that lost its check', finished, (file) => delete rowOf(file, 'sets', 's0').completedAt],
    [
      'a finished workout with a warm-up that lost its check',
      finished,
      (file) => {
        const set = rowOf(file, 'sets', 's0')
        delete set.completedAt
        set.type = 'warmup'
      },
    ],
    [
      'an unchecked set written just before the finish',
      finished,
      (file) => {
        const set = rowOf(file, 'sets', 's0')
        delete set.completedAt
        set.updatedAt = rowOf(file, 'workouts', 'w0').finishedAt - 1
      },
    ],
    [
      'a workout in progress that lost its exercises',
      paused,
      (file) => {
        removeRows(file, 'workoutExercises', 'e3')
        removeRows(file, 'sets', 's4', 's5')
      },
    ],
    ['a workout in progress with only a deleted exercise', paused, (file) => (rowOf(file, 'workoutExercises', 'e3').deletedAt = 1)],
    [
      'a finished workout that lost its exercises',
      finished,
      (file) => {
        removeRows(file, 'workoutExercises', 'e0')
        removeRows(file, 'sets', 's0')
      },
    ],
    [
      'a program that lost its days',
      finished,
      (file) => {
        removeRows(file, 'programDays', 'a', 'b')
        removeRows(file, 'programExercises', 'p0', 'p1')
      },
    ],
    [
      'a program with only deleted days',
      finished,
      (file) => {
        for (const id of ['a', 'b']) rowOf(file, 'programDays', id).deletedAt = 1
      },
    ],
    [
      'a rep range upside down',
      finished,
      (file) => Object.assign(rowOf(file, 'programExercises', 'p0'), { repMin: 9, repMax: 8 }),
    ],
    [
      'a rep range upside down in a workout\'s targets',
      finished,
      (file) => Object.assign(rowOf(file, 'workoutExercises', 'e0').targetsSnapshot, { repMin: 9, repMax: 8 }),
    ],
    // A decoded photo has no keys, so it could pass for an object whose fields are all optional.
    [
      'a photo in place of a workout\'s targets',
      finished,
      (file) => (rowOf(file, 'workoutExercises', 'e0').targetsSnapshot = rowOf(file, 'photos', 'front').blob),
    ],
    [
      'a photo in place of the backup dates',
      finished,
      (file) => (rowOf(file, 'settings', 'settings').backup = rowOf(file, 'photos', 'front').blob),
    ],
    // Program progress that the app never stores and could not recover from.
    ['a program with every day already done', finished, (file) => (rowOf(file, 'programs', 'block').completedDayIds = ['a', 'b'])],
    ['a workout on a day of another, deleted program', paused, (file) => (rowOf(file, 'workouts', 'w3').programId = 'winter')],
    [
      'a workout on a day of another program',
      paused,
      (file) => {
        rowOf(file, 'programs', 'winter').deletedAt = null
        rowOf(file, 'programDays', 'winter-day').deletedAt = null
        rowOf(file, 'workouts', 'w3').programId = 'winter'
      },
    ],
    ['a workout with a day but no program', paused, (file) => delete rowOf(file, 'workouts', 'w3').programId],
    ['a workout with a program but no day', paused, (file) => delete rowOf(file, 'workouts', 'w3').programDayId],
    ['a workout on a day that is there, of a program that is gone', paused, (file) => (rowOf(file, 'workouts', 'w3').programId = 'gone')],
    ['a workout from a cycle its program has not reached', paused, (file) => (rowOf(file, 'workouts', 'w3').cycleIndexAtTime = 2)],
    // Ids that the app cannot put in a link.
    ['a workout with an empty id', finished, (file) => renameWorkout(file, '')],
    ['a workout with a slash in its id', finished, (file) => renameWorkout(file, 'a/b')],
    ['an empty exercise id', finished, (file) => (rowOf(file, 'workoutExercises', 'e0').exerciseRef.exerciseId = '')],
  ])('refuses as damaged: %s', (_name, base, change) => {
    expect(verdictOf(changed(base, change))).toBe('damaged')
  })

  it('refuses a repeated id in any table', () => {
    const accepted = schema.tableNames.filter((table) => {
      const file = finished()
      file.tables[table].push(structuredClone(file.tables[table].at(-1)!))
      return verdictOf(file) !== 'damaged'
    })
    expect(accepted).toEqual([])
  })

  it.each<Case>([
    ['no active program', finished, (file) => (rowOf(file, 'programs', 'block').isActive = false)],
    ['a deleted program still marked active', finished, (file) => (rowOf(file, 'programs', 'winter').isActive = true)],
    ['a deleted program with no day', finished, (file) => removeRows(file, 'programDays', 'winter-day')],
    [
      'a program with one day done and a done day that is gone',
      finished,
      (file) => (rowOf(file, 'programs', 'block').completedDayIds = ['a', 'gone']),
    ],
    [
      'a deleted program with every day done',
      finished,
      (file) => {
        rowOf(file, 'programs', 'winter').completedDayIds = ['winter-day']
        rowOf(file, 'programDays', 'winter-day').deletedAt = null
      },
    ],
    ['a program made only of rest days', finished, (file) => removeRows(file, 'programExercises', 'p0', 'p1')],
    ['a discarded workout with a finish time', finished, (file) => (rowOf(file, 'workouts', 'w0').status = 'discarded')],
    [
      'a discarded workout with no finish time and an unchecked set',
      finished,
      (file) => {
        const workout = rowOf(file, 'workouts', 'w0')
        workout.status = 'discarded'
        delete workout.finishedAt
        delete rowOf(file, 'sets', 's0').completedAt
      },
    ],
    ...[0, 1].map((late): Case => [
      `an unchecked set written ${late} ms after the finish`,
      finished,
      (file) => {
        const set = rowOf(file, 'sets', 's0')
        delete set.completedAt
        set.updatedAt = rowOf(file, 'workouts', 'w0').finishedAt + late
      },
    ]),
    [
      'an unchecked set of a deleted exercise in a finished workout',
      finished,
      (file) => {
        addCopy(file, 'workoutExercises', 'e0', { id: 'x', deletedAt: 1 })
        addCopy(file, 'sets', 's0', { id: 'x', workoutExerciseId: 'x', completedAt: undefined })
      },
    ],
    ['a workout exercise with no sets', finished, (file) => removeRows(file, 'sets', 's0')],
    ['a checked set with zero reps', finished, (file) => (rowOf(file, 'sets', 's0').reps = 0)],
    [
      'a workout from a later cycle of a program that is gone',
      finished,
      (file) => Object.assign(rowOf(file, 'workouts', 'w0'), { programId: 'gone', programDayId: 'gone', cycleIndexAtTime: 5 }),
    ],
    [
      'a workout with no program and no day',
      paused,
      (file) => {
        delete rowOf(file, 'workouts', 'w3').programId
        delete rowOf(file, 'workouts', 'w3').programDayId
      },
    ],
    ['a workout with no cycle', paused, (file) => delete rowOf(file, 'workouts', 'w3').cycleIndexAtTime],
    ['a custom exercise that is gone', finished, (file) => (file.tables.customExercises = [])],
    ['a workout with a UUID', finished, (file) => renameWorkout(file, '3f2b8c1e-9d4a-4e6b-8a57-0c1d2e3f4a5b')],
    ['a photo with no type', finished, (file) => (rowOf(file, 'photos', 'front').blob.$blob.type = '')],
    ['a photo with no thumbnail', finished, (file) => delete rowOf(file, 'photos', 'front').thumbnailBlob],
  ])('accepts %s', (_name, base, change) => {
    const file = changed(base, change)
    const { photos: _parsedPhotos, ...tables } = parse(file).tables
    const { photos: _photos, ...expected } = file.tables
    expect(tables).toEqual(expected)
  })

  describe.each(['blob', 'thumbnailBlob'])('a photo\'s %s', (field) => {
    it.each<[string, (photo: Row) => void]>([
      ['a numeric base64', (photo) => (photo[field].$blob.base64 = 1234)],
      ['no base64', (photo) => delete photo[field].$blob.base64],
      ['base64 that cannot be decoded', (photo) => (photo[field].$blob.base64 = '*')],
      ['no type', (photo) => delete photo[field].$blob.type],
      ['a numeric type', (photo) => (photo[field].$blob.type = 5)],
      ['an extra key inside the wrapper', (photo) => (photo[field].$blob.size = 8)],
      ['an extra key beside the wrapper', (photo) => (photo[field].size = 8)],
      ['a plain string', (photo) => (photo[field] = '/9gA')],
    ])('is refused as damaged with %s', (_name, change) => {
      expect(verdictOf(changed(finished, (file) => change(rowOf(file, 'photos', 'front'))))).toBe('damaged')
    })
  })
})

/** A finished launch file in which one row of every table has every field its type allows. */
function complete(): BackupFile {
  const file = finished()
  const fill = (table: string, id: string, fields: Row) => Object.assign(rowOf(file, table, id), fields)
  const at = 1_790_000_000_000
  fill('customExercises', 'row', {
    secondaryMuscles: ['biceps'], equipmentTag: 'barbell', mechanic: 'compound', notes: 'Pause', unilateral: true,
  })
  fill('exerciseMeta', 'fav', { lastUsed: { weight: 50, reps: 8, unit: 'kg', at } })
  fill('programs', 'block', { notes: 'Block one' })
  fill('programDays', 'a', { isRestDay: false, notes: 'Heavy' })
  fill('programExercises', 'p0', { warmupSetCount: 2 })
  fill('workouts', 'w0', { notes: 'Good', pausedAt: at })
  fill('workoutExercises', 'e1', {})
  rowOf(file, 'workoutExercises', 'e1').targetsSnapshot.warmupSetCount = 2
  fill('sets', 's1', { partialReps: 1 })
  rowOf(file, 'sets', 's1').unilateral.rightPartialReps = 2
  fill('bodyMetrics', 'mass', { type: 'custom', customName: 'Waist' })
  fill('settings', 'settings', {
    dashboardWidgets: [{ type: 'exercise', exerciseRef: { source: 'db', exerciseId: 'barbell-bench-press' } }],
    backup: { lastExportAt: at, reminderSnoozedUntil: at + DAY },
    sync: { autoSyncEnabled: false, lastSyncedAt: at, lastPulledAt: { workouts: at } },
  })
  return file
}

const BASE = ['id', 'createdAt', 'updatedAt', 'deletedAt']
/** The complete row of each table, and the paths a file cannot leave out. */
const ROWS: { table: string; id: string; required: string[] }[] = [
  { table: 'customExercises', id: 'row', required: ['name', 'primaryMuscles', 'secondaryMuscles'] },
  {
    table: 'exerciseMeta',
    id: 'fav',
    required: ['source', 'exerciseId', 'isFavorite', 'lastUsed.weight', 'lastUsed.reps', 'lastUsed.unit', 'lastUsed.at'],
  },
  { table: 'programs', id: 'block', required: ['name', 'isActive', 'isArchived', 'currentDayIndex', 'currentCycleIndex'] },
  { table: 'programDays', id: 'a', required: ['programId', 'orderIndex', 'name'] },
  {
    table: 'programExercises',
    id: 'p0',
    required: ['programDayId', 'orderIndex', 'exerciseRef', 'exerciseRef.source', 'exerciseRef.exerciseId'],
  },
  { table: 'workouts', id: 'w0', required: ['name', 'startedAt', 'finishedAt', 'status'] },
  {
    table: 'workoutExercises',
    id: 'e1',
    required: [
      'workoutId', 'orderIndex', 'exerciseRef', 'exerciseRef.source', 'exerciseRef.exerciseId',
      'swappedFrom.source', 'swappedFrom.exerciseId',
    ],
  },
  {
    table: 'sets',
    id: 's1',
    required: [
      'workoutExerciseId', 'orderIndex', 'type', 'weight', 'reps', 'rir', 'rirIsPlus', 'completedAt',
      'unilateral.leftWeight', 'unilateral.leftReps', 'unilateral.rightWeight', 'unilateral.rightReps',
    ],
  },
  { table: 'bodyMetrics', id: 'mass', required: ['type', 'value', 'measuredAt'] },
  { table: 'photos', id: 'front', required: ['pose', 'takenAt', 'blob'] },
  {
    table: 'settings',
    id: 'settings',
    required: [
      'defaultRir', 'defaultRestSeconds', 'defaultWarmupSetCount', 'unit', 'theme', 'weekStartsOn', 'dashboardWidgets',
      'dashboardWidgets.0.type', 'dashboardWidgets.0.exerciseRef', 'dashboardWidgets.0.exerciseRef.source',
      'dashboardWidgets.0.exerciseRef.exerciseId', 'backup', 'sync', 'sync.autoSyncEnabled', 'sync.lastPulledAt',
    ],
  },
]

/** Every field of a row, inside objects and lists too. Photo wrappers have their own cases. */
function pathsOf(value: Row, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix + key
    const nested = typeof child === 'object' && child !== null && !('$blob' in child)
    return nested ? [path, ...pathsOf(child, `${path}.`)] : [path]
  })
}

function parentOf(row: Row, path: string): [Row, string] {
  const keys = path.split('.')
  const last = keys.pop()!
  return [keys.reduce((value, key) => value[key], row), last]
}

describe('parseBackup, field by field', () => {
  it('accepts a file with every optional field', () => {
    expect(verdictOf(complete())).toBe('accepted')
  })

  /** The paths whose change still leaves an accepted file. */
  function stillAccepted(table: string, id: string, paths: string[], change: (parent: Row, key: string) => void) {
    return paths.filter((path) => {
      const file = complete()
      change(...parentOf(rowOf(file, table, id), path))
      return verdictOf(file) !== 'damaged'
    })
  }

  describe.each(ROWS)('$table', ({ table, id, required }) => {
    const paths = pathsOf(rowOf(complete(), table, id))

    it('refuses a row without a required field', () => {
      expect(stillAccepted(table, id, [...BASE, ...required], (parent, key) => delete parent[key])).toEqual([])
    })

    it('refuses a value of the wrong type', () => {
      const wrongType = (parent: Row, key: string) => {
        parent[key] = typeof parent[key] === 'string' ? 7 : 'wrong'
      }
      expect(stillAccepted(table, id, paths, wrongType)).toEqual([])
      const nullable = ['deletedAt', 'pausedAt']
      const others = paths.filter((path) => !nullable.includes(path))
      expect(stillAccepted(table, id, others, (parent, key) => (parent[key] = null))).toEqual([])
    })

    it('refuses an unknown field, inside its objects too', () => {
      const row = rowOf(complete(), table, id)
      const objects = paths.filter((path) => {
        const [parent, key] = parentOf(row, path)
        const value = parent[key]
        // `lastPulledAt` is keyed by table name, so it has no unknown fields.
        return typeof value === 'object' && value !== null && !Array.isArray(value) && !('$blob' in value) && key !== 'lastPulledAt'
      })
      const accepted = stillAccepted(table, id, objects, (parent, key) => (parent[key].extra = 1))
      const file = complete()
      rowOf(file, table, id).extra = 1
      if (verdictOf(file) !== 'damaged') accepted.push('the row')
      expect(accepted).toEqual([])
    })
  })

  it('refuses a value outside its list of choices', () => {
    const choices: [string, string, string][] = [
      ['customExercises', 'row', 'primaryMuscles.0'],
      ['customExercises', 'row', 'secondaryMuscles.0'],
      ['customExercises', 'row', 'equipmentTag'],
      ['customExercises', 'row', 'mechanic'],
      ['exerciseMeta', 'fav', 'source'],
      ['exerciseMeta', 'fav', 'lastUsed.unit'],
      ['programExercises', 'p0', 'exerciseRef.source'],
      ['workouts', 'w0', 'status'],
      ['sets', 's1', 'type'],
      ['bodyMetrics', 'mass', 'type'],
      ['photos', 'front', 'pose'],
      ['settings', 'settings', 'unit'],
      ['settings', 'settings', 'theme'],
      ['settings', 'settings', 'weekStartsOn'],
      ['settings', 'settings', 'dashboardWidgets.0.type'],
    ]
    const accepted = choices.filter(
      ([table, id, path]) => stillAccepted(table, id, [path], (parent, key) => (parent[key] = 'unlisted')).length > 0,
    )
    expect(accepted).toEqual([])
  })

  const INDEX = [0, Number.MAX_SAFE_INTEGER] as const
  const TIME = [0, 8.64e15] as const
  const TARGETS: [string, readonly [number, number]][] = [
    ['workingSets', [1, 20]],
    ['repMin', [1, 100]],
    ['repMax', [1, 100]],
    ['rirTarget', [0, 5]],
    ['restSeconds', [15, 600]],
    ['warmupSetCount', [0, 5]],
  ]

  type Limited = [table: string, id: string, path: string, limits: readonly [number, number]]
  it.each<Limited>([
    ...TARGETS.map(([path, limits]): Limited => ['programExercises', 'p0', path, limits]),
    ...TARGETS.map(([path, limits]): Limited => ['workoutExercises', 'e1', `targetsSnapshot.${path}`, limits]),
    ['settings', 'settings', 'defaultRir', [0, 5]],
    ['settings', 'settings', 'defaultRestSeconds', [15, 600]],
    ['settings', 'settings', 'defaultWarmupSetCount', [0, 5]],
    ['programs', 'block', 'targetCycleCount', [1, 52]],
    ['sets', 's1', 'reps', [0, 999]],
    ['sets', 's1', 'partialReps', [0, 999]],
    ['sets', 's1', 'unilateral.leftReps', [0, 999]],
    ['sets', 's1', 'unilateral.rightReps', [0, 999]],
    ['sets', 's1', 'unilateral.leftPartialReps', [0, 999]],
    ['sets', 's1', 'unilateral.rightPartialReps', [0, 999]],
    ['exerciseMeta', 'fav', 'lastUsed.reps', [0, 999]],
    ['sets', 's1', 'rir', [0, 6]],
    ['sets', 's1', 'orderIndex', INDEX],
    ['programs', 'block', 'currentDayIndex', INDEX],
    ['programs', 'block', 'currentCycleIndex', INDEX],
    ['workouts', 'w0', 'cycleIndexAtTime', INDEX],
    ['workouts', 'w0', 'pausedMs', INDEX],
    ...['createdAt', 'updatedAt', 'deletedAt'].map((path): Limited => ['bodyMetrics', 'mass', path, TIME]),
    ...['startedAt', 'finishedAt', 'pausedAt'].map((path): Limited => ['workouts', 'w0', path, TIME]),
    ['sets', 's1', 'completedAt', TIME],
    ['bodyMetrics', 'mass', 'measuredAt', TIME],
    ['photos', 'front', 'takenAt', TIME],
    ['exerciseMeta', 'fav', 'lastUsed.at', TIME],
    ...[
      'dashboardCustomizedAt', 'backup.lastExportAt', 'backup.reminderSnoozedUntil', 'sync.lastSyncedAt',
      'sync.lastPulledAt.workouts',
    ].map((path): Limited => ['settings', 'settings', path, TIME]),
  ])('keeps %s %s %s to whole numbers within its limits', (table, id, path, [low, high]) => {
    const withValue = (value: number) => {
      const file = complete()
      const [parent, key] = parentOf(rowOf(file, table, id), path)
      parent[key] = value
      // The other end of the rep range would refuse the limit itself.
      if (key === 'repMin') delete parent.repMax
      if (key === 'repMax') delete parent.repMin
      // So would a workout's cycle next to its program's: leave only the one under test.
      if (key === 'currentCycleIndex') for (const workout of file.tables.workouts) delete workout.cycleIndexAtTime
      if (key === 'cycleIndexAtTime') {
        delete parent.programId
        delete parent.programDayId
      }
      return verdictOf(file)
    }
    expect([low, high].map(withValue)).toEqual(['accepted', 'accepted'])
    expect([low - 1, high + 1, low + 0.5].map(withValue)).toEqual(['damaged', 'damaged', 'damaged'])
  })

  it.each([
    ['sets', 's1', 'weight'],
    ['sets', 's1', 'unilateral.leftWeight'],
    ['sets', 's1', 'unilateral.rightWeight'],
    ['exerciseMeta', 'fav', 'lastUsed.weight'],
    ['bodyMetrics', 'mass', 'value'],
  ])('takes any %s %s %s from zero up, fractions included', (table, id, path) => {
    const withValue = (value: number) => {
      const file = complete()
      const [parent, key] = parentOf(rowOf(file, table, id), path)
      parent[key] = value
      return verdictOf(file)
    }
    expect([0, 61.23496995, -0.5].map(withValue)).toEqual(['accepted', 'accepted', 'damaged'])
  })
})
