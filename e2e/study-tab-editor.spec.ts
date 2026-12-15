import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { bg } from '../src/i18n/locales/bg';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page, hasTouch }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(globalRigEnabled => {
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      globalRigEnabled,
    }));
  }, Boolean(hasTouch));
});

test('choose repeated section labels by bar range, refine the excerpt and preview a replacement', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await gotoAppRoute(page, '#/tabs');
  await button('New Tab').first().click();
  await page.getByRole('textbox', { name: 'Tab title' }).fill('Two verses');
  // Leave the first bar unlabeled and end with a one-bar section.
  for (const bar of [1, 2, 4]) {
    await page.getByRole('button', { name: new RegExp(`^Bar ${bar}, step 1, string G,`) }).click();
    await page.keyboard.press('Shift+M');
    const label = page.getByRole('textbox', { name: `Bar ${bar} label` });
    await label.fill(bar === 1 ? '' : 'Verse');
    await label.press('Enter');
  }
  await button('Save').click();
  await expect(button('Save')).toHaveCount(0);
  await gotoAppRoute(page, '#/exercises?edit=new');
  await button('Tabs').click();
  await page.getByRole('combobox', { name: 'My Tabs' }).selectOption({ label: 'Two verses' });
  const section = page.getByRole('combobox', { name: 'Section', exact: true });
  const from = page.getByRole('spinbutton', { name: 'From', exact: true });
  const to = page.getByRole('spinbutton', { name: 'To', exact: true });
  await expect(section.locator('option')).toHaveText(['All bars', 'Verse · Bars 2–3', 'Verse · Bar 4']);
  const sectionAxe = await new AxeBuilder({ page })
    .include('#main-content')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(sectionAxe.violations).toEqual([]);
  await section.selectOption({ label: 'Verse · Bars 2–3' });
  await expect(from).toHaveValue('2');
  await expect(to).toHaveValue('3');
  await from.fill('1');
  await expect(section.locator('option:checked')).toHaveText('Custom range');
  await section.selectOption({ label: 'All bars' });
  await expect(from).toHaveValue('1');
  await expect(to).toHaveValue('4');
  await section.selectOption({ label: 'Verse · Bars 2–3' });
  await button('Use these bars').click();
  await expect(page.getByRole('button', { name: /^Bar 2 ·/ })).toBeVisible();
  await section.selectOption({ label: 'Verse · Bar 4' });
  await button('Update from source').click();
  const preview = page.getByRole('dialog', { name: 'Update from source' });
  await expect(preview.getByRole('button', { name: /^Bar 4 ·/ })).toBeVisible();
  await preview.getByRole('button', { name: 'Apply update' }).click();
  await expect(page.getByRole('button', { name: /^Bar 2 ·/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Bar 4 ·/ })).toBeVisible();
  errors.assertClean();
});

test('maximize and restore without losing the draft or keyboard focus', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await gotoAppRoute(page, '#/exercises?edit=study-guitar-meshuggah');
  await page.getByRole('button', { name: 'Edit tab', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit tab' });
  const canvas = dialog.getByRole('application');
  await expect(canvas).toBeVisible();
  const firstRow = () => canvas.locator('[data-bar-staff]').evaluateAll(staves =>
    staves.filter(staff => staff.getBoundingClientRect().top === staves[0]!.getBoundingClientRect().top).length);
  await expect.poll(firstRow).toBe(2);
  const normal = await dialog.boundingBox();
  const cell = dialog.getByRole('button', { name: /^Bar 1, step 1, string G,/ });
  await cell.click();
  await page.keyboard.press('7');
  const maximize = dialog.getByRole('button', { name: 'Maximize editor' });
  const restore = dialog.getByRole('button', { name: 'Restore size' });
  await maximize.press('Enter');
  await expect(restore).toBeFocused();
  await expect(dialog).toHaveCSS('width', '1600px');
  await expect(dialog).toHaveCSS('height', '1000px');
  await expect.poll(firstRow).toBeGreaterThan(2);
  await expect.poll(() => canvas.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  const maximizedAxe = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(maximizedAxe.violations).toEqual([]);
  await restore.press('Enter');
  await expect(maximize).toBeFocused();
  await expect.poll(() => dialog.boundingBox()).toEqual(normal);
  await expect.poll(firstRow).toBe(2);
  await expect(cell).toContainText('7');
  await maximize.press('Enter');
  await expect(dialog).toHaveCSS('width', '1600px');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(maximize).toBeVisible();
  await expect.poll(() => dialog.boundingBox()).toEqual(normal);
  await expect(cell).toContainText('7');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  errors.assertClean();
});

test.describe('touch editing', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

  test('the translated header and rig picker fit narrow screens at 200% text size', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 694 });
    await page.addInitScript(() => localStorage.setItem('gt_language', 'bg'));
    await gotoAppRoute(page, '#/exercises?edit=study-guitar-articulation');
    await page.getByRole('button', { name: bg['ui.editTab'], exact: true }).tap();
    const dialog = page.getByRole('dialog', { name: bg['ui.editTab'] });
    const heading = dialog.getByRole('heading', { name: bg['ui.editTab'] });
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    for (const name of [bg['studyTab.maximize'], bg['studyTab.restore']]) {
      await expect.poll(() => heading.evaluate(el => {
        const header = el.parentElement!;
        return el.clientWidth >= 100 && header.scrollWidth === header.clientWidth && header.clientHeight < 210;
      })).toBe(true);
      await dialog.getByRole('button', { name }).tap();
    }
    await page.setViewportSize({ width: 700, height: 900 });
    const body = dialog.getByRole('region', { name: bg['ui.editTab'] });
    const picker = body.getByRole('combobox', { name: bg['rig.pickerSelectGuitarAria'] });
    await expect(picker).toBeVisible();
    await expect.poll(() => body.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await dialog.getByRole('button', { name: bg['studyTab.maximize'] }).tap();
    await expect.poll(() => body.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  });

  test('the last row and Apply update remain reachable above bottom navigation', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/exercises?edit=study-guitar-meshuggah');
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
      document.documentElement.style.setProperty('--android-safe-bottom', '34px');
    });
    await page.getByRole('button', { name: 'Edit tab', exact: true }).tap();
    const dialog = page.getByRole('dialog', { name: 'Edit tab' });
    await expect.poll(() => dialog.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(59);
    await dialog.getByRole('button', { name: 'Maximize editor' }).tap();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    // Wait for the phone layout before using the editor's scroll height.
    await expect(dialog.locator('[data-system-index]')).toHaveCount(8);
    await dialog.getByRole('region', { name: 'Edit tab' }).evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(page.locator('nav[data-mobile-nav="true"]')).toBeVisible();
    const last = dialog.locator('[data-bar-staff]').last().locator('button[aria-label*="fret"]').last();
    const apply = dialog.getByRole('button', { name: 'Apply update' });
    for (const control of [last, apply]) {
      await expect.poll(() => control.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
        const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return rect.bottom < nav.top && el.contains(target);
      })).toBe(true);
    }
    await apply.tap();
    await expect(dialog).toBeHidden();
    errors.assertClean();
  });
});
