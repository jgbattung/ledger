import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * The safety of the cloud scripts themselves, run as real commands. Every key,
 * account and password here is made up.
 */

test.setTimeout(120_000);

/** Runs a Node script with only the cloud variables given, and keeps its output. */
async function run(args: string[], variables: Record<string, string>) {
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('CLOUD_'));
  const child = spawn(process.execPath, args, {
    env: { ...Object.fromEntries(inherited), ...variables },
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const [exitCode] = await once(child, 'close');
  return { exitCode, output };
}

/** The real access check. Its own output folder keeps it from emptying this run's. */
function cloudCheck(variables: Record<string, string>) {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Start the tests through npm');
  return run(
    [npm, 'run', 'cloud:check', '--', '--output', test.info().outputPath('check')],
    variables,
  );
}

/** A hosted project stand-in that records each request and answers only the settings read. */
async function startProject(settings: object) {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://localhost').pathname;
    requests.push(`${req.method} ${path}`);
    const known = path === '/auth/v1/settings';
    res.writeHead(known ? 200 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(known ? settings : {}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    requests,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

const CLOSED = { disable_signup: true, external: { anonymous_users: false } };

const ownerVariables = (url: string) => ({
  CLOUD_URL: url,
  CLOUD_PUBLISHABLE_KEY: 'sb_publishable_made_up_value',
  CLOUD_OWNER_ID: '11111111-1111-4111-8111-111111111111',
  CLOUD_OWNER_EMAIL: 'owner@example.test',
  CLOUD_OWNER_PASSWORD: 'made-up-owner-password',
});

test.describe('starting the local stack', () => {
  for (const { exitCode, message } of [
    { exitCode: 0, message: 'Local stack is ready' },
    { exitCode: 7, message: 'Local stack failed to start (exit code 7)' },
  ]) {
    test(`hides the key the CLI prints and keeps exit code ${exitCode}`, async () => {
      const key = 'sb_secret_made_up_value';
      const cli = test.info().outputPath('cli.mjs');
      writeFileSync(cli, [
        `process.stdout.write('Secret key: ${key}\\n');`,
        `process.stderr.write('Secret key: ${key}\\n');`,
        `process.exitCode = ${exitCode};`,
      ].join('\n'));

      const result = await run(['tests/cloud/start.ts'], { npm_execpath: cli });

      expect(result.output).toContain(message);
      expect(result.output).not.toContain(key);
      expect(result.exitCode).toBe(exitCode);
    });
  }
});

test.describe('access check', () => {
  test('on the test project names a missing second password and sends nothing', async () => {
    const project = await startProject(CLOSED);
    try {
      const { exitCode, output } = await cloudCheck({
        ...ownerVariables(project.url),
        CLOUD_TARGET: 'test',
        CLOUD_OTHER_EMAIL: 'other@example.test',
      });

      expect(output).toContain('CLOUD_OTHER_PASSWORD');
      expect(output).not.toContain('made-up-owner-password');
      expect(exitCode).not.toBe(0);
      expect(project.requests).toEqual([]);
    } finally {
      project.close();
    }
  });

  test('with hosted values but no target asks for one and sends nothing', async () => {
    const project = await startProject(CLOSED);
    try {
      const { exitCode, output } = await cloudCheck(ownerVariables(project.url));

      expect(output).toContain('CLOUD_TARGET');
      expect(exitCode).not.toBe(0);
      expect(project.requests).toEqual([]);
    } finally {
      project.close();
    }
  });

  for (const { target, open, settings } of [
    { target: 'test', open: 'signup', settings: { ...CLOSED, disable_signup: false } },
    { target: 'production', open: 'signup', settings: { ...CLOSED, disable_signup: false } },
    {
      target: 'production',
      open: 'anonymous sign-in',
      settings: { ...CLOSED, external: { anonymous_users: true } },
    },
  ]) {
    test(`on ${target} stops after reading that ${open} is open`, async () => {
      const project = await startProject(settings);
      try {
        const { exitCode } = await cloudCheck({
          ...ownerVariables(project.url),
          CLOUD_TARGET: target,
          ...(target === 'test' && {
            CLOUD_OTHER_EMAIL: 'other@example.test',
            CLOUD_OTHER_PASSWORD: 'made-up-other-password',
          }),
        });

        // Only the read: no signup, sign-in or backup request followed it.
        expect(project.requests).toEqual(['GET /auth/v1/settings']);
        expect(exitCode).not.toBe(0);
      } finally {
        project.close();
      }
    });
  }
});
