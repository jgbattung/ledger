import { ensureLocalAccounts } from './accounts.ts';
import { closeSession, openSession } from './session.ts';
import { loadTarget } from './stack.ts';

/** Stops the run, before a test writes, unless the project and accounts are as they should be. */
export default async function setup() {
  const target = loadTarget();
  if (target.name === 'local') await ensureLocalAccounts();

  // Read, not tried: a signup attempt on an open project would create an account.
  const response = await fetch(`${target.url}/auth/v1/settings`, {
    headers: { apikey: target.publishableKey },
  });
  if (!response.ok) {
    throw new Error(`The ${target.name} project's settings could not be read (${response.status})`);
  }
  const settings = await response.json();
  if (settings.disable_signup !== true || settings.external?.anonymous_users !== false) {
    throw new Error(`The ${target.name} project allows signup or anonymous sign-in. Turn both off.`);
  }

  const opened: Awaited<ReturnType<typeof openSession>>[] = [];
  const signIn = async (role: 'owner' | 'other') => {
    const client = await openSession(target, role);
    opened.push(client);
    const { data } = await client.auth.getSession();
    return data.session?.user.id;
  };
  try {
    if ((await signIn('owner')) !== target.ownerId) {
      throw new Error(`The owner account on ${target.name} does not have the owner ID`);
    }
    if (target.name !== 'production' && (await signIn('other')) === target.ownerId) {
      throw new Error(`The second account on ${target.name} is the owner`);
    }
  } finally {
    for (const client of opened) await closeSession(client);
  }
}
