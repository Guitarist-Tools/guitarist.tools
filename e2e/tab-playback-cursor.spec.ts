import { expect, test, type Locator } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

async function expectBarline(bar: Locator) {
  await expect(bar).toHaveCount(1);
  await expect(bar).toHaveCSS('position', 'relative');
  expect(await bar.evaluate(element => {
    const line = getComputedStyle(element, '::before');
    return [line.insetInlineStart, line.width, line.pointerEvents];
  })).toEqual(['0px', '2px', 'none']);
}

test('TAB playback cursor persists across exercises and the Tabs editor', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({
        version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      }));
    }
  });
  await gotoAppRoute(page, '#/settings');
  const mode = page.getByRole('radiogroup', { name: 'TAB playback cursor' });
  await expect(mode.getByRole('radio', { name: 'Note' })).toBeChecked();
  await mode.getByRole('radio', { name: 'Bar' }).click();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('guitarist_tools_v2_data') ?? '{}').exercisePrefs?.tabPlayer?.playbackCursor,
  )).toBe('bar');
  await page.reload();
  await expect(mode.getByRole('radio', { name: 'Bar' })).toBeChecked();

  await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');
  const toolbar = page.getByRole('toolbar', { name: 'Tab player controls' });
  const countIn = toolbar.getByRole('button', { name: /Count-In/i });
  if (await countIn.getAttribute('aria-pressed') === 'true') await countIn.click();
  await toolbar.getByRole('button', { name: 'Play', exact: true }).click();
  await expectBarline(page.locator('[data-measure-bar][data-bar-playhead]'));
  await expect(page.locator('[data-col-step][data-playhead], [data-fret-step][data-playhead]')).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.locator('[data-bar-playhead]')).toHaveCount(0);
  await expect(page.locator('[data-col-step][data-playhead]')).toHaveCount(1);

  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: /New Tab/i }).first().click();
  await page.locator('[data-bar-staff]').first().waitFor();
  await page.getByRole('button', { name: 'Play', exact: true }).first().click();
  await expectBarline(page.locator('[data-bar-staff][data-bar-playhead]'));
  await expect(page.locator('[data-play-lane][data-playhead], [data-play-note-step][data-playhead]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Pause', exact: true }).first().click();
  await expect(page.locator('[data-bar-playhead]')).toHaveCount(0);
  await expect(page.locator('[data-play-lane][data-playhead]')).toHaveCount(1);
});
