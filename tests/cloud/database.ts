import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readTarget } from './stack.ts';

/**
 * Direct access to the local stack's database, for what the API cannot do: hold
 * a transaction open, or look past the access rules. Synthetic values only.
 */

const CONTAINER = 'supabase_db_ledger';

/** One psql session. An open transaction stays open from one `run` to the next. */
export function openDatabase() {
  if (readTarget(process.env).name !== 'local') {
    throw new Error('The database is only opened on the local stack');
  }
  const psql = spawn('docker', [
    'exec', '-i', CONTAINER,
    'psql', '-U', 'postgres', '--quiet', '--no-align', '--tuples-only', '-v', 'ON_ERROR_STOP=1',
  ]);
  let output = '';
  let errors = '';
  let ended = false;
  let check = () => {};
  psql.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; check(); });
  psql.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
  // A write after psql has exited. `run` reports the exit itself.
  psql.stdin.on('error', () => {});
  const closed = new Promise<void>((resolve) => {
    const end = () => { ended = true; check(); resolve(); };
    psql.on('error', (error) => { errors += error.message; end(); });
    psql.on('close', end);
  });

  return {
    /** Sends the SQL and resolves with its output. One call at a time. */
    run(sql: string) {
      const marker = `done ${randomUUID()}`;
      return new Promise<string>((resolve, reject) => {
        check = () => {
          const end = output.indexOf(marker);
          if (end >= 0) {
            const result = output.slice(0, end).trim();
            output = output.slice(end + marker.length);
            check = () => {};
            resolve(result);
          } else if (ended) {
            reject(new Error(`psql ended before it answered: ${errors.trim()}`));
          }
        };
        psql.stdin.write(`${sql}\n\\echo ${marker}\n`);
        check();
      });
    },
    /** Ends the session, which rolls back an open transaction. */
    async close() {
      psql.stdin.end();
      await closed;
    },
  };
}
