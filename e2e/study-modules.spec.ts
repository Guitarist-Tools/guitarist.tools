import { expect, test } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test('a blank exercise is silent and module badges follow attachments in all three views', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const badges = page.getByRole('group', { name: 'Modules', exact: true });
  const add = async (name: string) => {
    await button('Add module').click();
    await button(name).click();
  };
  await gotoAppRoute(page, '#/exercises?edit=new');
  const title = '7-String Permutations - Full Neck (Continuous, 22 Frets)';
  await page.getByLabel('Exercise title').fill(title);
  await expect(badges).toHaveCount(0);
  await expect(button('Play')).toHaveCount(0);
  await expect(page.getByLabel('Count-In · bars')).toHaveValue('0');
  await expect(page.getByRole('checkbox', { name: 'Rhythmic grid' })).not.toBeChecked();
  await button('Save').click();
  await button(title).click();
  await expect(button('Play')).toHaveCount(0);
  await button('Practice metronome').click();
  await button('Play').click();
  await expect(page.locator('[data-tick][aria-current="step"]')).toHaveCount(1);
  await button('Remove · Practice metronome').click();
  await expect(button('Pause')).toHaveCount(0);
  await expect(button('Play')).toHaveCount(0);
  await button('Practice metronome').click();
  await page.reload();
  await expect(button('Practice metronome')).toBeVisible();
  await expect(button('Play')).toHaveCount(0);
  await button('Edit').click();
  await add('Metronome');
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await button('Remove · Metronome').click();
  await expect(button('Pause')).toHaveCount(0);
  await expect(button('Play')).toHaveCount(0);
  await add('Tabs');
  await expect(button('Play')).toBeVisible();
  await expect(badges).toHaveCount(0);
  await add('Metronome');
  await expect(badges.locator('span')).toHaveText(['Tabs', 'Metronome']);
  await button('Remove · Metronome').click();
  await expect(badges).toHaveCount(0);
  await add('Metronome');
  await button('Save').first().click();
  await expect(page.getByRole('listitem').filter({ has: button(title) }).getByRole('group', { name: 'Modules' })
    .locator('span')).toHaveText(['Tabs', 'Metronome']);
  await button(title).click();
  await expect(badges.locator('span')).toHaveText(['Tabs', 'Metronome']);
  await page.setViewportSize({ width: 390, height: 844 });
  await assertLayoutAndControlGeometry(page, title);
  const heading = page.getByRole('heading', { name: title, level: 1 });
  const bottom = await heading.evaluate(el => el.getBoundingClientRect().bottom);
  expect(await badges.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(bottom);
  errors.assertClean();
});
