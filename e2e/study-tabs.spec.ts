import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } }));
    }
  });
});

test('compare picked and legato bars at reading size without scrolling sideways', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-articulation');
  const picked = page.getByRole('button', { name: /^Bar 1 · Alternate picking/ });
  const slurred = page.getByRole('button', { name: /^Bar 2 · Hammer-ons and pull-offs/ });
  await expect(slurred).toHaveAttribute('data-end', 'true');
  await expect(picked.locator('svg path')).toHaveCount(0);
  await expect(slurred.locator('svg text')).toHaveText(['H','H','P','H','P','P']);
  await expect(slurred.locator('[data-fret]')).toHaveText(['5','7','8','7','5','8','7','5']);
  await expect(page.getByText(/Scroll sideways/)).toHaveCount(0);
  for (const width of [1703, 1100, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => slurred.evaluate(el => {
      const rects = (query: string) => [...el.querySelectorAll(query)].map(n => n.getBoundingClientRect());
      const frets = rects('[data-fret]');
      const arcs = rects('svg path');
      // A resize can move this bar to a new row between lookup and evaluation.
      const sheet = el.closest('[class*="sheet"]');
      if (!sheet) return false;
      return sheet.scrollWidth === sheet.clientWidth && frets.every(f => f.height >= 16)
        && arcs.length === 6 && arcs.every(a => frets.every(f =>
          a.right <= f.left || a.left >= f.right || a.top >= f.bottom || a.bottom <= f.top));
    })).toBe(true);
  }
  const fingers = page.getByRole('checkbox', { name: 'Fingering', exact: true });
  await expect(fingers).toBeChecked();
  await expect(slurred.locator('[class*="fingers"] span')).toHaveCount(8);
  await fingers.uncheck();
  await expect(slurred.locator('[class*="fingers"] span')).toHaveCount(0);
  await expect(slurred.locator('[data-fret]')).toHaveCount(8);
  errors.assertClean();
});

test('Space plays and pauses the tab in both the editor and reading view', async ({ page }) => {
  await gotoAppRoute(page, '#/tabs');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('New Tab').first().click();
  await page.getByRole('button', { name: /^Bar 1, step 1, string G,/ }).click();
  await page.keyboard.press('7');
  await expect(page.getByRole('application', { name: /tablature editor/ })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(button('Pause')).toBeVisible();
  await page.getByRole('main').press('Space');
  await expect(button('Play')).toBeVisible();

  await button('Reading view').click();
  await expect(button('Edit tab')).toBeVisible();
  await expect(button('Play')).toBeVisible();
  await page.getByRole('main').press('Space');
  await expect(button('Pause')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await expect(button('Stop')).toBeVisible();
});

test('read a tab on a phone and return to the current draft', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAppRoute(page, '#/tabs');
  await expect(page.getByText(/Metal Gallops|Thrash Gallop|Blues & Leads/)).toHaveCount(0);
  await page.getByRole('button', { name: 'New Tab' }).first().click();
  const title = page.getByRole('textbox', { name: 'Tab title' });
  await title.fill('Reading practice');
  await page.getByRole('button', { name: 'Reading view' }).click();
  await expect(page.getByRole('heading', { name: 'Reading practice' })).toBeVisible();
  const third = page.getByRole('button', { name: /^Bar 3 ·/ });
  await third.click();
  await expect(third).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('spinbutton', { name: 'Bars · From', exact: true })).toHaveValue('3');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Edit tab' }).click();
  await expect(title).toHaveValue('Reading practice');
  errors.assertClean();
});

test('author TAB in a study and reopen the IndexedDB revision after reload', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises?edit=new');
  await page.getByRole('textbox', { name: 'Exercise title' }).fill('New passage');
  await page.getByRole('button', { name: 'Tabs', exact: true }).click();
  await page.getByRole('button', { name: 'Edit tab', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit tab' });
  await dialog.getByRole('button', { name: /^Bar 1, step 1, string G,/ }).click();
  await page.keyboard.press('7');
  await dialog.getByRole('button', { name: 'Apply update' }).click();
  await expect(page.getByRole('button', { name: /^Bar 1/ })).toContainText('7');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const exercise = page.getByRole('button', { name: 'New passage', exact: true });
  await expect(exercise).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).studies)).toBeUndefined();
  await page.reload();
  await exercise.click();
  await expect(page.getByRole('button', { name: /^Bar 1/ })).toContainText('7');
  errors.assertClean();
});

