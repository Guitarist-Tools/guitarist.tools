import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function duplicate(page: Page, title: string, copy: string) {
  await page.getByRole('button', { name: `More actions · ${title}`, exact: true }).click();
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Exercise title').fill(copy);
  return dialog;
}

test('a bass study keeps its own scale, position and fingering after reload', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAppRoute(page, '#/exercises?instrument=bass');
  const dialog = await duplicate(page, 'Bass Berklee Positions', 'Intro phrase');
  await dialog.getByRole('combobox', { name: 'Root', exact: true }).selectOption('2');
  await dialog.getByRole('combobox', { name: 'Scale', exact: true }).selectOption('dorian');
  await dialog.getByRole('button', { name: /^Pos 2 / }).click();
  await dialog.getByRole('button', { name: 'Fingering', exact: true }).click();
  await dialog.getByLabel('Highlight guide tones').uncheck();
  await dialog.getByLabel('Loop').uncheck();
  await assertLayoutAndControlGeometry(page, 'Bass exercise editor');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Intro phrase', exact: true }).click();
  const root = page.getByRole('combobox', { name: 'Root', exact: true });
  await expect(root).toHaveValue('2');
  await expect(page.getByRole('combobox', { name: 'Scale', exact: true })).toHaveValue('dorian');
  await expect(page.getByRole('button', { name: /^Pos 2 / })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Fingering', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Highlight guide tones')).not.toBeChecked();
  await expect(page.getByLabel('Loop', { exact: true })).not.toBeChecked();
  await assertLayoutAndControlGeometry(page, 'Bass exercise practice');
  await page.getByRole('button', { name: 'Change exercise' }).click();
  await dialog.getByRole('button', { name: 'Bass Berklee Positions', exact: true }).click();
  await expect(root).toHaveValue('4');
  await expect(page.getByRole('button', { name: 'All Positions' })).toHaveAttribute('aria-pressed', 'true');
  errors.assertClean();
});

test('manual tempo logs and remembered tempo stay with each gallop copy', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');
  const dialog = await duplicate(page, 'Gallop & Rhythm Sync', 'Verse rhythm');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Verse rhythm', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Tempo (BPM)' });
  await expect(slider).toHaveValue('135');
  await slider.press('ArrowRight');
  await page.getByRole('button', { name: 'Log 136', exact: true }).click();
  const best = page.getByText('PB 136 BPM', { exact: true });
  await expect(best).toBeVisible();
  await page.getByRole('button', { name: 'Change exercise' }).click();
  await dialog.getByRole('button', { name: 'Gallop & Rhythm Sync', exact: true }).click();
  await expect(slider).toHaveValue('135');
  await expect(best).toHaveCount(0);
  await page.getByRole('button', { name: 'Change exercise' }).click();
  await dialog.getByRole('button', { name: 'Verse rhythm', exact: true }).click();
  await expect(slider).toHaveValue('136');
  await expect(best).toBeVisible();

  await gotoAppRoute(page, '#/statistics');
  await page.getByRole('tab', { name: 'Workouts & BPM' }).click();
  const record = page.getByRole('listitem').filter({ hasText: 'Verse rhythm' });
  await expect(record).toContainText('PB 136 BPM');
  errors.assertClean();
});
