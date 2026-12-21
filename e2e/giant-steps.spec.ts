import { expect, test } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

for (const [width, height] of [[1280, 820], [390, 844], [844, 390]] as const) {
  test(`Giant Steps follows the current and upcoming spread voicings at ${width} × ${height}`, async ({ page }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width, height });
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
    await gotoAppRoute(page, '#/exercises?tab=study-guitar-giant-steps');

    const chart = page.getByRole('group', { name: 'Chord chart' });
    const changes = chart.getByRole('button');
    await expect(changes).toHaveCount(26);
    await expect(changes.first()).toHaveAccessibleName(/Bmaj7 · 7 6 4 x x 6 · Bar 1/);
    await expect(changes.last()).toHaveAccessibleName(/Bar 16/);
    if (height > 500) {
      await expect(changes.first().locator('[data-start-fret]')).toBeVisible();
      await expect(changes.first().locator('[data-fret-label]')).toHaveText(['7', '6', '4', 'x', 'x', '6']);
    } else {
      await expect(changes.first().getByText('7 6 4 x x 6')).toBeVisible();
    }
    await assertLayoutAndControlGeometry(page, 'Spread voicings');
    await changes.nth(23).click();
    await expect(changes.nth(23)).toHaveAttribute('aria-pressed', 'true');

    if (width <= 640 && height > 500) {
      await page.getByRole('button', { name: 'Controls', exact: true }).click();
      await page.getByLabel('Tempo (BPM) · 1/4').fill('400');
      await page.getByRole('button', { name: 'Hide', exact: true }).click();
    } else {
      await page.getByLabel('Tempo (BPM) · 1/4').fill('400');
    }
    const main = page.getByRole('main');
    const top = await main.evaluate(node => node.scrollTop);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(changes.first()).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => chart.evaluate(node => {
      const active = node.querySelector('[aria-pressed=true]');
      const next = active?.nextElementSibling;
      if (!active || !next || !node.scrollLeft || Array.from(node.children).indexOf(active) < 3) return false;
      const bounds = node.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= window.innerHeight &&
        active.getBoundingClientRect().left >= bounds.left - 1 && next.getBoundingClientRect().right <= bounds.right + 1;
    })).toBe(true);
    expect(await main.evaluate(node => node.scrollTop)).toBe(top);
    const stop = page.getByRole('button', { name: 'Stop', exact: true });
    await expect(stop).toBeInViewport();
    await stop.click();
    await expect(changes).toHaveCount(26);
    errors.assertClean();
  });
}
