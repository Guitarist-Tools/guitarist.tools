import { expect, test } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test('recover offline revisions without losing the existing library, and honor explicit resets', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } }));
    }
    if (sessionStorage.getItem('offline')) {
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, version) => {
        if (name === 'guitarist_tools_studies_v1') throw new Error('Unavailable');
        return open(name, version);
      };
    }
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const save = async (title: string) => {
    await button('New exercise').click();
    await page.getByLabel('Exercise title', { exact: true }).fill(title);
    await button('Save').first().click();
    await expect(button(title)).toBeVisible();
  };
  await gotoAppRoute(page, '#/exercises');
  await save('Before outage');
  await page.evaluate(() => sessionStorage.setItem('offline', '1'));
  await page.reload();
  await expect(button('New exercise')).toBeVisible();
  await expect(button('Before outage')).toHaveCount(0);
  await save('During outage');
  await page.evaluate(() => sessionStorage.removeItem('offline'));
  await page.reload();
  await expect(button('Before outage')).toBeVisible();
  await expect(button('During outage')).toBeVisible();

  const key = 'guitarist_tools_studies_fallback_v1';
  await expect.poll(() => page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
  await page.evaluate(k => localStorage.setItem(k, JSON.stringify({ studies: [{}], replace: true })), key);
  await page.reload();
  await expect(button('Before outage')).toBeVisible();
  await expect(button('During outage')).toBeVisible();
  await page.evaluate(k => localStorage.setItem(k, JSON.stringify({ studies: [], replace: true })), key);
  await page.reload();
  await expect(button('New exercise')).toBeVisible();
  await expect(button('Before outage')).toHaveCount(0);
  await expect(button('During outage')).toHaveCount(0);
});
