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
  await page.getByLabel('Exercise title').fill('Barline study');
  await expect(badges).toHaveCount(0);
  await expect(button('Play')).toHaveCount(0);
  await expect(page.getByLabel('Count-In · bars')).toHaveValue('0');
  await expect(page.getByRole('checkbox', { name: 'Rhythmic grid' })).not.toBeChecked();
  await button('Save').click();
  await button('Barline study').click();
  await expect(button('Play')).toHaveCount(0);
  await button('Edit').click();
  await add('Tabs');
  await expect(badges).toHaveCount(0);
  await add('Metronome');
  await expect(badges.locator('span')).toHaveText(['Tabs', 'Metronome']);
  await button('Remove · Metronome').click();
  await expect(badges).toHaveCount(0);
  await add('Metronome');
  await button('Save').first().click();
  await expect(page.getByRole('listitem').filter({ has: button('Barline study') }).getByRole('group', { name: 'Modules' })
    .locator('span')).toHaveText(['Tabs', 'Metronome']);
  await button('Barline study').click();
  await expect(badges.locator('span')).toHaveText(['Tabs', 'Metronome']);
  await page.setViewportSize({ width: 390, height: 844 });
  await assertLayoutAndControlGeometry(page, 'Barline study');
  errors.assertClean();
});
