import { request } from 'node:http';
import { expect, test } from '@playwright/test';
import { serve } from './upgrade-builds';

const worker = { 'Service-Worker': 'script', 'Sec-Fetch-Dest': 'serviceworker' };

function attempt(url: string, headers: Record<string, string>, method = 'GET') {
  return new Promise<string>((resolve, reject) => {
    request(url, { method, headers, agent: false }, response => reject(new Error(`Served ${response.statusCode}`)))
      .on('error', error => resolve(Reflect.get(error, 'code')))
      .end();
  });
}

test('a disconnected origin excuses only the browser worker check and serves nothing', async () => {
  const server = await serve('previous', 'candidate');
  try {
    server.disconnect();
    expect(await attempt(server.origin + '/sw.js', worker)).toBe('ECONNRESET');
    expect(server.blocked).toHaveLength(1);
    expect(server.unexpected()).toEqual([]);

    const appRequests: [string, Record<string, string>, string?][] = [
      ['/sw.js', {}],
      ['/sw.js', { 'Sec-Fetch-Dest': 'serviceworker' }],
      ['/sw.js', { 'Service-Worker': 'script' }],
      ['/sw.js?v=2', worker],
      ['/rest-notification-sw.js', worker],
      ['/assets/index.js', { 'Sec-Fetch-Dest': 'script' }],
      ['/sw.js', worker, 'HEAD'],
    ];
    for (const [path, headers, method] of appRequests) {
      expect(await attempt(server.origin + path, headers, method)).toBe('ECONNRESET');
    }
    expect(server.unexpected().map(({ method, url, serviceWorker, destination }) =>
      [method, url, serviceWorker, destination])).toEqual([
      ['GET', '/sw.js', null, null],
      ['GET', '/sw.js', null, 'serviceworker'],
      ['GET', '/sw.js', 'script', null],
      ['GET', '/sw.js?v=2', 'script', 'serviceworker'],
      ['GET', '/rest-notification-sw.js', 'script', 'serviceworker'],
      ['GET', '/assets/index.js', null, 'script'],
      ['HEAD', '/sw.js', 'script', 'serviceworker'],
    ]);
  } finally {
    server.close();
  }
});
