import { expect, test, type Page } from '@playwright/test';
import {
  accountRows,
  addEverything,
  backupRestores,
  converge,
  deleteEverything,
  editEverything,
  emptyAccount,
  readTables,
  releaseUpload,
  sharedSession,
  sync,
  uploadHeld,
  waiting,
} from './devices.ts';

/**
 * Sync between two devices on the local stack. Exact-millisecond cases are unit
 * tests, where the clock can be fixed.
 */

test.setTimeout(120_000);

const session = sharedSession();
test.beforeAll(() => session.open());
test.afterAll(() => session.close());

let a: Page;
let b: Page;
test.beforeEach(async ({ browser }) => {
  await emptyAccount();
  a = await session.openDevice(browser);
  b = await session.openDevice(browser);
});
test.afterEach(async () => {
  await a.context().close();
  await b.context().close();
});

async function expectSame() {
  const tables = await readTables(a);
  expect(await readTables(b)).toEqual(tables);
  return tables;
}

const addMetric = (page: Page, value: number) =>
  page.evaluate(async (value) => {
    const path = '/src/db/repos/index.ts';
    const { bodyMetrics } = await import(/* @vite-ignore */ path);
    return (await bodyMetrics.create({ type: 'bodyweight', value, measuredAt: Date.now() }))
      .id as string;
  }, value);

const setMetric = (page: Page, id: string, value: number) =>
  page.evaluate(
    async ([id, value]) => {
      const path = '/src/db/repos/index.ts';
      const { bodyMetrics } = await import(/* @vite-ignore */ path);
      await bodyMetrics.update(id, { value });
    },
    [id, value] as const,
  );

const metric = async (page: Page, id: string) =>
  (await readTables(page)).bodyMetrics.find((row) => row.id === id);

const metricValue = async (page: Page, id: string) => (await metric(page, id))?.value;

const editedAt = async (page: Page, id: string) => Number((await metric(page, id))?.updatedAt);

test('every synced table: creates, edits and deletes reach the other device', async () => {
  const ids = await addEverything(a, 'From A');
  expect(await sync(a)).toBe('done');
  expect(await sync(b)).toBe('done');
  const created = await expectSame();
  for (const rows of Object.values(created)) expect(rows.length).toBeGreaterThan(0);

  await editEverything(a, ids);
  expect(await sync(a)).toBe('done');
  expect(await sync(b)).toBe('done');
  const edited = await expectSame();
  expect(edited.settings[0].unit).toBe('lb');
  expect(edited.bodyMetrics[0].value).toBe(81);
  for (const [table, rows] of Object.entries(edited)) {
    expect(rows, table).not.toEqual(created[table]);
  }

  await deleteEverything(a, ids);
  expect(await sync(a)).toBe('done');
  expect(await sync(b)).toBe('done');
  const deleted = await expectSame();
  for (const [table, rows] of Object.entries(deleted)) {
    if (table !== 'settings') expect(rows.filter((r) => r.deletedAt == null), table).toEqual([]);
  }
});

test('nothing is lost by a failed upload, a lost reply or a restart', async () => {
  expect(await sync(a)).toBe('done');
  const id = await addMetric(a, 80);

  await a.route('**/rest/v1/rpc/push_records', (route) => route.abort(), { times: 1 });
  await expect(sync(a)).rejects.toThrow('The sync upload failed');
  expect(await waiting(a)).toEqual([`bodyMetrics/${id}`]);

  await a.reload();
  await expect(sync(a, 'loseReply')).rejects.toThrow('The reply was lost');
  expect(await waiting(a)).toEqual([`bodyMetrics/${id}`]);

  await a.reload();
  expect(await sync(a)).toBe('done');
  expect(await waiting(a)).toEqual([]);
  expect((await accountRows()).filter((row) => row.data.id === id)).toHaveLength(1);
});

for (const order of ['earlier edit first', 'later edit first'] as const) {
  test(`the later edit is on both devices: ${order}`, async () => {
    const id = await addMetric(a, 80);
    await converge(a, b);

    await setMetric(a, id, 81);
    const earlier = await editedAt(a, id);
    await expect.poll(() => b.evaluate(() => Date.now())).toBeGreaterThan(earlier);
    await setMetric(b, id, 82);
    expect(await editedAt(b, id)).toBeGreaterThan(earlier);

    await (order === 'earlier edit first' ? converge(a, b) : converge(b, a));
    expect(await metricValue(a, id)).toBe(82);
    await expectSame();
  });
}

