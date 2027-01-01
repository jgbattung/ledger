import type { SupabaseClient } from '@supabase/supabase-js';
import { createHash, randomUUID } from 'node:crypto';

/** Small synthetic copies in the signed-in owner's folder. */

async function ownPath(client: SupabaseClient, id: string) {
  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error('No session to store a copy with');
  return `${data.session.user.id}/${id}.json`;
}

export async function addCopy(client: SupabaseClient) {
  const id = randomUUID();
  const path = await ownPath(client, id);
  const bytes = Buffer.from(JSON.stringify({ synthetic: true, id }));
  const files = client.storage.from('backups');

  const upload = await files.upload(path, bytes, { contentType: 'application/json' });
  if (upload.error) throw new Error(`The copy's file was not stored: ${upload.error.message}`);

  const { data, error } = await client
    .from('backup_copies')
    .insert({
      id,
      exported_at: new Date().toISOString(),
      byte_length: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    })
    .select()
    .single();
  if (error) {
    await files.remove([path]);
    throw new Error(`The copy's entry was not stored: ${error.message}`);
  }
  return { id, path, bytes, entry: data as Record<string, unknown> };
}

/** Removes this one entry and file, and nothing else. */
export async function removeCopy(client: SupabaseClient, id: string) {
  const path = await ownPath(client, id);
  const entry = await client.from('backup_copies').delete().eq('id', id);
  const file = await client.storage.from('backups').remove([path]);
  const error = entry.error ?? file.error;
  if (error) throw new Error(`The copy was not removed: ${error.message}`);
}
