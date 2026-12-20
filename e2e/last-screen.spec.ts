import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function relaunch(page: Page, hash = '') {
  // Leave the WebView document entirely. A hash change or reload would keep the current route.
  await page.goto('about:blank');
  await gotoAppRoute(page, hash);
}

test('native launch remembers navigation, respects links and replaces the initial history entry', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '');
  const primary = page.getByRole('navigation', { name: 'Primary', exact: true });
  const home = primary.getByRole('link', { name: 'Today' });
  await expect(home).toHaveAttribute('aria-current', 'page');
  await primary.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await relaunch(page);
  await expect(page).toHaveURL(/#\/settings$/);
  expect(await page.evaluate(() => window.history.state.idx)).toBe(0);
  await home.click();
  await expect(page).toHaveURL(/#\/$/);
  await relaunch(page);
  await expect(home).toHaveAttribute('aria-current', 'page');

  await relaunch(page, '#/tools?tool=metronome&ref=practice');
  await relaunch(page);
  await expect(page).toHaveURL(/#\/tools\?tool=metronome$/);
  await expect(page.locator('#studio-metronome').getByRole('button', { name: 'Start', exact: true })).toBeVisible();
  await relaunch(page, '#/tabs');
  await expect(page).toHaveURL(/#\/tabs$/);
  await relaunch(page, '#/');
  await expect(home).toHaveAttribute('aria-current', 'page');
  errors.assertClean();
});

test('native phone reopens the selected tool from a bare Tools screen', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' }));
  await gotoAppRoute(page, '#/tools');
  await page.getByRole('radio', { name: 'Metronome', exact: true }).click();
  await expect(page.locator('#studio-metronome')).toBeVisible();
  await relaunch(page);
  await expect(page.getByRole('radio', { name: 'Metronome', exact: true })).toBeChecked();
});

test('a plain browser launch still opens Today', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=tuner');
  await relaunch(page);
  await expect(page.getByRole('link', { name: 'Today', exact: true }).first()).toHaveAttribute('aria-current', 'page');
});
