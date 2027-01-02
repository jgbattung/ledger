import { expect, type Browser, type Page } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { STORAGE_KEYS } from '../../src/lib/storageKeys.ts';
import { openDatabase } from './database.ts';
import { closeSession, openSession } from './session.ts';
import { loadTarget } from './stack.ts';

/**
 * Two phones on one account: each device is its own browser context, so its own
 * database. The app pages only host the modules, which are imported from the dev
 * server: no screen starts a sync.
 */

async function query(sql: string) {
  const database = openDatabase();
  try {
    return await database.run(sql);
  } finally {
    await database.close();
  }
}

export const emptyAccount = () => query('delete from public.sync_records;');

export type AccountRow = { table: string; data: Record<string, unknown> };

export async function accountRows(): Promise<AccountRow[]> {
  const output = await query(
    `select coalesce(json_agg(json_build_object('table', table_name, 'data', data)), '[]')
     from public.sync_records;`,
  );
  return JSON.parse(output);
}

/** One session, shared by every device of a file: sign-ins are rate limited. */
export function sharedSession() {
  let client: SupabaseClient;
  let stored: string;
  return {
    async open() {
      client = await openSession(loadTarget(), 'owner');
      stored = JSON.stringify((await client.auth.getSession()).data.session);
    },
    close: () => closeSession(client),
    async openDevice(browser: Browser): Promise<Page> {
      const context = await browser.newContext();
      await context.addInitScript(
        ([sessionKey, connectedKey, session]) => {
          if (localStorage.getItem(sessionKey) !== null) return;
          localStorage.setItem(connectedKey, 'true');
          localStorage.setItem(sessionKey, session);
        },
        [STORAGE_KEYS.cloudSession, STORAGE_KEYS.cloudConnected, stored] as const,
      );
      const page = await context.newPage();
      await page.goto('/');
      await expect(page.getByRole('link', { name: 'More', exact: true })).toBeVisible();
      return page;
    },
  };
}

/**
 * `holdBefore` and `holdAfter` keep the first upload, before or after the server
 * stored it, until `releaseUpload`. `loseReply` rejects it after the server
 * stored it.
 */
export type Upload = 'holdBefore' | 'holdAfter' | 'loseReply';

type Held = Window & { cloudOpen?: boolean; uploadHeld?: boolean; releaseUpload?: () => void };

export function sync(page: Page, upload?: Upload): Promise<string> {
  return page.evaluate(async (upload) => {
    const paths = ['/src/cloud/client.ts', '/src/cloud/config.ts', '/src/cloud/sync.ts'];
    const [client, { cloudConfig }, { createSyncRemote, runSync }] = await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    );
    const tab = window as Held;
    if (!tab.cloudOpen) client.openCloud();
    tab.cloudOpen = true;
    const remote = createSyncRemote(await client.currentPeriod().getClient(), cloudConfig);
    if (!upload) return runSync(remote);

    const push = remote.push;
    let first = true;
    const hold = () =>
      new Promise<void>((resolve) => {
        tab.uploadHeld = true;
        tab.releaseUpload = resolve;
      });
    remote.push = async (records: unknown[]) => {
      if (!first) return push(records);
      first = false;
      if (upload === 'holdBefore') await hold();
      const reply = await push(records);
      if (upload === 'holdAfter') await hold();
      if (upload === 'loseReply') throw new Error('The reply was lost');
      return reply;
    };
    return runSync(remote);
  }, upload);
}

export const uploadHeld = (page: Page) =>
  expect.poll(() => page.evaluate(() => (window as Held).uploadHeld === true)).toBe(true);

export const releaseUpload = (page: Page) =>
  page.evaluate(() => {
    const tab = window as Held;
    tab.uploadHeld = false;
    tab.releaseUpload!();
  });

/** Each device syncs, then the first downloads what the second uploaded. */
export async function converge(...pages: Page[]) {
  for (const page of [...pages, ...pages]) expect(await sync(page)).toBe('done');
}

export type Tables = Record<string, Record<string, unknown>[]>;

/**
 * The synced tables as both devices should hold them, rows in id order. By
 * exclusion, not from the sync modules, so a table or a field that sync leaves
 * out shows as a difference.
 */
export function readTables(page: Page): Promise<Tables> {
  return page.evaluate(async () => {
    const path = '/src/db/ledger.ts';
    const { db } = await import(/* @vite-ignore */ path);
    const tables: Tables = {};
    for (const { name } of db.tables as { name: string }[]) {
      if (name === 'syncState' || name === 'photos') continue;
      const rows: Record<string, unknown>[] = await db.table(name).toArray();
      tables[name] = rows
        .map((row) => {
          if (name !== 'settings') return row;
          const { backup: _backup, sync: _sync, device: _device, ...shared } = row;
          return shared;
        })
        .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    }
    return tables;
  });
}

/** The records still to upload, as `table/id`. */
export function waiting(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const path = '/src/db/ledger.ts';
    const { db } = await import(/* @vite-ignore */ path);
    const marks: { table: string; recordId: string; state?: string }[] =
      await db.syncState.toArray();
    return marks.filter((m) => m.state !== 'sent').map((m) => `${m.table}/${m.recordId}`);
  });
}

