import { createClient } from '@supabase/supabase-js';
import { loadTarget, readLocalStack, readTarget } from './stack.ts';

/** Creates the two invented accounts on the local stack, if they are not there yet. */
export async function ensureLocalAccounts() {
  if (readTarget(process.env).name !== 'local') {
    throw new Error('Accounts are only created on the local stack');
  }
  const { ownerId, owner, other } = loadTarget();
  const { url, secretKey } = readLocalStack();
  const { auth } = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  for (const { id, email, password } of [{ id: ownerId, ...owner }, { id: undefined, ...other! }]) {
    const { error } = await auth.admin.createUser({ id, email, password, email_confirm: true });
    if (!error) continue;
    const { data } = await auth.admin.listUsers({ perPage: 1000 });
    if (!data.users.some((user) => user.email === email)) {
      throw new Error(`A local account could not be created (${error.code ?? error.status})`);
    }
  }
}
