import { expect, test } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test('can save and reopen a progression with no fixed key', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  const open = page.getByLabel('Open sequence');
  const key = page.getByRole('combobox', { name: 'Key', exact: true });
  const tonality = page.getByRole('combobox', { name: 'Tonality' });
  const chords = page.getByRole('list', { name: 'Sequence' }).getByRole('button');
  await expect(key.locator('option:checked')).toHaveText('No fixed key');
  await open.selectOption('blank');
  await expect(key).toHaveValue('');
  await expect(tonality).toBeHidden();

  await open.selectOption('minor-ii-v');
  await expect(chords).toHaveCount(2);
  const originalShapesAndScales = await chords.allTextContents();
  await key.selectOption('');
  await key.selectOption('0');
  await expect(tonality).toHaveValue('major');
  await tonality.selectOption('minor');
  await expect(key).toHaveValue('0');
  await key.selectOption({ label: 'No fixed key' });
  await expect(tonality).toBeHidden();
  await page.getByRole('textbox', { name: 'Sequence' }).fill('Open harmony');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await open.selectOption('blank');
  await open.selectOption({ label: 'Open harmony' });
  await page.reload();
  await expect(key).toHaveValue('');
  await expect(tonality).toBeHidden();
  await expect(chords).toHaveText(originalShapesAndScales);
});

test('restores the key, tuning, chosen shape and scale on each step of a minor ii–V', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/chords');
  const steps = page.getByRole('list', { name: 'Sequence' }).getByRole('button');
  await expect(steps.first()).toContainText('1 x x 2 3 x');
  await page.getByLabel('Open sequence').selectOption('minor-ii-v');
  await expect(steps).toHaveCount(2);
  await expect(steps.first()).toContainText('G♯ Locrian ♮2');
  await expect(steps.last()).toContainText('C♯ Altered');
  await expect(page.getByText('Mode 6 of B Melodic Minor')).toBeVisible();

  await page.getByRole('combobox', { name: 'Tuning', exact: true }).selectOption('6-drop-d');
  await page.getByRole('textbox', { name: 'Sequence' }).fill('Cadence in Drop D');
  await page.getByRole('combobox', { name: 'Key', exact: true }).selectOption('1');
  const alternative = page.getByRole('group', { name: 'Choose a shape' }).locator('label').nth(1);
  const selectedShape = (await alternative.innerText()).trim();
  await alternative.click();
  await expect(steps.first()).toContainText(selectedShape);

  await steps.last().click();
  const overlay = page.getByRole('region', { name: 'Scale overlay', exact: true });
  await expect(overlay).toContainText('Mode 7 of D Melodic Minor');
  await expect(overlay.getByRole('region', { name: /C♯ Altered/ })).toBeVisible();
  await expect(overlay.locator('[title*="Chord shape"]').first()).toBeVisible();
  await overlay.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('4');
  await expect(steps.last()).toContainText('D♭ Lydian Dominant');
  await assertLayoutAndControlGeometry(page, 'Chords');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled();
  await page.reload();

  await expect(page.getByRole('textbox', { name: 'Sequence' })).toHaveValue('Cadence in Drop D');
  await expect(page.getByRole('combobox', { name: 'Tuning', exact: true })).toHaveValue('6-drop-d');
  await expect(page.getByRole('combobox', { name: 'Key', exact: true })).toHaveValue('1');
  await expect(page.getByLabel('Tonality')).toHaveValue('minor');
  await expect(steps.first()).toContainText(selectedShape);
  await expect(steps.first()).toContainText('G♯ Locrian ♮2');
  await steps.last().click();
  await expect(overlay).toContainText('D♭ Lydian Dominant');
  errors.assertClean();
});

test('keeps the chord and scale controls within a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/chords');
  await page.getByLabel('Open sequence').selectOption('minor-ii-v');
  await expect(page.getByRole('region', { name: /G♯ Locrian ♮2 with/ })).toBeVisible();
  await assertLayoutAndControlGeometry(page, 'Chords on mobile', { maxSelectHeightPx: 50 });
});

test('builds and reorders a slash chord and a polychord from the Studio sidebar', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools');
  await page.getByRole('link', { name: 'Chords', exact: true }).click();
  await page.getByLabel('Open sequence').selectOption('blank');
  const steps = page.getByRole('list', { name: 'Sequence' }).getByRole('button');
  await page.getByRole('radio', { name: 'Slash chord', exact: true }).click();
  await expect(steps.first()).toHaveAccessibleName('1. C/B♭');
  await page.getByRole('button', { name: 'Add chord' }).click();
  await page.getByRole('radio', { name: 'Polychord', exact: true }).click();
  await page.getByLabel('Upper root').selectOption('2');
  await page.getByLabel('Lower root').selectOption('0');
  await expect(steps.last()).toHaveAccessibleName('2. D over C');
  await expect(steps.last()).toContainText(/(?:\d+|x)(?: (?:\d+|x)){5}/);
  await page.getByRole('button', { name: 'Move chord earlier' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.reload();
  await expect(steps.first()).toHaveAccessibleName('1. D over C');
  await expect(steps.last()).toHaveAccessibleName('2. C/B♭');
  await steps.first().click();
  await page.getByRole('button', { name: 'Remove chord' }).click();
  await expect(steps).toHaveCount(1);
  await expect(steps.first()).toHaveAccessibleName('1. C/B♭');
});
