import { expect, test } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { openDatabase } from './database.ts';
import { highestSeq } from './records.ts';
import { closeSession, openSession } from './session.ts';
import { loadTarget, type Target } from './stack.ts';

/**
 * How synced records are stored and downloaded. Local stack only: nothing can
 * remove a synced record, so each test uses new IDs and leaves its records.
 */

type Upload = { table_name: string; schema_version: number; data: { id: string } & Record<string, unknown> };
type Stored = { table_name: string; record_id: string; updated_at: number; schema_version: number; data: object; seq: number };

let target: Target;
let owner: SupabaseClient;
/** The last position before the test, as a device that is up to date holds it. */
let cursor: number;

test.beforeAll(() => {
  target = loadTarget();
});

test.beforeEach(async () => {
  owner = await openSession(target, 'owner');
  cursor = await highestSeq(owner);
});

test.afterEach(async () => {
  await closeSession(owner);
});

const program = (updatedAt: number, id: string = randomUUID(), name = 'Synthetic'): Upload => ({
  table_name: 'programs',
  schema_version: 1,
  data: { id, name, updatedAt, deletedAt: null },
});

const workout = (status: string, deletedAt: number | null = null): Upload => ({
  table_name: 'workouts',
  schema_version: 1,
  data: { id: randomUUID(), status, updatedAt: 10, deletedAt },
});

/** The stored form of an upload, as the reply and a download give it. */
const storedAs = ({ table_name, schema_version, data }: Upload, seq: unknown) => ({
  table_name,
  record_id: data.id,
  updated_at: data.updatedAt,
  schema_version,
  data,
  seq,
});

const push = (caller: SupabaseClient, records: Upload[]) => caller.rpc('push_records', { records });

/** Uploads records that must all be stored. */
async function store(...records: Upload[]) {
  const { data, error } = await push(owner, records);
  expect(error).toBeNull();
  expect(data).toEqual([]);
}

/** Everything after a position, page by page, as a device downloads it. */
async function download(after: number) {
  const records: Stored[] = [];
  for (;;) {
    const { data, error } = await owner
      .from('sync_records')
      .select('table_name, record_id, updated_at, schema_version, data, seq')
      .gt('seq', records.at(-1)?.seq ?? after)
      .order('seq')
      .limit(1000);
    expect(error).toBeNull();
    if (data!.length === 0) return records;
    records.push(...data!);
  }
}

/** SQL that makes the rest of an open transaction run as the signed-in owner. */
const asOwner = () => `
  select set_config('request.jwt.claims', '${JSON.stringify({ sub: target.ownerId, role: 'authenticated' })}', true) \\g /dev/null
  set local role authenticated;`;

const pushSql = (records: Upload[]) => `select public.push_records('${JSON.stringify(records)}');`;

for (const { name, open } of [
  {
    name: 'a signed-out caller',
    open: async () =>
      createClient(target.url, target.publishableKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      }),
  },
  { name: 'another account', open: () => openSession(target, 'other') },
]) {
  test(`${name} reads and stores no synced record`, async () => {
    const existing = program(10);
    await store(existing);
    const fresh = program(10);
    const caller = await open();
    try {
      const { data: session } = await caller.auth.getSession();
      const callerId = session.session?.user.id ?? target.ownerId;

      // A refusal or an empty answer, but never the owner's rows.
      expect((await caller.from('sync_records').select()).data ?? []).toEqual([]);
      const upload = await push(caller, [program(20, existing.data.id, 'Changed'), fresh]);
      expect(upload.error?.code).toBe('42501');
      const insert = await caller
        .from('sync_records')
        .insert({ ...storedAs(fresh, undefined), owner_id: callerId });
      expect(insert.error?.code).toBe('42501');
    } finally {
      await closeSession(caller);
    }

    expect(await download(cursor)).toEqual([storedAs(existing, expect.any(Number))]);
    // Past the access rules, so that a row under any owner would show.
    const database = openDatabase();
    try {
      expect(
        await database.run(
          `select count(*) from public.sync_records where record_id = '${fresh.data.id}';`,
        ),
      ).toBe('0');
    } finally {
      await database.close();
    }
  });
}

test('without a configured owner the former owner reads nothing and cannot upload', async () => {
  const record = program(10);
  await store(record);
  const count = `select count(*) from public.sync_records where record_id = '${record.data.id}';`;
  const database = openDatabase();
  try {
    // Never committed, so no other session sees the project without its owner.
    await database.run(`begin; ${asOwner()}`);
    expect(await database.run(count)).toBe('1');

    await database.run(`reset role; delete from private.backup_owner; ${asOwner()}`);

    expect(await database.run(count)).toBe('0');
    expect(
      await database.run(`\\set ON_ERROR_STOP 0\n${pushSql([program(10)])}\n\\echo :SQLSTATE`),
    ).toBe('42501');
  } finally {
    await database.close();
  }
});

