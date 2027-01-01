import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { highestSeq } from './records.ts';
import { isBackupWrite } from './requests.ts';
import { closeSession, openSession } from './session.ts';
import { loadTarget, type Target } from './stack.ts';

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

/** A server on this computer that records each request's method and path. */
async function startServer(answer: (req: IncomingMessage, res: ServerResponse, path: string) => void) {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://localhost').pathname;
    requests.push(`${req.method} ${path}`);
    answer(req, res, path);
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

/** A hosted project stand-in that answers only the settings read. */
const startProject = (settings: object) =>
  startServer((_req, res, path) => {
    const known = path === '/auth/v1/settings';
    res.writeHead(known ? 200 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(known ? settings : {}));
  });

/** The local stack, seen through a recorder. */
const startProxy = (url: string) =>
  startServer((req, res) => {
    const upstream = request(
      new URL(req.url!, url),
      { method: req.method, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });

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

test.describe('access check through a recorder', () => {
  let stack: Target;
  let project: Awaited<ReturnType<typeof startProxy>>;
  /** The owner's phone, as far as the check is concerned. */
  let phone: Awaited<ReturnType<typeof openSession>>;

  test.beforeAll(() => {
    stack = loadTarget();
  });

  test.beforeEach(async () => {
    project = await startProxy(stack.url);
    phone = await openSession(stack, 'owner');
  });

  test.afterEach(async () => {
    project.close();
    await closeSession(phone);
  });

  const stackVariables = (): Record<string, string> => ({
    CLOUD_URL: project.url,
    CLOUD_PUBLISHABLE_KEY: stack.publishableKey,
    CLOUD_OWNER_ID: stack.ownerId,
    CLOUD_OWNER_EMAIL: stack.owner.email,
    CLOUD_OWNER_PASSWORD: stack.owner.password,
  });

  // Renewed, not read: an access token outlives its session.
  const expectPhoneStillSignedIn = async () => {
    const { data, error } = await phone.auth.refreshSession();
    // Compared here, so that a failure prints no token.
    expect(error === null && data.session !== null, 'the phone renews its session').toBe(true);
  };

  test('on production passes without a signup attempt and leaves the phone signed in', async () => {
    const { exitCode } = await cloudCheck({ ...stackVariables(), CLOUD_TARGET: 'production' });

    expect(exitCode).toBe(0);
    expect(project.requests).toContain('GET /auth/v1/settings');
    expect(project.requests.filter(isBackupWrite)).not.toEqual([]);
    expect(project.requests.filter((sent) => sent.includes('/auth/v1/signup'))).toEqual([]);
    await expectPhoneStillSignedIn();
  });

  // Nothing can remove a synced record from the owner's account.
  test('on production checks the upload function but stores no synced record', async () => {
    const before = await highestSeq(phone);

    await cloudCheck({ ...stackVariables(), CLOUD_TARGET: 'production' });

    expect(project.requests).toContain('POST /rest/v1/rpc/push_records');
    expect(await highestSeq(phone)).toBe(before);
  });

  test('with a wrong second password stops before any write and leaves the phone signed in', async () => {
    const { exitCode, output } = await cloudCheck({
      ...stackVariables(),
      CLOUD_TARGET: 'test',
      CLOUD_OTHER_EMAIL: stack.other!.email,
      CLOUD_OTHER_PASSWORD: 'made-up-wrong-password',
    });

    expect(output).toContain('the second account');
    expect(exitCode).not.toBe(0);
    expect(project.requests.filter(isBackupWrite)).toEqual([]);
    await expectPhoneStillSignedIn();
  });

  test('with the owner given as both accounts stops before any write', async () => {
    const { exitCode, output } = await cloudCheck({
      ...stackVariables(),
      CLOUD_TARGET: 'test',
      CLOUD_OTHER_EMAIL: stack.owner.email,
      CLOUD_OTHER_PASSWORD: stack.owner.password,
    });

    expect(output).toContain('The second account on test is the owner');
    expect(exitCode).not.toBe(0);
    expect(project.requests.filter(isBackupWrite)).toEqual([]);
  });
});