test('an edit made while its older version uploads is uploaded too', async () => {
  expect(await sync(a)).toBe('done');
  const id = await addMetric(a, 80);

  const run = sync(a, 'holdAfter');
  await uploadHeld(a);
  await setMetric(a, id, 81);
  await releaseUpload(a);
  expect(await run).toBe('done');

  expect(await sync(b)).toBe('done');
  expect(await metricValue(b, id)).toBe(81);
  await expectSame();
});

test('a first sync joins the data of both devices', async () => {
  const fromA = await addEverything(a, 'From A');
  // As data logged before the app recorded what is waiting.
  await a.evaluate(async () => {
    const path = '/src/db/ledger.ts';
    const { db } = await import(/* @vite-ignore */ path);
    await db.syncState.clear();
  });
  const fromB = await addEverything(b, 'From B');
  await converge(a, b);

  const tables = await expectSame();
  for (const id of [fromA.workout, fromB.workout]) {
    expect(tables.workouts.find((row) => row.id === id)?.deletedAt).toBeNull();
  }
  for (const id of [fromA.program, fromB.program]) {
    expect(tables.programs.find((row) => row.id === id)?.deletedAt).toBeNull();
  }
  expect(tables.customExercises).toHaveLength(2);
  expect(tables.bodyMetrics).toHaveLength(2);
  expect(tables.programs.filter((row) => row.isActive)).toHaveLength(1);
  expect(await backupRestores(a)).toBe(true);
});

test('the same backup restored on two devices appears once', async () => {
  await addEverything(a, 'Backed up');
  const file = await a.evaluate(async () => {
    const paths = ['/src/db/repos/index.ts', '/src/db/backup/backupFile.ts'];
    const [{ dataTransfer }, { serializeBackup }] = await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    );
    return (await serializeBackup(await dataTransfer.exportSnapshot())).text();
  });
  for (const page of [a, b]) {
    await page.evaluate(async (file) => {
      const paths = ['/src/db/repos/index.ts', '/src/db/backup/backupFile.ts'];
      const [{ dataTransfer }, { parseBackup }] = await Promise.all(
        paths.map((path) => import(/* @vite-ignore */ path)),
      );
      const { state } = await dataTransfer.inspectDestination();
      await dataTransfer.restoreSnapshot(parseBackup(file, dataTransfer.schema()), state);
    }, file);
  }
  const restored = await readTables(a);
  await converge(a, b);

  const tables = await expectSame();
  for (const [table, rows] of Object.entries(tables)) {
    expect(rows.length, table).toBe(restored[table].length);
  }
});

/** A few random app edits. The same seed gives the same choices. */
const edit = (page: Page, seed: number) =>
  page.evaluate(async (seed) => {
    const paths = ['/src/db/repos/index.ts', '/src/programs/model.ts'];
    const [repos, { programTreeToDraft }] = await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    );
    let state = seed;
    const random = (count: number) => {
      state = (state * 48271) % 2147483647;
      return state % count;
    };
    const pick = <T>(list: T[]) => list[random(list.length)];

    for (let i = 0; i < 4; i++) {
      const tree = pick<any>(await repos.programs.listTrees());
      const session = pick<any>(await repos.workouts.finishedSessions());
      const choice = random(7);
      if (choice === 0 && tree) await repos.programs.setActive(tree.program.id);
      else if (choice === 1 && tree) {
        await repos.programs.completeDay(tree.program.id, pick<any>(tree.days).day.id);
      } else if (choice === 2 && tree && tree.days.length > 1) {
        const draft = programTreeToDraft(tree);
        draft.days.splice(random(draft.days.length), 1);
        draft.name = `Renamed ${seed}.${i}`;
        await repos.programs.saveTree(draft);
      } else if (choice === 3 && tree) await repos.programs.softDeleteCascade(tree.program.id);
      else if (choice === 4 && session) {
        const exercises = session.exercises.slice(0, Math.max(1, session.exercises.length - 1));
        await repos.workouts.saveEdit(session.workout.id, { notes: `${seed}.${i}`, exercises });
      } else if (choice === 5) await repos.settings.update({ unit: pick(['kg', 'lb']) });
      else await repos.bodyMetrics.create({ type: 'bodyweight', value: 80, measuredAt: 1 });
    }
  }, seed);