test('no API role can do more to the table than read it as a signed-in user', async () => {
  const database = openDatabase();
  try {
    expect(await database.run("select to_regclass('public.sync_records');")).toBe('sync_records');
    // Asked of the database: a missing grant and a missing policy look alike in the API.
    const granted = await database.run(`
      select role, privilege
      from unnest(array['anon', 'authenticated', 'service_role']) as role,
        unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as privilege
      where has_table_privilege(role, 'public.sync_records', privilege);`);
    expect(granted).toBe('authenticated|SELECT');
  } finally {
    await database.close();
  }
});

test('a later version replaces the stored one and is downloaded again', async () => {
  const first = program(10);
  await store(first);
  const [before] = await download(cursor);
  expect(before).toEqual(storedAs(first, expect.any(Number)));

  const later = { ...program(11, first.data.id, 'Later'), schema_version: 2 };
  await store(later);

  const after = await download(before.seq);
  expect(after).toEqual([storedAs(later, expect.any(Number))]);
  // Replaced, not added next to the first one.
  expect(await download(cursor)).toEqual(after);
});

test('an older or equal upload changes nothing and is answered with the stored version', async () => {
  const [older, equal, identical, newer] = [program(10), program(10), program(10), program(10)];
  await store(older, equal, identical, newer);
  const before = await download(cursor);
  const kept = before.filter(({ record_id }) => record_id !== newer.data.id);
  expect(kept).toHaveLength(3);
  const replacement = program(11, newer.data.id, 'Later');
  const added = program(5);

  const { data, error } = await push(owner, [
    program(9, older.data.id, 'Older'),
    program(10, equal.data.id, 'Equal'),
    identical,
    replacement,
    added,
  ]);

  expect(error).toBeNull();
  expect((data as Stored[]).toSorted((a, b) => a.seq - b.seq)).toEqual(kept);
  const after = await download(cursor);
  expect(after.slice(0, 3)).toEqual(kept);
  expect(after).toHaveLength(5);
  expect(after.slice(3)).toEqual(
    expect.arrayContaining([
      storedAs(replacement, expect.any(Number)),
      storedAs(added, expect.any(Number)),
    ]),
  );
});

test('a download between two overlapping uploads does not make a later one miss a record', async () => {
  const [first, second] = [program(10), program(10)];
  const holder = openDatabase();
  const watcher = openDatabase();
  let answered = false;
  let upload: Promise<unknown> | undefined;
  try {
    await holder.run('begin;');
    expect(await holder.run("select to_regprocedure('public.push_records(jsonb)');")).toBe(
      'push_records(jsonb)',
    );
    expect(await holder.run(`${asOwner()}\n${pushSql([first])}`)).toBe('[]');

    const secondUpload = Promise.resolve(push(owner, [second])).finally(() => { answered = true; });
    upload = secondUpload;
    // Answered, or held back by the first upload. Never a fixed wait.
    await expect
      .poll(async () =>
        answered ||
        (await watcher.run(
          "select count(*) from pg_locks where locktype = 'advisory' and not granted;",
        )) !== '0',
      )
      .toBe(true);
    const between = await download(cursor);

    await holder.run('commit;');
    const { data, error } = await secondUpload;
    expect(error).toBeNull();
    expect(data).toEqual([]);

    const received = [...between, ...(await download(between.at(-1)?.seq ?? cursor))];
    expect(received.map(({ record_id }) => record_id)).toEqual([first.data.id, second.data.id]);
  } finally {
    await holder.close();
    await watcher.close();
    await upload;
  }
});

test('an upload with a live workout in progress stores none of its records', async () => {
  const { error } = await push(owner, [program(10), workout('in_progress')]);

  expect(error?.code).toBe('23514');
  expect(await download(cursor)).toEqual([]);

  await store(workout('finished'), workout('in_progress', 10));
});

test('an upload with the same record twice stores none of its records', async () => {
  const stored = program(10);
  await store(stored);
  const before = await download(cursor);

  // Neither copy would be written, so only a check made first can refuse them.
  const { error } = await push(owner, [
    program(9, stored.data.id, 'Older'),
    program(10, stored.data.id, 'Equal'),
    program(10),
  ]);

  expect(error?.code).toBe('22023');
  expect(await download(cursor)).toEqual(before);
});
