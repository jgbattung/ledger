import { spawnSync } from 'node:child_process';
import { runSupabase } from './supabase.ts';

/** `npm run cloud:start`. Prints fixed lines only: the CLI's output holds the secret key. */

const say = (line: string) => process.stdout.write(`${line}\n`);

say('Starting the local Supabase stack. A first run downloads images and takes a while.');
const { exitCode } = runSupabase(['start']);

if (exitCode === 0) {
  say('Local stack is ready');
} else {
  say(`Local stack failed to start (exit code ${exitCode})`);
  const { stdout } = spawnSync(
    'docker',
    ['ps', '-a', '--filter', 'name=_ledger', '--format', '{{.Names}} {{.Status}}'],
    { encoding: 'utf8' },
  );
  if (stdout) say(stdout.trim());
  say('For the full output, run "npm run supabase -- start" in a private terminal, never in CI.');
}
process.exitCode = exitCode;
