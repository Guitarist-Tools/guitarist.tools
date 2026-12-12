import { expect, test } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => localStorage.setItem('guitarist_tools_v2_data',
    JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } })));
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');
});

test('range selection is inclusive in either direction and independent of the cursor', async ({ page }) => {
  const bar = (index: number) => page.locator('[data-bar-index="' + index + '"]');
  const selected = page.locator('[data-bar-index][aria-pressed=true]');
  await bar(4).click();
  await bar(7).click({ modifiers: ['Shift'] });
  await expect(selected).toHaveCount(4);
  await expect(page.getByLabel('bars · From')).toHaveValue('5');
  await expect(page.getByLabel('bars · To')).toHaveValue('8');
  await page.keyboard.press('Escape');
  await expect(selected).toHaveCount(0);
  await bar(2).dragTo(bar(1));
  await expect(selected).toHaveCount(2);
  await expect(bar(1)).toHaveAttribute('aria-current','true');
  await page.getByLabel('bars · To').fill('5');
  await expect(selected).toHaveCount(4);
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await expect(selected).toHaveCount(0);
  await expect(page.getByLabel('bars · From')).toHaveValue('1');
  for (const [width, height] of [[1440, 1120], [1280, 820], [390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.locator('[class*="sheet"]').first().evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.height >= Math.min(260, innerHeight * .7) && rect.width <= innerWidth
        && (rect.bottom >= innerHeight - 100 || el.scrollHeight === el.clientHeight);
    })).toBe(true);
  }
});

test.describe('touch range', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('selects across systems by tapping both endpoints', async ({ page }) => {
    await page.locator('[data-bar-index="6"]').tap();
    await page.locator('[data-bar-index="2"]').tap();
    await expect(page.locator('[data-bar-index][aria-pressed=true]')).toHaveCount(5);
    await page.reload();
    await expect(page.locator('[data-bar-index][aria-pressed=true]')).toHaveCount(0);
  });
});
