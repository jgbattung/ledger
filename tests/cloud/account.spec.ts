import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { STORAGE_KEYS } from '../../src/lib/storageKeys.ts';
import { downloadBackup, restore } from '../e2e/backup-helpers';
import { logFirstSet, readStore, seedActiveProgram } from '../e2e/workout-loop-helpers';
import { addCopy, removeCopy } from './copies.ts';
import { isBackupWrite } from './requests.ts';
import { closeSession, openSession } from './session.ts';
import { loadTarget, type Target } from './stack.ts';

/**
 * The cloud account on Data & export, in the test build against the local stack.
 * Tabs are ordered by what they show or hold, never by a delay.
 */

const { cloudSession, cloudConnected, cloudSignIn } = STORAGE_KEYS;
const CLOUD_KEYS: string[] = [cloudSession, cloudConnected, cloudSignIn];
const LOCK = 'ledger-cloud-account';

test.setTimeout(120_000);

let target: Target;

test.beforeAll(() => {
  target = loadTarget();
});

// What the page shows.

/** The copies were counted, whatever the stack already holds. */
const connected = (page: Page) => page.getByText(/^(Ready to back up|[\d,]+ backups? found)$/);
const off = (page: Page) => page.getByText('Off', { exact: true });
const expired = (page: Page) => page.getByText('Your latest changes are on this phone.');
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Sign in for cloud backups' });

/** Through the app's links, which keep the page's memory. */
async function openData(page: Page) {
  await page.getByRole('link', { name: 'More', exact: true }).click();
  await page.getByRole('link', { name: 'Data & export' }).click();
}

async function submitSignIn(page: Page, account = target.owner) {
  await page.getByRole('button', { name: /^(Set up cloud backup|Sign in)$/ }).click();
  await sheet(page).getByLabel('Email').fill(account.email);
  await sheet(page).getByLabel('Password').fill(account.password);
  await sheet(page).getByRole('button', { name: 'Sign in' }).click();
}

async function signIn(page: Page) {
  await submitSignIn(page);
  await expect(connected(page)).toBeVisible();
}

async function expectOff(page: Page) {
  await expect(off(page)).toBeVisible();
  expect(await storedKeys(page)).toEqual([]);
}

async function expectOffAfterReload(...pages: Page[]) {
  for (const page of pages) {
    await page.reload();
    await expectOff(page);
  }
}

// What the phone stores.

const storedKeys = (page: Page) =>
  page.evaluate((keys) => keys.filter((key) => localStorage.getItem(key) !== null), CLOUD_KEYS);

const storedSession = async (page: Page) =>
  JSON.parse((await page.evaluate((key) => localStorage.getItem(key), cloudSession)) ?? 'null');

/** Rewrites the stored session, so that it is due for renewal. */
const ageSession = (page: Page, { secondsLeft = -60, refreshToken = '' } = {}) =>
  page.evaluate(
    ([key, seconds, token]) => {
      const session = JSON.parse(localStorage.getItem(key)!);
      session.expires_at = Math.floor(Date.now() / 1000) + seconds;
      if (token) session.refresh_token = token;
      localStorage.setItem(key, JSON.stringify(session));
    },
    [cloudSession, secondsLeft, refreshToken] as const,
  );

// The provider.

const isProvider = (url: URL) => url.origin === new URL(target.url).origin;

/** Every request to the provider, as "METHOD /path". */
function recordRequests(context: BrowserContext) {
  const requests: string[] = [];
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (isProvider(url)) requests.push(`${request.method()} ${url.pathname}`);
  });
  return requests;
}

const RENEWAL = 'POST /auth/v1/token';

const block = (context: BrowserContext) => context.route(isProvider, (route) => route.abort());
const unblock = (context: BrowserContext) => context.unroute(isProvider);

