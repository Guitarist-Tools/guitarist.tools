import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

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
