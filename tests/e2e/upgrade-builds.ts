import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, sep, resolve } from 'node:path';

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function build(root: string, revision: string, tree: string) {
  // Use a private index so neither checkout touches the developer's files.
  mkdirSync(root);
  const env = { ...process.env, GIT_INDEX_FILE: root + '.index' };
  execFileSync('git', ['read-tree', tree], { env });
  execFileSync('git', ['checkout-index', '--all', '--prefix=' + root.replaceAll('\\', '/') + '/'], { env });
  const html = join(root, 'index.html');
  // Workbox revisions index.html even for a release that only adds tests.
  writeFileSync(html, readFileSync(html, 'utf8').replace('</head>',
    '<meta name="release" content="' + revision + '"></head>'));
  for (const args of [['ci', '--prefer-offline', '--no-audit', '--no-fund'], ['run', 'build']]) {
    execFileSync(process.execPath, [process.env.npm_execpath!, ...args], { cwd: root });
  }
  return join(root, 'dist');
}

const types: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

export async function releases(temp: string) {
  const previous = git('rev-parse', '--verify', (process.env.LEDGER_BASE_SHA || 'origin/main') + '^{commit}');
  const candidate = git('rev-parse', 'HEAD');
  const tree = git('write-tree');
  const identity = tree === git('rev-parse', 'HEAD^{tree}') ? candidate : tree;
  if (previous === candidate || git('rev-parse', previous + '^{tree}') === tree) {
    throw new Error('Upgrade requires distinct previous and candidate revisions');
  }
  const a = build(join(temp, 'previous'), previous, previous);
  const b = build(join(temp, 'candidate'), identity, tree);
  if (readFileSync(join(a, 'sw.js')).equals(readFileSync(join(b, 'sw.js')))) {
    throw new Error('Both releases produced the same worker');
  }

  let directory = a;
  let connected = true;
  const unexpected: string[] = [];
  const server = createServer(async (req, res) => {
    if (!connected) {
      unexpected.push(req.url!);
      req.socket.destroy();
      return;
    }
    const path = new URL(req.url!, 'http://localhost').pathname;
    const file = req.headers.accept?.includes('text/html') ? '/index.html' : path;
    const target = resolve(directory, '.' + file);
    if (!target.startsWith(directory + sep)) return res.writeHead(404).end();
    try {
      const bytes = await readFile(target);
      res.writeHead(200, {
        'Content-Type': types[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing loopback address');
  return {
    origin: 'http://127.0.0.1:' + address.port,
    previous, candidate, identity,
    deploy() { directory = b; },
    disconnect() { connected = false; },
    reconnect() { connected = true; },
    unexpected,
    close() { server.close(); },
  };
}
