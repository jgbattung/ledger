import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';

export async function downloadBackup(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  return readFile(await (await download).path(), 'utf8');
}

/** Picks the file through the row's file picker and confirms the preview. */
export async function restore(page: Page, contents: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Restore from backup/ }).click();
  await (await chooser).setFiles({
    name: 'ledger-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(contents),
  });
  await page
    .getByRole('dialog', { name: 'Restore this backup?' })
    .getByRole('button', { name: 'Replace my data' })
    .click();
}
