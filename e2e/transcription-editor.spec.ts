import { expect, test, type Page } from '@playwright/test';
import { buildDeterministicWavBuffer } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openEditor(page: Page) {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/exercises?transcription');
  const picking = page.waitForEvent('filechooser');
  await button(page, 'Import WAV').click();
  await (await picking).setFiles({
    name: 'Riff.wav', mimeType: 'audio/wav', buffer: buildDeterministicWavBuffer(440, 8),
  });
  await button(page, 'Edit tab').click();
  return errors;
}

test('undo and redo keep fret pitches in the new tuning', async ({ page }) => {
  const errors = await openEditor(page);
  await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
  await page.keyboard.press('0');
  await page.getByRole('button', { name: /^Bar 1, step 3, string E,/ }).click();
  await page.keyboard.press('3');
  await page.getByLabel('Tab tuning').selectOption('6-drop-d');
  await button(page, 'Undo').click();
  await expect(button(page, 'Bar 1, step 3, string D, empty')).toHaveCount(2);
  await button(page, 'Redo').click();
  await expect(button(page, 'Bar 1, step 3, string D, fret 3')).toBeVisible();
  await button(page, 'Undo').click();
  await button(page, 'Done').click();
  await button(page, 'Notation').click();
  await expect(page.locator('button[data-event]').first()).toHaveAttribute('title', /· D2$/);
  errors.assertClean();
});

test('pins follow inserted measures and the delete toast undoes both score and timing', async ({ page }) => {
  const errors = await openEditor(page);
  await page.getByRole('button', { name: /^Bar 2, step 1, string G,/ }).click();
  await page.keyboard.press('7');
  await page.getByText(/^Bar timing/).click();
  const timing = page.locator('details').getByLabel('Start (s)');
  await timing.fill('1.875');
  await timing.press('Enter');
  const pinned = page.locator('details select option').filter({ hasText: '•' });
  await expect(pinned).toHaveText('2 •');
  await page.getByRole('button', { name: /^Bar 1, step 1, string G,/ }).click();
  await page.keyboard.press('Control+Enter');
  await expect(pinned).toHaveText('3 •');
  await button(page, 'Undo').click();
  await expect(pinned).toHaveText('2 •');
  await button(page, 'Redo').click();
  await expect(pinned).toHaveText('3 •');
  const note = button(page, 'Bar 3, step 1, string G, fret 7');
  await note.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Bar' }).press('Enter');
  await expect(pinned).toHaveCount(0);
  const toast = page.getByRole('status').filter({ hasText: 'Deleted bar 3' });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(note).toBeVisible();
  await expect(pinned).toHaveText('3 •');
  await button(page, 'Redo').click();
  await expect(note).toHaveCount(0);
  await button(page, 'Undo').click();
  await expect(note).toBeVisible();
  await button(page, 'Done').click();
  await page.reload();
  await page.getByText(/^Bar timing/).click();
  await page.locator('details select').selectOption({ value: '2' });
  await expect(timing).toHaveValue('1.875');
  await expect(page.locator('[data-fret="7"]')).toHaveCount(1);
  errors.assertClean();
});
