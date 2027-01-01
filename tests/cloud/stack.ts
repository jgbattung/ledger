import { isSafeProjectUrl } from '../../src/cloud/readCloudConfig.ts';
import { runSupabase } from './supabase.ts';

/**
 * Which project the cloud checks run against. `CLOUD_TARGET` names it, so a
 * hosted check is never run by accident or quietly swapped for the local one.
 */

export type Account = { email: string; password: string };

export type Target = {
  name: 'local' | 'test' | 'production';
  url: string;
  publishableKey: string;
  ownerId: string;
  owner: Account;
  /** The second account. Only `production` runs without one. */
  other?: Account;
};

/** The owner that supabase/seed.sql names. */
const LOCAL_OWNER_ID = '11111111-1111-4111-8111-111111111111';
/** Invented accounts that exist only on a loopback stack. */
const LOCAL_OWNER: Account = { email: 'owner@example.test', password: 'local-owner-password' };
const LOCAL_OTHER: Account = { email: 'other@example.test', password: 'local-other-password' };

type Env = Record<string, string | undefined>;

/** The variable check alone: reads nothing else, and errors never hold a value. */
export function readTarget(env: Env): Target | { name: 'local' } {
  const name = env.CLOUD_TARGET || undefined;
  if (name === undefined) {
    const set = Object.keys(env).filter((key) => key.startsWith('CLOUD_') && env[key]);
    if (set.length > 0) {
      throw new Error(`Set CLOUD_TARGET to local, test or production: ${set.join(', ')} is set`);
    }
    return { name: 'local' };
  }
  if (name === 'local') return { name };
  if (name !== 'test' && name !== 'production') {
    throw new Error('CLOUD_TARGET must be local, test or production');
  }

  const missing: string[] = [];
  const read = (key: string) => {
    if (!env[key]) missing.push(key);
    return env[key] ?? '';
  };
  const target: Target = {
    name,
    url: read('CLOUD_URL').replace(/\/+$/, ''),
    publishableKey: read('CLOUD_PUBLISHABLE_KEY'),
    ownerId: read('CLOUD_OWNER_ID'),
    owner: { email: read('CLOUD_OWNER_EMAIL'), password: read('CLOUD_OWNER_PASSWORD') },
    ...(name === 'test' && {
      other: { email: read('CLOUD_OTHER_EMAIL'), password: read('CLOUD_OTHER_PASSWORD') },
    }),
  };
  if (missing.length > 0) throw new Error(`The ${name} target needs ${missing.join(', ')}`);
  if (!isSafeProjectUrl(target.url)) throw new Error('CLOUD_URL must start with https://');
  return target;
}

/** The running local stack. The secret key is only for creating its accounts. */
export function readLocalStack() {
  const { exitCode, stdout } = runSupabase(['status', '-o', 'json']);
  if (exitCode !== 0) throw new Error('Run npm run cloud:start first');
  let status: Record<string, string | undefined>;
  try {
    status = JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1));
  } catch {
    // Not the parser's own message, which quotes the text and so the keys.
    throw new Error('The local stack status could not be read');
  }
  const { API_URL: url, PUBLISHABLE_KEY: publishableKey, SECRET_KEY: secretKey } = status;
  if (!url || !publishableKey || !secretKey) throw new Error('Run npm run cloud:start first');
  if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    throw new Error('The local target must be on this computer');
  }
  return { url, publishableKey, secretKey };
}

export function loadTarget(env: Env = process.env): Target {
  const target = readTarget(env);
  if ('url' in target) return target;
  const { url, publishableKey } = readLocalStack();
  return {
    name: 'local',
    url,
    publishableKey,
    ownerId: LOCAL_OWNER_ID,
    owner: LOCAL_OWNER,
    other: LOCAL_OTHER,
  };
}
