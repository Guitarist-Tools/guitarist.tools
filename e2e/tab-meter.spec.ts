import { expect, test, type Page } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

async function newTab(page: Page) {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: /New Tab/i }).first().click();
  await page.getByRole('textbox', { name: 'Tab title' }).fill('Meter Study');
  const bars = page.locator('[data-bar-staff="true"]');
  await expect(bars).toHaveCount(4);
  return {
    bars,
    meter: page.getByRole('combobox', { name: 'Measure time signature' }),
    cell: (bar: number, step: number) => page.getByRole('button', { name: new RegExp(`^Bar ${bar}, step ${step}, string E,`) }),
    track: (name: string) => page.getByRole('region', { name: 'Song tracks' }).getByRole('button', { name, exact: true }),
  };
}

test('Select All changes every track in one edit, including undo, redo and save', async ({ page }) => {
  const { bars, meter, cell, track } = await newTab(page);
  await cell(1, 13).click();
  await page.keyboard.press('5');
  await track('Add Track').click();
  await cell(4, 15).click();
  await page.keyboard.press('9');
  await page.getByRole('application').press('Control+a');
  await meter.selectOption('3/4');
  await expect(bars).toHaveCount(6);
  await expect(cell(6, 3)).toHaveAccessibleName(/fret 9/);
  await track('Guitar 1').click();
  await expect(cell(2, 1)).toHaveAccessibleName(/fret 5/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(bars).toHaveCount(4);
  await expect(cell(1, 13)).toHaveAccessibleName(/fret 5/);
  await track('Guitar 2').click();
  await expect(cell(4, 15)).toHaveAccessibleName(/fret 9/);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(cell(6, 3)).toHaveAccessibleName(/fret 9/);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(bars).toHaveCount(6);
  await expect(meter).toHaveValue('3/4');
  await expect(cell(6, 3)).toHaveAccessibleName(/fret 9/);
  await track('Guitar 1').click();
  await expect(cell(2, 1)).toHaveAccessibleName(/fret 5/);
});

test('Time targets the current bar or all bars touched by a selection', async ({ page }) => {
  const { meter, cell } = await newTab(page);
  await cell(2, 1).click();
  await meter.selectOption('6/8');
  await cell(1, 16).click();
  await expect(meter).toHaveValue('4/4');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(meter.locator('option:checked')).toHaveText('Mixed');
  await meter.selectOption('7/8');
  await cell(1, 1).click();
  await expect(meter).toHaveValue('7/8');
  await cell(2, 1).click();
  await expect(meter).toHaveValue('7/8');
  await cell(3, 1).click();
  await expect(meter).toHaveValue('4/4');
  await page.keyboard.press('Meta+a');
  await expect(meter.locator('option:checked')).toHaveText('Mixed');
});
