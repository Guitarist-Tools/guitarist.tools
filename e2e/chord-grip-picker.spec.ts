import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const shifted = 'x 10 12 x 11 x x';
const original = 'x 10 9 7 7 7 10';

async function openPicker(page: Page, exercise = false) {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (localStorage.getItem(key)) return;
    const tuning = { stringCount: 7, presetId: '7-bb-standard', midiNotes: [63, 58, 54, 49, 44, 39, 34] };
    const chords = [
      [null, null, 8, null, 9, 7, null], [null, null, 9, 6, null, 7, null],
      [null, null, 9, 7, null, 9, null], [10, 7, 7, 7, 9, 10, null],
    ].map((frets, i) => ({
      id: String(i), frets, overlay: null,
      spec: { rootPc: [10, 3, 8, 1][i], quality: 'major', spacing: 'spread', inversion: [0, 2, 1, 0][i] },
    }));
    localStorage.setItem(key, JSON.stringify({
      version: 2, globalRigEnabled: true, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      guitarTuning: tuning, chordSequences: [{ id: 'triads', name: 'Fourth cycle', key: null, tuning, chords }],
    }));
  });
  await gotoAppRoute(page, exercise ? '#/exercises' : '#/chords');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  if (exercise) {
    await button('New exercise').click();
    await button('Chord progression').click();
    await page.getByRole('combobox', { name: 'Saved sequences' }).selectOption('triads');
    await button('C♯ 4/4').first().click();
  } else {
    await page.getByRole('list', { name: 'Sequence' }).getByRole('listitem').nth(3).locator('button').first().click();
  }
  const open = () => button('Find a shape').click();
  await open();
  const dialog = page.getByRole('dialog', { name: /Choose a shape · 4 · C♯/ });
  await expect(dialog).toBeVisible();
  const mode = (name: string) => dialog.getByRole('radio', { name, exact: true }).click();
  return { dialog, mode, open, errors, apply: dialog.getByRole('button', { name: 'Apply', exact: true }) };
}

test('copy B♭ up three frets in Exercises and keep that exact grip after reloading', async ({ page }) => {
  const { mode, dialog, open, apply, errors } = await openPicker(page, true);
  const quick = page.getByRole('combobox', { name: 'Choose a shape' });
  await mode('Copy fingering');
  await expect(dialog.getByLabel('Copy from')).toHaveValue('0');
  await expect(dialog.locator('figcaption code')).toHaveText(['x 7 9 x 8 x x', shifted]);
  await expect(dialog).toContainText('+3');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(quick).toHaveValue(original);
  await open();
  await mode('Copy fingering');
  await apply.click();
  await expect(quick).toHaveValue(shifted);
  await page.getByLabel('Exercise title').fill('Spread fourths');
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(page.getByText('Spread fourths', { exact: true }).first()).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Spread fourths', exact: true }).click();
  for (const name of [
    'B♭ 4/4 x 7 9 x 8 x x', 'E♭/B♭ 4/4 x 7 x 6 9 x x', 'G♯/B♯ 4/4 x 9 x 7 9 x x', 'C♯ 4/4 ' + shifted,
  ]) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Chord chart' }).selectOption({ label: 'Treble staff' });
  await expect(page.getByRole('button', { name: 'Bar 4 · C♯ · C♯3 G♯3 E♯4' })).toBeVisible();
  errors.assertClean();
});

test('the sequence dropdown can change a different chord and return focus to its trigger', async ({ page }) => {
  const { dialog, errors } = await openPicker(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const menu = /Other voicings for chord 1/;
  const trigger = page.getByRole('button', { name: menu });
  await trigger.click();
  await page.getByRole('dialog', { name: menu }).getByRole('button', { name: 'Find a shape' }).click();
  const picker = page.getByRole('dialog', { name: /Choose a shape · 1 · B♭/ });
  await picker.getByRole('radio', { name: 'Enter frets' }).click();
  await picker.getByLabel(/Low to high/).fill('x 19 21 x 20 x x');
  await picker.getByRole('button', { name: 'Apply' }).click();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('list', { name: 'Sequence' })).toContainText('x 19 21 x 20 x x');
  await expect(page.locator('figure figcaption code').first()).toHaveText(original);
  errors.assertClean();
});

test('search all shapes in Chords, filter by string and range, and validate manual entry', async ({ page }) => {
  const { dialog, mode, apply, open, errors } = await openPicker(page);
  await expect(dialog.getByRole('status')).toHaveText('Shapes · 59');
  await expect(dialog.getByRole('button', { name: 'Show more' })).toBeVisible();
  await dialog.getByLabel('Search frets').fill('10 12 11');
  const option = dialog.getByRole('radio', { name: /x 10 12 x 11 x x/ });
  await expect(option).toBeVisible();
  await dialog.getByLabel('From', { exact: true }).selectOption('10');
  await dialog.getByLabel('To', { exact: true }).selectOption('12');
  await dialog.getByRole('combobox', { name: 'Notes', exact: true }).selectOption('3');
  for (const n of [1, 2, 4, 7]) await dialog.getByRole('button', { name: String(n), exact: true }).click();
  await dialog.getByLabel('Search frets').clear();
  await expect(option).toBeChecked();
  await dialog.getByRole('button', { name: '3', exact: true }).click();
  await expect(apply).toBeDisabled();
  await dialog.getByRole('button', { name: 'Reset' }).click();
  await option.check();
  await apply.click();
  await expect(page.locator('figure figcaption code').first()).toHaveText(shifted);
  await open();
  await mode('Enter frets');
  const input = dialog.getByLabel(/Low to high/);
  await expect(input).toHaveValue(shifted);
  await input.fill('x 10 12 x 11 x');
  await expect(apply).toBeDisabled();
  await expect(dialog.getByRole('status')).toContainText('7 frets');
  await input.fill('x 10 12 x 10 x x');
  await expect(apply).toBeDisabled();
  await input.fill(original);
  await expect(dialog.locator('figcaption code')).toHaveText(original);
  await apply.click();
  await expect(page.locator('figure figcaption code').first()).toHaveText(original);
  errors.assertClean();
});

test.describe('touch layout', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });
  test('browse, copy and manual entry fit on a phone with the rig enabled', async ({ page }) => {
    const { dialog, mode, apply, errors } = await openPicker(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    for (const tab of ['Browse', 'Copy fingering', 'Enter frets']) {
      await mode(tab);
      expect(await dialog.evaluate(d => [d, ...d.querySelectorAll('div')].every(el =>
        el.scrollWidth <= el.clientWidth + 1))).toBe(true);
      await expect(apply).toBeInViewport({ ratio: 1 });
      expect(await apply.evaluate(b => {
        const r = b.getBoundingClientRect();
        return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })).toBe(true);
    }
    const audit = await new AxeBuilder({ page }).include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(audit.violations).toEqual([]);
    errors.assertClean();
  });
});
