import { createServer } from 'vite';
import { ensureLocalAccounts } from './accounts.ts';
import { loadTarget, readTarget } from './stack.ts';

/** `npm run dev:cloud:local`: the test build on the local stack, whatever env files exist. */

if (readTarget(process.env).name !== 'local') {
  throw new Error('This serves the local stack only. Use npm run dev:cloud for hosted ledger-test.');
}
await ensureLocalAccounts();
const target = loadTarget();
// Vite puts the process environment above env files.
Object.assign(process.env, {
  VITE_BACKUP_ENV: 'test',
  VITE_SUPABASE_URL: target.url,
  VITE_SUPABASE_PUBLISHABLE_KEY: target.publishableKey,
  VITE_BACKUP_OWNER_ID: target.ownerId,
});

const server = await createServer({
  mode: 'cloud-local',
  server: { port: 5176, strictPort: true },
});
await server.listen();

console.log('Test build on the local stack: http://localhost:5176');
console.log(`API: ${target.url}`);
console.log(`Owner: ${target.owner.email} (invented password in tests/cloud/stack.ts)`);