for (const seed of [3, 11]) {
  test(`random edits on two devices end equal and valid, seed ${seed}`, async () => {
    await addEverything(a, 'First');
    await addEverything(a, 'Second');
    await converge(a, b);

    for (let round = 0; round < 3; round++) {
      await edit(a, seed + round * 100);
      await edit(b, seed + round * 100 + 50);
      expect(await sync(round % 2 ? a : b), `seed ${seed}`).toBe('done');
    }
    await converge(a, b);
    await converge(a, b);

    expect(await readTables(b), `seed ${seed}`).toEqual(await readTables(a));
    expect(await backupRestores(a), `seed ${seed}`).toBe(true);
  });
}

const startWorkout = (page: Page) =>
  page.evaluate(async () => {
    const path = '/src/db/repos/index.ts';
    const { programs, workouts } = await import(/* @vite-ignore */ path);
    const [tree] = await programs.listTrees();
    return (await workouts.startFromProgramDay(tree.program.id, tree.days[0].day.id)) as string;
  });

const end = (page: Page, how: 'finish' | 'discard', id: string) =>
  page.evaluate(
    async ([how, id]) => {
      const path = '/src/db/repos/index.ts';
      const { workouts, sets } = await import(/* @vite-ignore */ path);
      if (how === 'finish') {
        const session = await workouts.loadSession(id);
        for (const row of session.exercises.flatMap((e: any) => e.sets)) {
          await sets.patch(row.id, { reps: 5, completedAt: Date.now() });
        }
      }
      await workouts[how](id);
    },
    [how, id] as const,
  );

/** The workout's own row, its exercises and their sets. */
async function workoutRows(page: Page, id: string) {
  const tables = await readTables(page);
  const exercises = tables.workoutExercises.filter((row) => row.workoutId === id);
  const ids = new Set(exercises.map((row) => row.id));
  return [
    ...tables.workouts.filter((row) => row.id === id),
    ...exercises,
    ...tables.sets.filter((row) => ids.has(row.workoutExerciseId)),
  ];
}

for (const how of ['finish', 'discard'] as const) {
  test(`an open workout stays on the device and uploads after ${how}`, async () => {
    await addEverything(a, 'Program');
    expect(await sync(a)).toBe('done');
    const id = await startWorkout(a);
    const open = await workoutRows(a, id);

    expect(await sync(a)).toBe('workout-open');
    expect(await workoutRows(a, id)).toEqual(open);
    const ids = new Set(open.map((row) => row.id));
    expect((await accountRows()).filter((row) => ids.has(row.data.id))).toEqual([]);

    await end(a, how, id);
    expect(await sync(a)).toBe('done');
    const uploaded = (await accountRows()).map((row) => row.data.id);
    for (const row of await workoutRows(a, id)) expect(uploaded).toContain(row.id);
    expect(open.length).toBeGreaterThan(2);
  });
}

test('a workout opened during a run stops it from storing', async () => {
  await addEverything(a, 'Program');
  await converge(a, b);
  await addMetric(a, 80);
  const theirs = await addMetric(b, 90);
  expect(await sync(b)).toBe('done');

  const run = sync(a, 'holdBefore');
  await uploadHeld(a);
  await addMetric(b, 91);
  expect(await sync(b)).toBe('done');
  const id = await startWorkout(a);
  const before = await readTables(a);
  await releaseUpload(a);

  expect(await run).toBe('workout-open');
  expect(await readTables(a)).toEqual(before);
  expect(before.bodyMetrics.map((row) => row.id)).toContain(theirs);
  expect((await accountRows()).map((row) => row.data.id)).not.toContain(id);
});

test('text the server refuses uploads cleaned, and both devices hold the same', async () => {
  const id = await a.evaluate(async () => {
    const path = '/src/db/repos/index.ts';
    const { customExercises } = await import(/* @vite-ignore */ path);
    return (
      await customExercises.create({
        name: 'Press\u0000 \ud83d',
        primaryMuscles: [],
        secondaryMuscles: [],
      })
    ).id as string;
  });
  expect(await sync(a)).toBe('done');
  expect(await sync(b)).toBe('done');

  const tables = await expectSame();
  expect(tables.customExercises.find((row) => row.id === id)?.name).toBe('Press \uFFFD');
});
