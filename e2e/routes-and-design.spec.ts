import { expect, test } from '@playwright/test';
import {
  APP_ROUTES,
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('Routes, Design Consistency & Control Geometry', () => {
  for (const theme of THEMES) {
    test(`Landing page renders cleanly in ${theme} mode with zero overflow or errors`, async ({ page }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.locator('h1').first().waitFor({ state: 'visible' });
      await assertLayoutAndControlGeometry(page, `Landing (${theme})`);

      errors.assertClean();
    });

    test(`All app routes pass layout, heading, and select-height geometry checks in ${theme} mode (Desktop 1280x820)`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      for (const route of APP_ROUTES) {
        await gotoAppRoute(page, route.hash);
        await assertLayoutAndControlGeometry(page, `${route.name} (${theme} desktop)`);
      }

      errors.assertClean();
    });
  }

  test('Every Exercise drill and Tools sub-tab maintains compact single-line selects and zero overflow', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'light');
    const errors = attachErrorWatchers(page);

    // Sweep all 9 exercises in the Exercises rail
    await gotoAppRoute(page, '#/exercises');
    const railButtons = page.locator('main aside nav button');
    const count = await railButtons.count();
    expect(count).toBeGreaterThanOrEqual(9);
    for (let i = 0; i < count; i += 1) {
      const btn = railButtons.nth(i);
      const label = (await btn.textContent())?.trim() || `Exercise #${i + 1}`;
      await btn.click();
      await page.waitForTimeout(120);
      await assertLayoutAndControlGeometry(page, `Exercises -> ${label}`);
    }

    // Sweep Statistics Practice Log tab (has filter <select>)
    await gotoAppRoute(page, '#/statistics');
    const statsRadios = page.locator('header [role="radio"]');
    const statsTabCount = await statsRadios.count();
    for (let i = 0; i < statsTabCount; i += 1) {
      const tab = statsRadios.nth(i);
      const label = (await tab.textContent())?.trim() || `StatsTab #${i + 1}`;
      await tab.click();
      await page.waitForTimeout(100);
      await assertLayoutAndControlGeometry(page, `Statistics -> ${label}`);
    }

    // Sweep all 3 Tools sub-tabs (CAGED, Metronome, Chromatic Tuner)
    await gotoAppRoute(page, '#/tools');
    const toolTabs = page.locator('header [role="radio"]');
    const toolCount = await toolTabs.count();
    expect(toolCount).toBe(3);
    for (let i = 0; i < toolCount; i += 1) {
      const tab = toolTabs.nth(i);
      const label = (await tab.textContent())?.trim() || `Tool #${i + 1}`;
      await tab.click();
      await page.waitForTimeout(100);
      await assertLayoutAndControlGeometry(page, `Tools -> ${label}`);
    }

    errors.assertClean();
  });

  test('Mobile viewport (390x844) renders core routes with zero horizontal overflow or select bloat', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.locator('h1').first().waitFor({ state: 'visible' });
    await assertLayoutAndControlGeometry(page, 'Landing (mobile)', { maxSelectHeightPx: 50 });

    for (const route of [
      APP_ROUTES[0], // Today
      APP_ROUTES[1], // Exercises
      APP_ROUTES[3], // Tabs
      APP_ROUTES[4], // Statistics
      APP_ROUTES[7], // Tools
      APP_ROUTES[8], // Settings
    ]) {
      await gotoAppRoute(page, route.hash);
      await assertLayoutAndControlGeometry(page, `${route.name} (mobile)`, { maxSelectHeightPx: 50 });
    }

    errors.assertClean();
  });
});
