import { expect, test } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { addCopy, removeCopy } from './copies.ts';
import { closeSession, openSession } from './session.ts';
import { loadTarget, readTarget, type Target } from './stack.ts';

/**
 * Who can reach the stored copies and the synced records, asked of the real
 * project with real tokens. The project may already hold copies. Each test
 * removes only its own. Never pass a record to `push_records` here: nothing can
 * remove a synced record from an account.
 */

const secondAccount = readTarget(process.env).name !== 'production';

let target: Target;
let owner: SupabaseClient;
let copy: Awaited<ReturnType<typeof addCopy>>;

const newEntry = () => ({
  id: randomUUID(),
  exported_at: new Date().toISOString(),
  byte_length: 2,
  sha256: 'a'.repeat(64),
});

test.beforeAll(() => {
  target = loadTarget();
});

test.beforeEach(async () => {
  owner = await openSession(target, 'owner');
  copy = await addCopy(owner);
});

test.afterEach(async () => {
  try {
    await removeCopy(owner, copy.id);
  } finally {
    await closeSession(owner);
  }
});

/** The copy is exactly as it was stored: its bytes and every column. */
async function expectIntact() {
  const file = await owner.storage.from('backups').download(copy.path);
  expect(file.error).toBeNull();
  expect(Buffer.from(await file.data!.arrayBuffer()).equals(copy.bytes)).toBe(true);
  const entry = await owner.from('backup_copies').select().eq('id', copy.id).single();
  expect(entry.data).toEqual(copy.entry);
}

const ownerFolder = () => copy.path.split('/')[0];

/** Every way in, for a caller that must get nothing. */
async function expectNoAccess(caller: SupabaseClient, folders: string[]) {
  const files = caller.storage.from('backups');

  // A refusal or an empty answer, but never the owner's rows.
  expect((await caller.from('backup_copies').select()).data ?? []).toEqual([]);
  expect((await files.list(ownerFolder())).data ?? []).toEqual([]);
  expect((await files.download(copy.path)).data).toBeNull();
  // Compared here, so that a failure prints no link: its token opens the file.
  const signed = await files.createSignedUrl(copy.path, 60);
  expect(signed.data === null, 'no signed link is created').toBe(true);
  expect((await fetch(files.getPublicUrl(copy.path).data.publicUrl)).ok).toBe(false);

  // Kept, so that a write that is wrongly accepted is taken back.
  const entry = newEntry();
  const paths = folders.map((folder) => `${folder}/${entry.id}.json`);
  try {
    const insert = await caller.from('backup_copies').insert(entry);
    expect(insert.error?.code, `entry ${entry.id} is refused`).toBe('42501');
    for (const path of paths) {
      const upload = await files.upload(path, '{}', { contentType: 'application/json' });
      expect(upload.error?.statusCode, `file ${entry.id}.json is refused`).toBe('403');
    }
  } finally {
    // Each can remove only what its own policies reach.
    for (const account of [caller, owner]) {
      await account.from('backup_copies').delete().eq('id', entry.id);
      await account.storage.from('backups').remove(paths);
    }
  }

  await caller.from('backup_copies').delete().eq('id', copy.id);
  await files.remove([copy.path]);
  await expectIntact();

  // Only a position and a count, so that a failure prints no private record.
  const read = await caller.from('sync_records').select('seq').limit(1);
  expect(['42501', 0], 'reading synced records is refused or finds none').toContain(
    read.error ? read.error.code : read.data.length,
  );
  expect((await caller.rpc('push_records', { records: [] })).error?.code).toBe('42501');
}

test('a signed-out caller cannot list, add, read or remove copies, or reach synced records', async () => {
  const caller = createClient(target.url, target.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  await expectNoAccess(caller, [ownerFolder()]);
});

// Left out on production only, which has no second account.
if (secondAccount) {
  test('another account cannot list, add, read or remove copies, even in its own folder, or reach synced records', async () => {
    const caller = await openSession(target, 'other');
    try {
      const { data } = await caller.auth.getSession();

      await expectNoAccess(caller, [ownerFolder(), data.session!.user.id]);
    } finally {
      await closeSession(caller);
    }
  });

  // An attempt on a project that wrongly allows signup would create an account.
  test('the public key cannot create an account', async () => {
    const caller = createClient(target.url, target.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data, error } = await caller.auth.signUp({
      email: `${randomUUID()}@example.test`,
      password: randomUUID(),
    });

    expect(error?.code).toBe('signup_disabled');
    expect(data.user).toBeNull();
  });
}

test('the owner adds, lists, reads and removes a copy', async () => {
  const files = owner.storage.from('backups');
  const fileName = `${copy.id}.json`;
  const named = async () =>
    (await files.list(ownerFolder(), { search: copy.id })).data?.map((file) => file.name);
  const listed = async () =>
    (await owner.from('backup_copies').select('id').eq('id', copy.id)).data?.length;

  await expectIntact();
  expect(await named()).toEqual([fileName]);
  expect(await listed()).toBe(1);

  await removeCopy(owner, copy.id);

  expect(await named()).toEqual([]);
  expect(await listed()).toBe(0);
});

test('the owner cannot overwrite a file, change an entry or set its server time', async () => {
  const files = owner.storage.from('backups');
  const json = { contentType: 'application/json' };

  expect((await files.upload(copy.path, '{}', { ...json, upsert: true })).error).not.toBeNull();
  expect((await files.update(copy.path, '{}', json)).error).not.toBeNull();
  const change = await owner.from('backup_copies').update({ byte_length: 1 }).eq('id', copy.id);
  expect(change.error?.code).toBe('42501');
  await expectIntact();

  const backdated = { ...newEntry(), created_at: '2020-01-01T00:00:00Z' };
  try {
    expect((await owner.from('backup_copies').insert(backdated)).error?.code).toBe('42501');
  } finally {
    await owner.from('backup_copies').delete().eq('id', backdated.id);
  }
});

test('the owner reads synced records and can write them only through the upload function', async () => {
  const records = () => owner.from('sync_records');

  expect((await records().select().limit(1)).error).toBeNull();
  const upload = await owner.rpc('push_records', { records: [] });
  expect(upload.error).toBeNull();
  expect(upload.data).toEqual([]);

  // The table name is unknown and the ID does not exist, so that even with a
  // wrong grant nothing is stored or changed.
  const record_id = randomUUID();
  const insert = await records().insert({
    owner_id: target.ownerId,
    table_name: 'unknown',
    record_id,
    updated_at: 1,
    schema_version: 1,
    data: {},
  });
  expect(insert.error?.code).toBe('42501');
  const change = await records().update({ updated_at: 2 }).eq('record_id', record_id);
  expect(change.error?.code).toBe('42501');
  const removal = await records().delete().eq('record_id', record_id);
  expect(removal.error?.code).toBe('42501');
});