/** Keeps the page's next answer on this path, with its 15-second limit stopped. */
async function holdResponse(page: Page, path: string) {
  const { promise: arrived, resolve: arrive } = Promise.withResolvers<void>();
  const { promise: released, resolve: open } = Promise.withResolvers<void>();
  await page.route(
    (url) => isProvider(url) && url.pathname === path,
    async (route) => {
      const response = await route.fetch();
      arrive();
      await released;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  return {
    async held() {
      await arrived;
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2_000);
    },
    async release() {
      open();
    },
  };
}

// What happens in a tab, reported as it happens.

type Report = { page: Page; kind: string; value?: unknown };
type Reporter = Window & {
  report: (kind: string, value?: unknown) => Promise<void>;
  openGate: () => void;
};

/** Reports each cloud key a tab writes, and each time it shows the account as connected or expired. */
async function watch(context: BrowserContext) {
  const reports: Report[] = [];
  await context.exposeBinding('report', ({ page }, kind: string, value?: unknown) => {
    reports.push({ page, kind, value });
  });
  await context.addInitScript((keys) => {
    const { report } = window as unknown as Reporter;
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) {
      if (keys.includes(key)) void report('write', key);
      setItem.call(this, key, value);
    };
    let shown = '';
    new MutationObserver(() => {
      const text = document.body?.textContent ?? '';
      const now = text.includes('Your latest changes are on this phone.')
        ? 'expired'
        : text.includes('Sign out')
          ? 'connected'
          : '';
      if (now && now !== shown) void report(now);
      shown = now;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  }, CLOUD_KEYS);

  const of = (kind: string, page?: Page) =>
    reports.filter((report) => report.kind === kind && (!page || report.page === page));
  return { of };
}

type Watch = Awaited<ReturnType<typeof watch>>;

/**
 * Stops the tab's next request for the account lock until the gate opens:
 * `asked` before it reaches the lock, `granted` while it holds it. A granted one
 * reports which keys exist just before it gives the lock back.
 */
async function gateLock(page: Page, watched: Watch, stage: 'asked' | 'granted') {
  const before = watched.of(stage, page).length;
  await page.evaluate(
    ([lock, stage, keys]) => {
      const tab = window as unknown as Reporter;
      const opened = new Promise<void>((resolve) => (tab.openGate = resolve));
      const { locks } = navigator;
      const request = locks.request.bind(locks) as (...args: unknown[]) => Promise<unknown>;
      const wrapped = async (...args: unknown[]) => {
        if (args[0] !== lock) return request(...args);
        Reflect.deleteProperty(locks, 'request');
        if (stage === 'asked') {
          await tab.report(stage);
          await opened;
          return request(...args);
        }
        return request(lock, async () => {
          await tab.report(stage);
          await opened;
          const result = await (args.at(-1) as () => unknown)();
          await tab.report('left', keys.filter((key) => localStorage.getItem(key) !== null));
          return result;
        });
      };
      Object.defineProperty(locks, 'request', { configurable: true, value: wrapped });
    },
    [LOCK, stage, CLOUD_KEYS] as const,
  );
  return {
    reached: () =>
      expect
        .poll(() => watched.of(stage, page).length, {
          message: `the tab never ${stage === 'asked' ? 'asked for' : 'held'} the account lock`,
        })
        .toBe(before + 1),
    open: () => page.evaluate(() => (window as unknown as Reporter).openGate()),
  };
}

/** Another tab is waiting for the account lock. */
const expectLockPending = (page: Page) =>
  expect
    .poll(
      () =>
        page.evaluate(
          async (lock) =>
            (await navigator.locks.query()).pending!.filter(({ name }) => name === lock).length,
          LOCK,
        ),
      { message: 'no tab is waiting for the account lock' },
    )
    .toBe(1);

// Erase.

/** Opens the erase sheet to its last step and returns the last tap. */
async function prepareErase(page: Page) {
  await page.getByRole('button', { name: 'Erase all data' }).click();
  await page
    .getByRole('dialog', { name: 'Erase all data?' })
    .getByRole('button', { name: 'Continue' })
    .click();
  const last = page.getByRole('dialog', { name: 'Type ERASE to confirm' });
  await last.getByRole('textbox', { name: 'Type ERASE' }).fill('ERASE');
  return () => last.getByRole('button', { name: 'Erase everything' }).click();
}

/** Marks the page's memory, to show later that nothing reloaded it. */
const mark = (page: Page) => page.evaluate(() => void Reflect.set(window, 'sameVisit', true));
const expectNotReloaded = async (page: Page) =>
  expect(await page.evaluate(() => Reflect.get(window, 'sameVisit'))).toBe(true);

test('the owner stays signed in after a reload, and an expired session renews by itself', async ({
  page,
}) => {
  await page.goto('/more/data');
  await expect(off(page)).toBeVisible();
  await signIn(page);

  await page.reload();
  await expect(connected(page)).toBeVisible();

  const before = await storedSession(page);
  await ageSession(page);
  await page.reload();
  await expect(connected(page)).toBeVisible();
  const after = await storedSession(page);
  expect(after.refresh_token === before.refresh_token).toBe(false);
  expect(after.expires_at).toBeGreaterThan(Date.now() / 1000);
});

test('being offline at renewal keeps the account, and a rejected renewal asks to sign in again', async ({
  page,
  context,
}) => {
  await page.clock.install();
  await page.goto('/more/data');
  await signIn(page);

  await ageSession(page);
  await block(context);
  await page.reload();
  // The library retries for 30 seconds before it gives up.
  await expect(async () => {
    await page.clock.runFor(5_000);
    await expect(page.getByText("Couldn't check your copies")).toBeVisible({ timeout: 500 });
  }).toPass();
  await unblock(context);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(connected(page)).toBeVisible();

  await ageSession(page, { refreshToken: 'made-up-token' });
  await page.reload();
  await expect(expired(page)).toBeVisible();
  await page.reload();
  await expect(expired(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});

test.describe('a renewal that ends late', () => {
  /** Tab A has a renewal answered but not stored, while tab B is on Data & export. */
  async function holdRenewal(page: Page, context: BrowserContext, refreshToken: string) {
    const watched = await watch(context);
    await page.goto('/more/data');
    await signIn(page);
    const second = await context.newPage();
    await second.goto('/more/data');
    await expect(connected(second)).toBeVisible();

    await page.getByRole('link', { name: 'Back to More' }).click();
    await ageSession(page, { refreshToken });
    const gate = await gateLock(page, watched, 'asked');
    await page.getByRole('link', { name: 'Data & export' }).click();
    await gate.reached();
    return { watched, second, gate };
  }

  for (const { outcome, refreshToken } of [
    { outcome: 'rejected', refreshToken: 'made-up-token' },
    { outcome: 'accepted', refreshToken: '' },
  ]) {
    test(`and ${outcome} keeps the session another tab stored meanwhile`, async ({ page, context }) => {
      const { watched, second, gate } = await holdRenewal(page, context, refreshToken);

      await second.getByRole('button', { name: 'Sign out' }).click();
      await expect(off(second)).toBeVisible();
      await signIn(second);
      const newer = await storedSession(second);
      await gate.open();

      await expect(connected(page)).toBeVisible();
      const stored = await storedSession(page);
      // Compared here, so that a failure prints no token.
      expect(JSON.stringify(stored) === JSON.stringify(newer)).toBe(true);
      expect(watched.of('expired', second)).toEqual([]);
      for (const tab of [page, second]) {
        await tab.reload();
        await expect(connected(tab)).toBeVisible();
      }
    });
  }

  test('and rejected asks both tabs to sign in again when nothing newer is stored', async ({
    page,
    context,
  }) => {
    const { second, gate } = await holdRenewal(page, context, 'made-up-token');

    await gate.open();

    await expect(expired(page)).toBeVisible();
    await expect(expired(second)).toBeVisible();
  });
});

test('signing out offline disconnects at once and for good, even with an expired session', async ({
  page,
  context,
}) => {
  await page.goto('/more/data');
  await signIn(page);
  await ageSession(page);
  await block(context);

  await page.getByRole('button', { name: 'Sign out' }).click();

  await expectOff(page);
  await unblock(context);
  await expectOffAfterReload(page);
});

test('another account is refused and never stored or shown as connected in any tab', async ({
  page,
  context,
}) => {
  const watched = await watch(context);
  const second = await context.newPage();
  for (const tab of [page, second]) {
    await tab.goto('/more/data');
    await expect(off(tab)).toBeVisible();
  }

  await submitSignIn(page, target.other);

  await expect(sheet(page).getByRole('alert')).toHaveText(
    'Check your email and password and try again.',
  );
  await expectOffAfterReload(page, second);
  expect(watched.of('write').map(({ value }) => value)).toEqual([cloudSignIn]);
  expect(watched.of('connected')).toEqual([]);
});

test.describe('closing the sign-in sheet', () => {
  const opener = (page: Page) =>
    page.getByRole('button', { name: /^(Set up cloud backup|Sign in)$/ });
  const signOutButton = (page: Page) => page.getByRole('button', { name: 'Sign out' });

  async function expectEmptyFields(page: Page) {
    await opener(page).click();
    await expect(sheet(page).getByLabel('Email')).toHaveValue('');
    await expect(sheet(page).getByLabel('Password')).toHaveValue('');
  }

  test('after a sign-in moves focus to Sign out and keeps nothing typed', async ({ page }) => {
    await page.goto('/more/data');
    await signIn(page);
    await expect(sheet(page)).toHaveCount(0);
    await expect(signOutButton(page)).toBeFocused();

    // Sign out is already there when the session has expired.
    await ageSession(page, { refreshToken: 'made-up-token' });
    await page.reload();
    await expect(expired(page)).toBeVisible();
    await signIn(page);
    await expect(sheet(page)).toHaveCount(0);
    await expect(signOutButton(page)).toBeFocused();

    await signOutButton(page).click();
    await expect(off(page)).toBeVisible();
    await expectEmptyFields(page);
  });

  for (const { way, close } of [
    {
      way: 'Cancel',
      close: (page: Page) => sheet(page).getByRole('button', { name: 'Cancel' }).click(),
    },
    { way: 'Escape', close: (page: Page) => page.keyboard.press('Escape') },
  ]) {
    test(`with ${way} returns focus to its button and keeps nothing typed`, async ({ page }) => {
      await page.goto('/more/data');
      await opener(page).click();
      await sheet(page).getByLabel('Email').fill('typed@example.test');
      await sheet(page).getByLabel('Password').fill('made-up-typed-password');

      await close(page);

      await expect(sheet(page)).toHaveCount(0);
      await expect(opener(page)).toBeFocused();
      await expectEmptyFields(page);
    });
  }
});

test.describe('signing in while the browser storage is full', () => {
  const FILLER = 'made-up-filler';

  /** Leaves room for exactly this many more characters. */
  const fillStorage = (page: Page, free: number) =>
    page.evaluate(
      ([key, free]) => {
        let value = '';
        for (let size = 2 ** 23; size >= 1; size /= 2) {
          try {
            localStorage.setItem(key, value + 'x'.repeat(size));
            value += 'x'.repeat(size);
          } catch {
            // Too much: try half.
          }
        }
        localStorage.setItem(key, value.slice(free));
      },
      [FILLER, free] as const,
    );
  const freeStorage = (page: Page) =>
    page.evaluate((key) => localStorage.removeItem(key), FILLER);

  async function expectNotSaved(page: Page, keys: string[]) {
    await expect(sheet(page).getByRole('alert')).toHaveText(
      "Couldn't save your sign-in on this phone. Try again.",
    );
    await expect(sheet(page).getByLabel('Password')).toHaveValue('');
    await expect(sheet(page).getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(await storedKeys(page)).toEqual(keys);
  }

  for (const { fits, free } of [
    { fits: 'nothing fits', free: 0 },
    // Enough for the sign-in ID and the marker.
    { fits: 'only the session does not fit', free: 200 },
  ]) {
    test(`says so when ${fits}, changes nothing and connects once there is space`, async ({ page }) => {
      await page.goto('/more/data');
      await expect(off(page)).toBeVisible();
      await mark(page);
      await fillStorage(page, free);
      await submitSignIn(page);
      await expectNotSaved(page, []);
      await page.keyboard.press('Escape');
      await expect(sheet(page)).toHaveCount(0);
      await expect(off(page)).toBeVisible();
      await freeStorage(page);
      await signIn(page);
      await expectNotReloaded(page);

      await ageSession(page, { refreshToken: 'made-up-token' });
      await page.reload();
      await expect(expired(page)).toBeVisible();
      await mark(page);
      await fillStorage(page, free);
      await submitSignIn(page);
      await expectNotSaved(page, [cloudConnected]);
      await expect(expired(page)).toBeVisible();
      await freeStorage(page);
      // Again in the same sheet.
      await sheet(page).getByLabel('Password').fill(target.owner.password);
      await sheet(page).getByRole('button', { name: 'Sign in' }).click();
      await expect(connected(page)).toBeVisible();
      await expectNotReloaded(page);
    });
  }
});

test('a backup made while signed in holds no account, and restoring it signs nobody in', async ({
  page,
  browser,
}) => {
  await seedActiveProgram(page);
  await page.goto('/more/data');
  await signIn(page);
  const session = await storedSession(page);

  const file = await downloadBackup(page);

  expect(JSON.parse(file).tables.programs).toHaveLength(1);
  const secrets = {
    'access token': session.access_token,
    'refresh token': session.refresh_token,
    email: target.owner.email,
    'account ID': target.ownerId,
    'session key': cloudSession,
    'connection marker': cloudConnected,
  };
  // By name, so that a failure prints no token.
  expect(Object.keys(secrets).filter((name) => file.includes(secrets[name as keyof typeof secrets]))).toEqual([]);

  const clean = await browser.newContext();
  try {
    const phone = await clean.newPage();
    await phone.goto('/more/data');
    await restore(phone, file);
    await expect(phone.getByRole('status').filter({ hasText: 'Backup restored' })).toBeVisible();
    await expectOff(phone);
  } finally {
    await clean.close();
  }
});

test.describe('erasing in another tab during a sign-in', () => {
  async function openTabs(page: Page, context: BrowserContext) {
    const watched = await watch(context);
    await page.clock.install();
    await seedActiveProgram(page);
    const second = await context.newPage();
    for (const tab of [page, second]) {
      await tab.goto('/more/data');
      await expect(off(tab)).toBeVisible();
    }
    return { watched, second };
  }

  for (const { waiting, path } of [
    { waiting: 'the password check', path: '/auth/v1/token' },
    { waiting: 'the owner lookup', path: '/auth/v1/user' },
  ]) {
    test(`keeps the phone off when ${waiting} answers afterwards`, async ({ page, context }) => {
      const { watched, second } = await openTabs(page, context);
      const response = await holdResponse(page, path);
      await submitSignIn(page);
      await response.held();

      const erase = await prepareErase(second);
      const reloaded = second.waitForEvent('load');
      await erase();
      await reloaded;
      await expectOff(second);
      await response.release();
      await page.clock.resume();

      await expect(sheet(page)).toHaveCount(0);
      await expectOffAfterReload(page, second);
      expect(watched.of('connected')).toEqual([]);

      // The same wait without an erase connects, so the wait is not what stopped it.
      const again = await holdResponse(page, path);
      await submitSignIn(page);
      await again.held();
      await again.release();
      await page.clock.resume();
      await expect(connected(page)).toBeVisible();
      expect(watched.of('connected', page)).toHaveLength(1);
    });
  }

  test('wins over a session that is stored while the erase is running', async ({ page, context }) => {
    const { watched, second } = await openTabs(page, context);
    const response = await holdResponse(page, '/auth/v1/user');
    await submitSignIn(page);
    await response.held();
    const erase = await prepareErase(second);
    const gate = await gateLock(second, watched, 'granted');

    const reloaded = second.waitForEvent('load');
    await erase();
    await gate.reached();
    // The erase holds the lock before it clears anything.
    expect(await readStore(second, 'programs')).toHaveLength(1);
    await response.release();
    await expectLockPending(second);
    await gate.open();
    await reloaded;
    await page.clock.resume();

    await expect(sheet(page)).toHaveCount(0);
    expect(watched.of('left', second).map(({ value }) => value)).toEqual([[]]);
    expect(watched.of('write').map(({ value }) => value)).toEqual([cloudSignIn]);
    await expectOffAfterReload(page, second);
  });

  test('removes a session that was being stored when the erase began', async ({ page, context }) => {
    const { watched, second } = await openTabs(page, context);
    const response = await holdResponse(page, '/auth/v1/user');
    await submitSignIn(page);
    await response.held();
    const erase = await prepareErase(second);
    const gate = await gateLock(page, watched, 'granted');

    await response.release();
    await gate.reached();
    const reloaded = second.waitForEvent('load');
    await erase();
    await expectLockPending(page);
    await gate.open();
    await reloaded;
    await page.clock.resume();

    await expect(sheet(page)).toHaveCount(0);
    expect(watched.of('left', page).map(({ value }) => value)).toEqual([[cloudSession, cloudConnected]]);
    await expectOffAfterReload(page, second);
  });
});

test('with the provider blocked, a signed-out phone logs a set and asks the provider nothing', async ({
  page,
  context,
}) => {
  const requests = recordRequests(context);
  await block(context);
  await seedActiveProgram(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await logFirstSet(page);

  await page.reload();

  await expect(page.getByRole('checkbox', { name: 'Mark set 1 not done' })).toBeChecked();
  expect(await storedKeys(page)).toEqual([]);
  expect(requests).toEqual([]);
});

test('a signed-in restart asks the provider nothing until Data & export opens', async ({
  page,
  context,
}) => {
  const requests = recordRequests(context);
  await seedActiveProgram(page);
  await page.goto('/more/data');
  await signIn(page);
  // Due for renewal, which is what would call early.
  await ageSession(page);
  await page.goto('/');
  requests.length = 0;

  await page.reload();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await logFirstSet(page);
  expect(requests).toEqual([]);

  await page.goto('/more/data');
  await expect(connected(page)).toBeVisible();
  expect(requests).toContain(RENEWAL);
});

test('signing in on an account with copies counts them and changes none', async ({ page, context }) => {
  const requests = recordRequests(context);
  const owner = await openSession(target, 'owner');
  const copies: Awaited<ReturnType<typeof addCopy>>[] = [];
  try {
    const { count } = await owner.from('backup_copies').select('*', { count: 'exact', head: true });
    copies.push(await addCopy(owner));
    copies.push(await addCopy(owner));
    const expectCopies = async () => {
      await expect(page.getByText(`${count! + 2} backups found`, { exact: true })).toBeVisible();
      await expect(
        page.getByText('Review your copies before turning on automatic backup.'),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: /turn on|back up now|upload/i })).toHaveCount(0);
    };

    await page.goto('/more/data');
    await submitSignIn(page);
    await expectCopies();
    await page.reload();
    await expectCopies();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(off(page)).toBeVisible();

    for (const { id, path, bytes, entry } of copies) {
      const file = await owner.storage.from('backups').download(path);
      expect(Buffer.from(await file.data!.arrayBuffer()).equals(bytes)).toBe(true);
      expect((await owner.from('backup_copies').select().eq('id', id).single()).data).toEqual(entry);
    }
    expect(requests).toContain('HEAD /rest/v1/backup_copies');
    expect(requests.filter(isBackupWrite)).toEqual([]);
  } finally {
    for (const { id } of copies) await removeCopy(owner, id);
    await closeSession(owner);
  }
});

test.describe('after leaving Data & export', () => {
  test('a session due for renewal waits while a workout is logged, then renews on return', async ({
    page,
    context,
  }) => {
    const requests = recordRequests(context);
    await page.clock.install();
    await seedActiveProgram(page);
    await page.goto('/more/data');
    await signIn(page);
    await mark(page);

    await page.getByRole('link', { name: 'Back to More' }).click();
    await ageSession(page, { secondsLeft: 30 });
    await block(context);
    requests.length = 0;
    await page.getByRole('link', { name: 'Dashboard' }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
    );
    await page.clock.runFor(65_000);
    await logFirstSet(page);
    expect(requests).toEqual([]);

    await unblock(context);
    await page.getByRole('button', { name: 'Back' }).click();
    await openData(page);
    await expect(connected(page)).toBeVisible();
    expect(requests.filter((sent) => sent === RENEWAL)).toHaveLength(1);
    await expectNotReloaded(page);
  });

  test('a renewal that was still retrying stops, then succeeds on return', async ({ page, context }) => {
    const requests = recordRequests(context);
    const renewals = () => requests.filter((sent) => sent === RENEWAL).length;
    await page.clock.install();
    await page.goto('/more/data');
    await signIn(page);
    await mark(page);
    await page.getByRole('link', { name: 'Back to More' }).click();
    await ageSession(page);
    // The first attempt fails, and its retry stays unanswered.
    await context.route(isProvider, (route) => (renewals() > 1 ? undefined : route.abort()));
    requests.length = 0;
    await page.getByRole('link', { name: 'Data & export' }).click();
    await expect.poll(renewals).toBe(2);

    // Leaving cancels the retry, which shows that the visit has ended.
    const cancelled = context.waitForEvent('requestfailed', { timeout: 10_000 });
    await page.getByRole('link', { name: 'Back to More' }).click();
    await cancelled;
    requests.length = 0;
    await page.clock.runFor(30_000);
    expect(requests).toEqual([]);

    await unblock(context);
    await page.getByRole('link', { name: 'Data & export' }).click();
    await expect(connected(page)).toBeVisible();
    expect(renewals()).toBe(1);
    await expectNotReloaded(page);
  });
});

test.describe('a sign-in with only its session left to store', () => {
  /** The owner is confirmed, and the write waits for a lock that another page holds. */
  async function holdWrite(page: Page, context: BrowserContext) {
    await page.clock.install();
    await page.goto('/more');
    await page.getByRole('link', { name: 'Data & export' }).click();
    await mark(page);
    const response = await holdResponse(page, '/auth/v1/user');
    await submitSignIn(page);
    await response.held();

    const holder = await context.newPage();
    await holder.goto('/more');
    await holder.evaluate(
      (lock) =>
        new Promise<void>((held) => {
          void navigator.locks.request(lock, () => {
            held();
            return new Promise<void>((resolve) => Reflect.set(window, 'releaseLock', resolve));
          });
        }),
      LOCK,
    );
    await response.release();
    await expectLockPending(holder);
    await page.clock.resume();
    return () => holder.evaluate(() => Reflect.get(window, 'releaseLock')());
  }

  async function leaveAndReturn(page: Page) {
    await page.goBack();
    await page.getByRole('link', { name: 'Data & export' }).click();
    await expectNotReloaded(page);
    await expect(off(page)).toBeVisible();
  }

  test('is cancelled by leaving the page', async ({ page, context }) => {
    const releaseLock = await holdWrite(page, context);
    await leaveAndReturn(page);

    await releaseLock();

    // Removing its ID is the last thing the old sign-in does.
    await expect.poll(() => storedKeys(page)).not.toContain(cloudSignIn);
    await expectOff(page);
    await expectOffAfterReload(page);
  });

  test('does not disturb a new sign-in on the reopened page', async ({ page, context }) => {
    const releaseLock = await holdWrite(page, context);
    await leaveAndReturn(page);
    await submitSignIn(page);

    await releaseLock();

    await expect(connected(page)).toBeVisible();
    await page.reload();
    await expect(connected(page)).toBeVisible();
  });

  test('connects when the page stays open', async ({ page, context }) => {
    const releaseLock = await holdWrite(page, context);

    await releaseLock();

    await expect(connected(page)).toBeVisible();
  });
});
