import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openScore(page: Page) {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
  });
  await gotoAppRoute(page, '#/tabs');
  await button(page, 'New Tab').first().click();
  await page.getByRole('textbox', { name: 'Tab title' }).fill('Etude');
}

test('make several exercises from reading view, remembering only the last saved folder', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openScore(page);
  await page.getByRole('button', { name: /^Bar 2, step 1, string G,/ }).click();
  await page.keyboard.press('7');
  await button(page, 'Save').click();
  await expect(button(page, 'Save')).toHaveCount(0);
  await button(page, 'Reading view').click();
  // Drag across bars 2–3 on TabSheetView to select loop range.
  const bar2 = page.locator('[data-measure-bar="1"]');
  const bar3 = page.locator('[data-measure-bar="2"]');
  await bar2.dragTo(bar3);
  const create = button(page, 'Create exercise');
  const dialog = page.getByRole('dialog', { name: 'Create exercise' });
  const location = dialog.getByRole('combobox', { name: 'Location' });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await create.click();
  await expect(dialog.getByLabel('Exercise title')).toHaveValue('Etude · Bars 2–3');
  const dialogAxe = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(dialogAxe.violations).toEqual([]);
  await dialog.getByLabel('Exercise title').fill('Middle section');
  await button(page, 'Create folder').click();
  const folder = page.getByRole('dialog', { name: 'Create folder' });
  await folder.getByLabel('Folder name').fill('Etudes');
  await folder.getByRole('button', { name: 'Save' }).click();
  await expect(location.locator('option:checked')).toHaveText('Etudes');
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(create).toBeFocused();
  await expect(page.locator('[data-loop-handle="start"]')).toBeVisible();
  await page.reload();
  await create.click();
  await expect(location.locator('option:checked')).toHaveText('Etudes');
  await location.selectOption({ label: 'Unfiled' });
  await page.keyboard.press('Escape');
  await create.click();
  await expect(location.locator('option:checked')).toHaveText('Etudes');
  await location.selectOption({ label: 'Unfiled' });
  await save.click();
  await expect(dialog).toHaveCount(0);
  await create.click();
  await expect(location.locator('option:checked')).toHaveText('Unfiled');
  await page.keyboard.press('Escape');
  await gotoAppRoute(page, '#/exercises');
  await page.getByRole('complementary', { name: 'Filters' }).getByRole('button', { name: /^Etudes\s*1$/ }).click();
  await button(page, 'Middle section').click();
  await expect(page.locator('[data-measure-bar]')).toHaveCount(2);
  await expect(page.locator('[data-measure-bar="0"] [data-fret]')).toHaveText(['7']);
  await button(page, 'Edit').click();
  await expect(button(page, 'Update from source')).toBeVisible();
  await expect(page.getByText('The source has changed.')).toHaveCount(0);
  errors.assertClean();
});

test('a partial editor selection leaves the unsaved score intact', async ({ page }) => {
  await openScore(page);
  const cell = (step: number) => page.getByRole('button', { name: new RegExp(`^Bar 2, step ${step}, string G,`) });
  await cell(1).click();
  await page.keyboard.press('3');
  await cell(5).click();
  await page.keyboard.press('7');
  await cell(5).click();
  await page.keyboard.press('Shift+ArrowRight');
  await button(page, 'Create exercise').click();
  const dialog = page.getByRole('dialog', { name: 'Create exercise' });
  await expect(dialog.getByLabel('Exercise title')).toHaveValue('Etude · Bar 2');
  await expect(dialog.getByText(/independent copy/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(cell(1)).toHaveAccessibleName(/fret 3/);
  await expect(button(page, 'Save')).toBeVisible();
  await button(page, 'Save').click();
  await gotoAppRoute(page, '#/exercises');
  await button(page, 'Etude · Bar 2').click();
  await expect(page.locator('[data-fret]')).toHaveText(['7']);
  await button(page, 'Edit').click();
  await expect(button(page, 'Update from source')).toHaveCount(0);
});

test.describe('portrait touch', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });
  test('the creation action and dialog fit above the navigation', async ({ page }) => {
    await openScore(page);
    await button(page, 'Controls').tap();
    await page.getByRole('tab', { name: 'More' }).tap();
    const create = button(page, 'Create exercise');
    await expect(create).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    const panel = page.getByRole('tabpanel').filter({ has: create });
    await panel.evaluate(el => { el.scrollTop = el.scrollHeight; });
    const last = panel.getByRole('button').last();
    await expect.poll(() => last.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
      return rect.bottom < nav.top && el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    await create.tap();
    const dialog = page.getByRole('dialog', { name: 'Create exercise' });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Save' }).tap();
    await expect(dialog).toHaveCount(0);
  });
});
