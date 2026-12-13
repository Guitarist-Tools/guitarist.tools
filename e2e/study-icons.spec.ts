import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function newExercise(page: Page) {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({
        version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      }));
    }
  });
  await gotoAppRoute(page, '#/exercises');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const title = page.getByLabel('Exercise title', { exact: true });
  const icon = button('Icon');
  const picker = page.getByRole('dialog', { name: 'Icon' });
  const glyph = (name: string) => page.getByRole('listitem').filter({ has: button(name) })
    .locator('.material-symbols-outlined').first();
  await button('New exercise').click();
  return { errors, button, title, icon, picker, glyph };
}

test('a template passes its icon to a new exercise which can return to automatic independently', async ({ page }) => {
  await initTheme(page, 'dark');
  const { errors, button, title, icon, picker, glyph } = await newExercise(page);
  await expect(icon).toContainText('graphic_eq');
  await page.getByRole('button', { name: 'Add module', exact: true }).click();
  await button('Chord progression').click();
  await expect(icon).toContainText('piano');
  await title.fill('My template');
  await page.getByRole('checkbox', { name: 'Save as template' }).check();
  await icon.press('Enter');
  await expect(button('Automatic')).toBeFocused();
  await expect(button('Automatic')).toHaveAttribute('aria-pressed', 'true');
  await expect(picker.getByRole('button', { name: /voicemail/i })).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(button('Waves')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(button('Intervals')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(icon).toBeFocused();
  await expect(icon).toContainText('graph_3');
  await button('Save').first().click();
  await expect(glyph('My template')).toHaveText('graph_3');

  await page.reload();
  await button('New exercise').click();
  await page.getByRole('combobox', { name: 'Template' }).selectOption({ label: 'My template' });
  await expect(icon).toContainText('graph_3');
  await title.fill('My variation');
  await button('Save').first().click();
  await expect(glyph('My variation')).toHaveText('graph_3');

  await button('My variation').click();
  await button('Edit').click();
  await icon.click();
  await expect(button('Intervals')).toHaveAttribute('aria-pressed', 'true');
  await button('Automatic').click();
  await expect(icon).toContainText('piano');
  await button('Save').first().click();
  await expect(glyph('My variation')).toHaveText('piano');
  await page.reload();
  await expect(glyph('My variation')).toHaveText('piano');
  await expect(glyph('My template')).toHaveText('graph_3');
  errors.assertClean();
});

test.describe('phone icon picker', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

  test('all choices fit and can be opened, dismissed and selected by touch', async ({ page }) => {
    await initTheme(page, 'light');
    const { errors, button, title, icon, picker, glyph } = await newExercise(page);
    await title.fill('Touch exercise');
    await icon.tap();
    await expect(picker).toBeVisible();
    const choices = picker.locator('button[aria-pressed]');
    await expect(choices).toHaveCount(13);
    expect(await choices.evaluateAll(nodes => nodes.every(node => {
      const r = node.getBoundingClientRect();
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
        && r.width >= 44 && r.height >= 44;
    }))).toBe(true);
    const audit = await new AxeBuilder({ page }).include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(audit.violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(icon).toContainText('graphic_eq');
    await icon.tap();
    await button('Motion').tap();
    await expect(icon).toContainText('motion_mode');
    await assertLayoutAndControlGeometry(page, 'Exercise icon on a narrow phone', { maxSelectHeightPx: 50 });
    await button('Save').first().tap();
    await expect(glyph('Touch exercise')).toHaveText('motion_mode');
    errors.assertClean();
  });
});
