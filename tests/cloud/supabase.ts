import { spawnSync } from 'node:child_process';

/**
 * Runs the pinned Supabase CLI through the `supabase` npm script. Its output
 * holds the local secret key, so it is captured here and never printed, and no
 * error carries it.
 */
export function runSupabase(args: string[]): { exitCode: number; stdout: string } {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Start this through npm');
  const result = spawnSync(process.execPath, [npm, 'run', '--silent', 'supabase', '--', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw new Error('The Supabase CLI could not be run');
  return { exitCode: result.status ?? 1, stdout: result.stdout };
}
