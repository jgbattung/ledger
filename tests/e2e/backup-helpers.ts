import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';

export async function downloadBackup(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  return readFile(await (await download).path(), 'utf8');
}

/** Picks the file through the row's file picker. */
export async function pickBackup(page: Page, contents: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Restore from backup/ }).click();
  await (await chooser).setFiles({
    name: 'ledger-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(contents),
  });
}

/** The step a phone with data asks for: export, then say the file was kept. */
export async function saveSafetyCopy(page: Page) {
  await expect(page.getByRole('dialog', { name: 'Save your current data first' })).toBeVisible();
  const contents = await downloadBackup(page);
  await page.getByRole('button', { name: 'I kept the file' }).click();
  return contents;
}

export async function confirmRestore(page: Page) {
  const sheet = page.getByRole('dialog', { name: 'Restore this file?' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Replace my data' }).click();
}

/** Restores the file on a phone without data, which needs no safety copy. */
export async function restore(page: Page, contents: string) {
  await pickBackup(page, contents);
  await confirmRestore(page);
}
