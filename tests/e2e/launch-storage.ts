import type { Page } from '@playwright/test';

export async function storagePage(page: Page) {
  await page.route('**/storage-fixture', route =>
    route.fulfill({ contentType: 'text/html', body: '<title>Storage fixture</title>' }),
  );
  await page.goto('/storage-fixture');
}

type Schema = {
  version: number;
  stores: Record<string, { keyPath: string | string[]; indexes: Record<string, string | string[]> }>;
};

export async function provision(page: Page, schema: Schema, rows: Record<string, object[]>) {
  await storagePage(page);
  await page.evaluate(({ version, stores, rows }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('ledger', version);
    request.onupgradeneeded = () => {
      for (const [name, { keyPath, indexes }] of Object.entries(stores)) {
        const store = request.result.createObjectStore(name, { keyPath });
        for (const [index, path] of Object.entries(indexes)) store.createIndex(index, path);
        for (const row of rows[name]) {
          for (const [field, value] of Object.entries(row)) {
            if (value?.$blob) {
              const { type, base64 } = value.$blob;
              Reflect.set(row, field, new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type }));
            }
          }
          store.add(row);
        }
      }
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  }), { ...schema, rows });
}

// Read a single native transaction, including media bytes, without the app's backup codec.
export async function snapshot(page: Page, readerVersion?: number) {
  return page.evaluate(async version => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('ledger', version);
      request.onupgradeneeded = () => {
        request.transaction!.abort();
        reject(new Error('Verification must not create or upgrade the database'));
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction([...db.objectStoreNames]);
    const entries = await Promise.all([...db.objectStoreNames].map(async name => {
      const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const row of rows) {
        for (const [field, value] of Object.entries(row)) {
          if (value instanceof Blob) {
            const bytes = new Uint8Array(await value.arrayBuffer());
            row[field] = { $blob: { type: value.type, base64: bytes.toBase64() } };
          }
        }
      }
      return [name, rows] as const;
    }));
    db.close();
    return { version: db.version, stores: Object.fromEntries(entries) };
  }, readerVersion);
}
