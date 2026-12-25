import { expect, test } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

test.describe('Batch 3 Audit Regressions (AUD-010..AUD-015)', () => {
  test('AUD-010: Route navigation resets window.scrollY to 0 so destination <h1> is visible at top', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.evaluate(() => window.scrollTo({ top: 700, behavior: 'instant' }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);

    await page.getByRole('link', { name: 'Statistics' }).first().click();
    await expect(page).toHaveURL(/#\/statistics/);
    await expect(page.getByRole('heading', { level: 1, name: 'Statistics' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    const h1Box = await page.getByRole('heading', { level: 1, name: 'Statistics' }).boundingBox();
    expect(h1Box).not.toBeNull();
    expect(h1Box!.y).toBeGreaterThanOrEqual(0);
    expect(h1Box!.y).toBeLessThan(150);

    errors.assertClean();
  });

  test('AUD-011: Phone landscape nav keeps exactly 1 aria-current="page" on /tools and /tools?tool=tuner, and Web Studio sheet badges AI Jam Desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 852, height: 393 });
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await page.addInitScript(() => {
      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({ version: 2, experimentalAiJam: true }),
      );
    });

    // 1. On #/tools -> exactly 1 aria-current="page" (Tools)
    await gotoAppRoute(page, '#/tools');
    const toolsNavState = await page.evaluate(() => {
      const nav = document.querySelector('nav[data-mobile-nav="true"]');
      const currentLinks = Array.from(nav?.querySelectorAll('[aria-current="page"]') ?? []);
      return {
        count: currentLinks.length,
        labels: currentLinks.map((el) => el.textContent?.trim()),
      };
    });
    expect(toolsNavState.count).toBe(1);
    expect(toolsNavState.labels[0]).toContain('Tools');

    // 2. On #/tools?tool=tuner -> exactly 1 aria-current="page" (Tuner)
    await gotoAppRoute(page, '#/tools?tool=tuner');
    const tunerNavState = await page.evaluate(() => {
      const nav = document.querySelector('nav[data-mobile-nav="true"]');
      const currentLinks = Array.from(nav?.querySelectorAll('[aria-current="page"]') ?? []);
      const highlighted = Array.from(nav?.querySelectorAll('[class*="mobileLinkActive"]') ?? []);
      return {
        currentCount: currentLinks.length,
        currentLabels: currentLinks.map((el) => el.textContent?.trim()),
        highlightedCount: highlighted.length,
        highlightedLabels: highlighted.map((el) => el.textContent?.trim()),
      };
    });
    expect(tunerNavState.currentCount).toBe(1);
    expect(tunerNavState.currentLabels[0]).toContain('Tuner');
    expect(tunerNavState.highlightedCount).toBe(1);
    expect(tunerNavState.highlightedLabels[0]).toContain('Tuner');

    // 3. Web Mobile Studio sheet shows Desktop badge for AI Jam
    await page.setViewportSize({ width: 393, height: 852 });
    await gotoAppRoute(page, '#/');
    await page.locator('nav[data-mobile-nav="true"]').getByRole('button', { name: 'Studio' }).click();
    const sheet = page.locator('dialog[open]');
    await expect(sheet).toBeVisible();
    const aiJamBtn = sheet.getByRole('button', { name: /AI Jam/i });
    await expect(aiJamBtn).toBeVisible();
    await expect(aiJamBtn).toContainText('Desktop');

    errors.assertClean();
  });

  test('AUD-013 & AUD-014: Phone landscape keeps Workouts canvas static and caps safe-top inside modals without breaking portrait notch clearance', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 852, height: 393 });
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    const injectInsets = () =>
      page.evaluate(() => {
        const s = document.documentElement.style;
        s.setProperty('--android-safe-top', '59px');
        s.setProperty('--android-safe-bottom', '34px');
        s.setProperty('--android-safe-left', '59px');
        s.setProperty('--android-safe-right', '59px');
      });

    // AUD-013: Workouts canvasCard stays position: static and Browse Library modal opens cleanly on phone landscape
    await gotoAppRoute(page, '#/workouts');
    await injectInsets();
    const canvasCard = page.locator('[class*="canvasCard"]').first();
    await expect(canvasCard).toBeVisible();
    await expect(canvasCard).toHaveCSS('position', 'static');

    const canvasTopBefore = (await canvasCard.boundingBox())!.y;
    await page.evaluate(() => window.scrollTo({ top: 260, behavior: 'instant' }));
    const canvasTopAfter = (await canvasCard.boundingBox())!.y;
    expect(canvasTopAfter).toBeLessThan(canvasTopBefore);

    await page.getByRole('button', { name: /Browse Library/i }).first().click();
    const libDialog = page.getByRole('dialog', { name: /Add exercises, tabs, and songs/i });
    await expect(libDialog).toBeVisible();
    await expect(libDialog.getByRole('searchbox').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(libDialog).toBeHidden();

    // AUD-014: Phone landscape RigPresetCatalogModal uses capped --landscape-safe-top instead of losing 59px
    await gotoAppRoute(page, '#/rig-builder');
    await injectInsets();
    await page.getByRole('button', { name: 'Preset actions' }).click();
    const sheet = page.locator('dialog[open]').last();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: /Catalog/i }).click();

    const catalogDialog = page.getByRole('dialog', { name: /Rig Preset Catalog/i });
    await expect(catalogDialog).toBeVisible();
    const catalogBox = await catalogDialog.boundingBox();
    expect(catalogBox).not.toBeNull();
    // 94dvb of 393 = 369px; minus <=20px (1.25rem) landscape safe-top and 34px safe-bottom -> ~315px (>> 276px if uncapped)
    expect(catalogBox!.height).toBeGreaterThanOrEqual(310);
    await page.keyboard.press('Escape');

    // Verify portrait still preserves full 59px --safe-top clearance in header
    await page.setViewportSize({ width: 393, height: 852 });
    const portraitHeaderPadTop = await page
      .locator('header[class*="mobileHeader"]')
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).paddingTop));
    expect(portraitHeaderPadTop).toBeGreaterThanOrEqual(59);

    errors.assertClean();
  });

  test('AUD-015: Statistics overview grids align-items: start prevents Practice Insights empty stretch void and keeps mobile tidy', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/statistics');

    const metrics = await page.evaluate(() => {
      const chartsGrid = document.querySelector('[class*="chartsGrid"]');
      const balanceTitle = Array.from(document.querySelectorAll('h2')).find((h) =>
        h.textContent?.includes('Skill & Practice Balance'),
      );
      const insightsTitle = Array.from(document.querySelectorAll('h2')).find((h) =>
        h.textContent?.includes('Practice Insights'),
      );
      const balanceCard = balanceTitle?.closest('section');
      const insightsCard = insightsTitle?.closest('section');
      const breakdownGrid = balanceCard?.parentElement;
      return {
        chartsAlign: chartsGrid ? getComputedStyle(chartsGrid).alignItems : '',
        breakdownAlign: breakdownGrid ? getComputedStyle(breakdownGrid).alignItems : '',
        balanceHeight: balanceCard?.getBoundingClientRect().height ?? 0,
        insightsHeight: insightsCard?.getBoundingClientRect().height ?? 0,
      };
    });

    expect(metrics.chartsAlign).toBe('start');
    expect(metrics.breakdownAlign).toBe('start');
    expect(metrics.balanceHeight).toBeGreaterThan(250);
    expect(metrics.insightsHeight).toBeGreaterThan(80);
    expect(metrics.insightsHeight).toBeLessThan(metrics.balanceHeight * 0.65);

    // Check mobile portrait overflow & touch target sizing
    await page.setViewportSize({ width: 393, height: 852 });
    const mobileStats = await page.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tabHeight: document.querySelector('[role="tab"]')?.getBoundingClientRect().height ?? 0,
    }));
    expect(mobileStats.overflowX).toBeLessThanOrEqual(0);
    expect(mobileStats.tabHeight).toBeGreaterThanOrEqual(36);

    errors.assertClean();
  });

  test('AUD-011: Desktop Tauri mode does not show Desktop badge in Studio sheet', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await page.addInitScript(() => {
      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({ version: 2, experimentalAiJam: true }),
      );
    });

    await gotoAppRoute(page, '#/');
    await page.locator('nav[data-mobile-nav="true"]').getByRole('button', { name: 'Studio' }).click();
    const sheet = page.locator('dialog[open]');
    await expect(sheet).toBeVisible();
    const aiJamBtn = sheet.getByRole('button', { name: /AI Jam/i });
    await expect(aiJamBtn).toBeVisible();
    await expect(aiJamBtn).not.toContainText('Desktop');

    errors.assertClean();
  });
});