test('keep the selected bars pinned until an updated source is previewed and applied', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await gotoAppRoute(page, '#/tabs');
  await button('New Tab').first().click();
  await page.getByRole('textbox', { name: 'Tab title' }).fill('Saved part');
  const edit = async (fret: string) => {
    await page.getByRole('button', { name: /^Bar 2, step 1, string G,/ }).click();
    await page.keyboard.press(fret);
    await button('Save').click();
    await expect(button('Save')).toHaveCount(0);
  };
  await edit('3');
  const original = page.url();
  await gotoAppRoute(page, '#/exercises?edit=new');
  await page.getByRole('textbox', { name: 'Exercise title' }).fill('Excerpt');
  await button('Tabs').click();
  await page.getByRole('combobox', { name: 'My Tabs' }).selectOption({ label: 'Saved part' });
  await page.getByRole('spinbutton', { name: 'From', exact: true }).fill('2');
  await page.getByRole('spinbutton', { name: 'To', exact: true }).fill('3');
  await button('Use these bars').click();
  const excerpt = page.getByRole('button', { name: /^Bar 2 ·/ });
  await expect(excerpt).toContainText('3');
  await expect(page.getByRole('button', { name: /^Bar 4 ·/ })).toHaveCount(0);
  await button('Save').click();
  await expect(button('Excerpt')).toBeVisible();

  await page.goto(original);
  await edit('7');
  await gotoAppRoute(page, '#/exercises');
  await button('Excerpt').click();
  await expect(excerpt).toContainText('3');
  await button('Edit').click();
  await expect(page.getByText('The source has changed.')).toBeVisible();
  await button('Update from source').click();
  const dialog = page.getByRole('dialog', { name: 'Update from source' });
  await expect(dialog.getByRole('button', { name: /^Bar 2 ·/ })).toContainText('7');
  await button('Apply update').click();
  await expect(excerpt).toContainText('7');
  errors.assertClean();
});

test('import all 17 bars of an ASCII tab and play the last bar', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises?edit=new');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('textbox', { name: 'Exercise title' }).fill('Long passage');
  await button('Tabs').click();
  await button('Import Tab').click();
  const modal = page.getByRole('dialog', { name: 'Import Tab' });
  await modal.getByText('Paste ASCII').click();
  const ascii = [...'eBGDAE'].map(s => s + '|' + (s === 'G' ? '5---7---|' : '--------|').repeat(17)).join('\n');
  await modal.getByRole('textbox', { name: /ASCII tablature/ }).fill(ascii);
  await modal.getByRole('textbox', { name: /Tab name/ }).fill('17 bars');
  await button('Import and edit').click();
  await expect(page.getByRole('spinbutton', { name: 'To', exact: true })).toHaveValue('17');
  await button('Use these bars').click();
  await button('Save').click();
  await button('Long passage').click();
  const last = page.getByRole('button', { name: /^Bar 17 ·/ });
  await last.click();
  await expect(last).toHaveAttribute('aria-current', 'true');
  await button('Play').click();
  await expect(last.locator('mark')).toBeVisible();
  await button('Stop').click();
  errors.assertClean();
});

test('a blank TAB follows a grouped 17/16 arrangement through editing and playback', async ({page}) => {
  await gotoAppRoute(page, '#/exercises?edit=new');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('Exercise title').fill('Seventeen');
  await page.locator('summary').filter({ hasText: 'Arrangement' }).click();
  await page.getByLabel('Bar 1 · Numerator').selectOption('17');
  await page.getByLabel('Bar 1 · Denominator').selectOption('16');
  await page.locator('summary').filter({ hasText: 'Accent groups' }).click();
  await page.getByLabel('Bar 1 · Accent groups', { exact: true }).fill('4+4+4+5');
  await button('Tabs').click();
  await button('Edit tab').click();
  const dialog = page.getByRole('dialog', { name: 'Edit tab' });
  await expect(dialog.getByLabel('Measure time signature')).toHaveValue('17/16');
  await dialog.getByRole('button', {name: /^Bar 1, step 17, string G,/}).click();
  await page.keyboard.press('3');
  await button('Apply update').click();
  await button('Save').click();
  await button('Seventeen').click();
  await button('Play').click();
  await expect(page.getByText('4+4+4+5')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Bar 1 · 17\/16/ })).toContainText('3');
  await button('Stop').click();
});

test('removing and restoring Tabs clears a rejected string-count change', async ({ page }) => {
  await gotoAppRoute(page, '#/exercises?edit=new');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.locator('summary').filter({ hasText: 'Instrument and fretboard' }).click();
  const seven = page.getByRole('radio', { name: '7 strings' });
  await seven.click();
  await button('Tabs').click();
  await button('Edit tab').click();
  const editor = page.getByRole('dialog', { name: 'Edit tab' });
  await editor.getByRole('button', { name: /^Bar 1, step 1, string / }).last().click();
  await page.keyboard.press('7');
  await editor.getByRole('button', { name: 'Apply update' }).click();
  await page.getByRole('radio', { name: '6 strings' }).click();
  const warning = page.getByRole('alert').filter({ hasText: 'This TAB needs more strings' });
  await expect(warning).toBeVisible();
  await expect(seven).toBeChecked();
  await button('Remove · Tabs').click();
  await expect(warning).toHaveCount(0);
  await button('Undo').click();
  await expect(warning).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Bar 1 ·/ })).toContainText('7');
});