/** Whether a backup made on the device now would restore. */
export function backupRestores(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const paths = ['/src/db/repos/index.ts', '/src/db/backup/backupFile.ts'];
    const [{ dataTransfer }, { serializeBackup, parseBackup }] = await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    );
    const file = await serializeBackup(await dataTransfer.exportSnapshot());
    parseBackup(await file.text(), dataTransfer.schema());
    return true;
  });
}

// App edits, through the repos.

export type Ids = {
  custom: string;
  meta: string;
  metric: string;
  program: string;
  days: string[];
  workout: string;
};

/** At least one record in every synced table. */
export function addEverything(page: Page, name: string): Promise<Ids> {
  return page.evaluate(async (name) => {
    const paths = ['/src/db/repos/index.ts', '/src/programs/model.ts'];
    const [repos, { emptyDraft }] = await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    );
    const custom = await repos.customExercises.create({
      name,
      primaryMuscles: ['chest'],
      secondaryMuscles: [],
    });
    const meta = await repos.exerciseMeta.upsertByRef(
      { source: 'custom', exerciseId: custom.id },
      { isFavorite: true },
    );
    await repos.settings.update({ defaultRestSeconds: 120 });
    const metric = await repos.bodyMetrics.create({
      type: 'bodyweight',
      value: 80,
      measuredAt: Date.now(),
    });

    const draft = emptyDraft();
    draft.name = name;
    draft.days = [1, 2].map((n) => ({
      id: crypto.randomUUID(),
      name: `Day ${n}`,
      exercises: [1, 2].map(() => ({
        id: crypto.randomUUID(),
        exerciseRef: { source: 'custom', exerciseId: custom.id },
        workingSets: 2,
        repMin: 5,
        repMax: 8,
      })),
    }));
    const program = await repos.programs.saveTree(draft, { activate: true });
    const days: string[] = draft.days.map((day: { id: string }) => day.id);

    const workout = await repos.workouts.startFromProgramDay(program, days[0]);
    const session = await repos.workouts.loadSession(workout);
    for (const { sets } of session.exercises) {
      for (const set of sets) await repos.sets.patch(set.id, { reps: 5, completedAt: Date.now() });
    }
    await repos.workouts.finish(workout);
    return { custom: custom.id, meta: meta.id, metric: metric.id, program, days, workout };
  }, name);
}

/** One edit in every synced table. */
export function editEverything(page: Page, ids: Ids) {
  return page.evaluate(async (ids) => {
    const paths = ['/src/db/repos/index.ts', '/src/programs/model.ts'];
    const [repos, { programTreeToDraft }] = await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    );
    await repos.customExercises.update(ids.custom, { name: 'Edited exercise' });
    await repos.exerciseMeta.update(ids.meta, { isFavorite: false });
    await repos.settings.update({ unit: 'lb' });
    await repos.bodyMetrics.update(ids.metric, { value: 81 });

    const draft = programTreeToDraft(await repos.programs.loadTree(ids.program));
    draft.name = 'Edited program';
    draft.days[0].name = 'Edited day';
    draft.days[0].exercises[0].repMax = 10;
    await repos.programs.saveTree(draft);

    const session = await repos.workouts.loadSession(ids.workout);
    await repos.workouts.setNotes(ids.workout, 'Edited notes');
    const exercises = session.exercises.map(
      (e: { exercise: object; sets: object[] }, i: number) => ({
        exercise: i === 0 ? { ...e.exercise, notes: 'Edited notes' } : e.exercise,
        sets: e.sets.map((set, j) => (i === 0 && j === 0 ? { ...set, weight: 62.5 } : set)),
      }),
    );
    await repos.workouts.saveEdit(ids.workout, { notes: 'Edited notes', exercises });
  }, ids);
}

/** Deletes what `addEverything` added. Settings are never deleted. */
export function deleteEverything(page: Page, ids: Ids) {
  return page.evaluate(async (ids) => {
    const paths = ['/src/db/repos/index.ts', '/src/db/ledger.ts'];
    const [repos, { db }] = await Promise.all(
      paths.map((path) => import(/* @vite-ignore */ path)),
    );
    await repos.customExercises.softDelete(ids.custom);
    await repos.exerciseMeta.softDelete(ids.meta);
    await repos.bodyMetrics.softDelete(ids.metric);
    await repos.programs.softDeleteCascade(ids.program);

    // No screen deletes a finished workout yet, so its rows are deleted here.
    const session = await repos.workouts.loadSession(ids.workout);
    const remove = async (table: string, id: string) => {
      const at = Date.now();
      await db.table(table).update(id, { deletedAt: at, updatedAt: at });
      await repos.markDirty(table, id);
    };
    for (const { exercise, sets } of session.exercises) {
      for (const set of sets) await remove('sets', set.id);
      await remove('workoutExercises', exercise.id);
    }
    await remove('workouts', ids.workout);
  }, ids);
}
