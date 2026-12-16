import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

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

test('a section can stay on beat one or move with its notes in a continuous meter change', async ({ page }) => {
  const { meter, cell } = await newTab(page);
  await cell(1, 15).click();
  await page.keyboard.press('5');
  await cell(2, 1).click();
  await page.keyboard.press('7');
  await page.keyboard.press('Shift+m');
  const label = page.getByRole('textbox', { name: 'Bar 2 label' });
  await label.fill('Bridge');
  await label.press('Enter');
  await page.getByRole('application').press('Control+a');

  const choice = page.getByRole('dialog', { name: 'Change to 7/4 · Bars 1–4' });
  await meter.focus();
  await meter.selectOption('7/4');
  await expect(choice.getByRole('radiogroup', { name: 'Change to 7/4 · Bars 1–4' })).toBeVisible();
  await expect(choice.getByRole('radio', { name: 'Keep sections' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(choice).toBeHidden();
  await expect(meter).toHaveValue('4/4');
  await expect(meter).toBeFocused();

  await meter.selectOption('7/4');
  await choice.getByRole('button', { name: 'Cancel' }).click();
  await expect(meter).toHaveValue('4/4');
  await expect(cell(2, 1)).toHaveAccessibleName(/fret 7/);

  await meter.selectOption('7/4');
  await choice.getByRole('button', { name: 'Apply' }).click();
  await expect(cell(1, 17)).toHaveAccessibleName(/rest/);
  await expect(cell(2, 1)).toHaveAccessibleName(/fret 7/);
  await page.getByRole('application').press('Control+z');

  await meter.selectOption('7/4');
  const continuous = choice.getByRole('radio', { name: 'Continuous' });
  await continuous.check();
  await continuous.press('Enter');
  await expect(choice).toBeHidden();
  await expect(cell(1, 15)).toHaveAccessibleName(/fret 5/);
  await expect(cell(1, 17)).toHaveAccessibleName(/fret 7/);
  await expect(page.locator('svg text').filter({ hasText: 'Bridge' })).toBeVisible();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(meter).toHaveValue('7/4');
  await expect(cell(1, 17)).toHaveAccessibleName(/fret 7/);
  await expect(page.locator('svg text').filter({ hasText: 'Bridge' })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`MeterSectionDialog passes WCAG 2.1 AA in ${theme} theme`, async ({ page }) => {
    await initTheme(page, theme);
    const { meter, cell } = await newTab(page);
    await cell(2, 1).click();
    await page.keyboard.press('Shift+m');
    const label = page.getByRole('textbox', { name: 'Bar 2 label' });
    await label.fill('Bridge');
    await label.press('Enter');
    await page.getByRole('application').press('Control+a');

    await meter.selectOption('7/4');
    const choice = page.getByRole('dialog', { name: 'Change to 7/4 · Bars 1–4' });
    await expect(choice).toBeVisible();

    const audit = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(audit.violations).toEqual([]);
  });
}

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
  await page.getByRole('application').press('Control+a');
  await expect(meter.locator('option:checked')).toHaveText('Mixed');
});

test('Discard clears multi-track undo/redo history so discarded edits cannot be resurrected', async ({ page }) => {
  const { bars, meter, cell, track } = await newTab(page);
  await cell(1, 1).click();
  await page.keyboard.press('5');
  await track('Add Track').click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

  await cell(4, 15).click();
  await page.keyboard.press('9');
  await page.getByRole('application').press('Control+a');
  await meter.selectOption('3/4');
  await expect(bars).toHaveCount(6);
  const undoBtn = page.getByRole('button', { name: 'Undo', exact: true });
  const redoBtn = page.getByRole('button', { name: 'Redo', exact: true });
  await expect(undoBtn).toHaveAttribute('aria-disabled', 'false');

  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(bars).toHaveCount(4);
  await expect(meter).toHaveValue('4/4');
  await expect(undoBtn).toHaveAttribute('aria-disabled', 'true');
  await expect(redoBtn).toHaveAttribute('aria-disabled', 'true');

  await page.getByRole('application').press('Control+z');
  await expect(bars).toHaveCount(4);
  await page.getByRole('application').press('Control+y');
  await expect(bars).toHaveCount(4);
});

test('Mobile viewport TimeSignatureSelect inside MobileTabPlaybackPanel rebars and reflows notes cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: /New Tab/i }).first().click();

  const bars = page.locator('[data-bar-staff="true"]');
  await expect(bars).toHaveCount(4);
  const cell = (bar: number, step: number) =>
    page.getByRole('button', { name: new RegExp(`^Bar ${bar}, step ${step}, string E,`) });

  // Author a note at Bar 1 step 13 (past a 3/4 barline) so changing to 3/4 must reflow it to Bar 2 step 1
  await cell(1, 13).click();
  await page.keyboard.press('5');
  await expect(cell(1, 13)).toHaveAccessibleName(/fret 5/);

  // Open MobileTabPlaybackPanel via Controls in MobileTabToolbar (Playback opens by default)
  await page.getByRole('button', { name: /Controls/i }).click();
  const meter = page.getByRole('combobox', { name: 'Measure time signature' });
  await expect(meter).toBeVisible();
  await expect(meter).toHaveValue('4/4');

  await meter.selectOption('3/4');
  await expect(meter).toHaveValue('3/4');
  await expect(bars).toHaveCount(5);
  await expect(cell(2, 1)).toHaveAccessibleName(/fret 5/);
});

test('Shows meterConflict toast on disconnected outgoing tie and Bar Arranger reflows with success toast', async ({ page }) => {
  const { bars, meter, cell } = await newTab(page);

  // Create a valid barline tie: Bar 1 step 15 (1/8 note -> ends at barline) tied to Bar 2 step 1
  await cell(1, 15).click();
  await page.keyboard.press('5');
  await cell(2, 1).click();
  await page.keyboard.press('5');
  await page.keyboard.press('l');

  // Changing only Bar 1 to 3/4 would disconnect the outgoing tie -> danger toast & bars unchanged
  await cell(1, 1).click();
  await meter.selectOption('3/4');
  await expect(
    page.getByText('Check for conflicting rhythms, ties, or track time signatures before changing the time signature. Nothing changed.'),
  ).toBeVisible();
  await expect(bars).toHaveCount(4);
  await expect(meter).toHaveValue('4/4');

  // Clear the tie, change Bar 2 to 6/8, then run Bar Arranger from Command Palette to reflow cleanly
  await cell(2, 1).click();
  await page.keyboard.press('l');
  await meter.selectOption('6/8');
  await expect(meter).toHaveValue('6/8');

  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page.getByRole('button', { name: /Bar Arranger/i }).click();
  await expect(page.getByText('Reflowed notes across barlines cleanly')).toBeVisible();
  await expect(meter).toHaveValue('4/4');
});
