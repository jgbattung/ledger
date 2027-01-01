import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Target } from './stack.ts';

/**
 * The only place the cloud checks sign in or out, so that a run only ever ends
 * its own sessions.
 */

const ROLE_NAMES = { owner: 'the owner account', other: 'the second account' };

export async function openSession(target: Target, role: 'owner' | 'other'): Promise<SupabaseClient> {
  const account = role === 'owner' ? target.owner : target.other;
  if (!account) throw new Error(`The ${target.name} target has no second account`);
  const client = createClient(target.url, target.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword(account);
  if (error) {
    throw new Error(`Sign-in failed for ${ROLE_NAMES[role]} on ${target.name} (${error.code ?? error.status})`);
  }
  return client;
}

export async function closeSession(client: SupabaseClient) {
  // The default scope is `global`, which would also sign the owner's phone out.
  await client.auth.signOut({ scope: 'local' });
}
