import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test('collapsed labels appear after 200 ms on hover without shifting content', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.clock.install();
  await gotoAppRoute(page, '#/settings');
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  const sidebar = page.locator('aside');
  const tooltip = sidebar.getByRole('tooltip');
  const scales = sidebar.getByRole('link', { name: 'Scale Explorer' });
  await sidebar.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(sidebar.locator('[title]')).toHaveCount(0);
  const contentWidth = () => page.locator('main').evaluate((el) => el.clientWidth);
  const before = await contentWidth();

  await scales.hover();
  await page.clock.runFor(199);
  await expect(tooltip).toBeHidden();
  await page.clock.runFor(1);
  await expect(tooltip).toHaveText('Scale Explorer');
  expect(await contentWidth()).toBe(before);
  await tooltip.hover();
  await expect(tooltip).toBeVisible();
  await sidebar.getByRole('link', { name: 'Chords' }).hover();
  await page.clock.runFor(199);
  await expect(tooltip).toBeHidden();
  await page.clock.runFor(1);
  await expect(tooltip).toHaveText('Chords');
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();
  await scales.hover();
  await page.mouse.move(500, 300);
  await page.clock.runFor(500);
  await expect(tooltip).toBeHidden();
  await sidebar.getByRole('button', { name: 'Expand sidebar' }).click();
  await scales.hover();
  await page.clock.runFor(500);
  await expect(tooltip).toBeHidden();
});

test('desktop sidebar shows keyboard labels immediately and follows scrolling', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await page.clock.install();
  await page.setViewportSize({ width: 1100, height: 400 });
  await gotoAppRoute(page, '#/settings');
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  const sidebar = page.locator('aside');
  const tooltip = sidebar.getByRole('tooltip');
  await sidebar.getByRole('button', { name: 'Collapse sidebar' }).click();
  await page.mouse.move(500, 300);
  await sidebar.getByRole('button', { name: 'Expand sidebar' }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(tooltip).toContainText('Keyboard shortcuts');
  await expect(tooltip.locator('kbd')).toBeVisible();
  const settings = sidebar.getByRole('link', { name: 'Settings' });
  // WebKit can omit links from the tab order depending on system preferences.
  await settings.focus();
  await expect(tooltip).toHaveText('Settings');
  await expect(tooltip).toBeInViewport({ ratio: 1 });
  const nav = sidebar.getByRole('navigation', { name: 'Primary' });
  await nav.evaluate((el) => { el.scrollTop = 0; });
  await expect(tooltip).toBeHidden();
  await settings.scrollIntoViewIfNeeded();
  await expect(tooltip).toHaveText('Settings');
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();
  await expect(settings).toBeFocused();
});

test('collapsing the sidebar fits all 24 frets and survives navigation and reload', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.setViewportSize({ width: 901, height: 800 });
  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced' }).click();
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await nav.getByRole('link', { name: 'Scale Explorer', exact: true }).click();

  const board = page.getByRole('region', { name: /fretboard$/i });
  const fret24 = board.getByText('24', { exact: true });
  await expect(fret24).toBeAttached();
  const widthBefore = await board.evaluate((el) => el.clientWidth);
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  const expand = page.getByRole('button', { name: 'Expand sidebar' });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  expect(await board.evaluate((el) => el.clientWidth)).toBeGreaterThan(widthBefore);
  expect(await board.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  await nav.getByRole('link', { name: 'Tools', exact: true }).click();
  await page.reload();
  await expect(expand).toBeVisible();
  await expect(fret24).toBeVisible();
  expect(await board.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  const select = page.locator('main select').first();
  await select.focus();
  await page.keyboard.press('ControlOrMeta+Backslash');
  await expect(expand).toBeVisible();
  await board.focus();
  await page.keyboard.press('ControlOrMeta+Backslash');
  await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toHaveAttribute('aria-expanded', 'true');

  await page.setViewportSize({ width: 320, height: 844 });
  await expect(nav).toBeHidden();
  const mobileNav = page.getByRole('navigation', { name: 'Mobile' });
  await expect(mobileNav).toBeVisible();
  await mobileNav.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('dialog', { name: 'Studio' }).getByRole('button', { name: /Scale Explorer/i }).click();
  await expect(page.getByRole('heading', { name: 'Scale Explorer', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await board.focus();
  await page.keyboard.press('ControlOrMeta+Backslash');
  await page.setViewportSize({ width: 901, height: 800 });
  await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
});

test('sidebar shortcut buttons pass WCAG 2.1 AA with Ctrl+\\ labels on non-macOS platforms', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64', configurable: true });
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (X11; Linux x86_64)', configurable: true });
  });
  await gotoAppRoute(page, '#/tools');
  const collapseBtn = page.getByRole('button', { name: 'Collapse sidebar' });
  await expect(collapseBtn).toBeVisible();
  await expect(collapseBtn).toContainText('Ctrl+\\');

  const expandedAudit = await new AxeBuilder({ page })
    .include('aside')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(expandedAudit.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

  await collapseBtn.click();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  const collapsedAudit = await new AxeBuilder({ page })
    .include('aside')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(collapsedAudit.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
});
