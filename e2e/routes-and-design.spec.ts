import { expect, test, type Page } from '@playwright/test';
import { en, type TranslationKey } from '../src/i18n/locales/en';
import { de } from '../src/i18n/locales/de';
import { installDesktopHarness } from './desktop-harness';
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

const subtitles: Record<(typeof APP_ROUTES)[number]['name'], TranslationKey> = {
  Today: 'today.subtitle',
  Exercises: 'exercises.library.subtitle',
  Builder: 'builder.subtitle',
  Tabs: 'tabs.subtitle',
  Statistics: 'stats.subtitle',
  'Rig Builder': 'rig.subtitle',
  Songs: 'songs.webSubtitle',
  'AI Jam': 'jam.subtitle',
  Tools: 'tools.subtitle',
  Settings: 'settings.subtitle',
  'Scale Explorer': 'tools.scaleExplorerSub',
  Chords: 'chords.subtitle',
};

async function assertPageHeader(page: Page, subtitle: string) {
  const header = page.locator('main header').filter({ has: page.locator('h1') });
  const description = header.locator(':scope > p');
  // Wait for this route's content before measuring a lazy-loaded page.
  await expect(description).toHaveText(subtitle);
  await expect(description).toBeVisible();
  await expect(header.getByRole('heading', { level: 1 })).toBeVisible();
  const issues = await header.evaluate((root) => {
    const failures: string[] = [];
    const bounds = root.getBoundingClientRect();
    for (const element of root.querySelectorAll('h1, :scope > p')) {
      const rect = element.getBoundingClientRect();
      if (rect.height < 12 || rect.width < 12 || rect.bottom > bounds.bottom + 1 ||
          rect.top < bounds.top - 1 || element.scrollHeight > element.clientHeight + 1) {
        failures.push(`Clipped ${element.tagName}: ${element.textContent}`);
      }
      if (element.matches('p') && rect.width < bounds.width - 2) {
        failures.push(`Subtitle uses ${rect.width}px of ${bounds.width}px`);
      }
    }
    return failures;
  });
  expect(issues).toEqual([]);
}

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
        await assertPageHeader(page, en[subtitles[route.name]]);
        await assertLayoutAndControlGeometry(page, `${route.name} (${theme} desktop)`);
      }

      errors.assertClean();
    });
  }

  test('Every Exercise drill and Tools panel maintains compact single-line selects and zero overflow', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'light');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/exercises');
    const rows = page.locator('main button[id^="exercise-"]');
    await expect(rows).toHaveCount(9);
    for (const row of await rows.all()) {
      const label = await row.innerText();
      await row.click();
      await expect(page.locator('main h1')).toHaveText(label);
      await assertLayoutAndControlGeometry(page, `Exercises -> ${label}`);
      await page.getByRole('button', { name: 'Library', exact: true }).click();
      await expect(row).toBeFocused();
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

    await gotoAppRoute(page, '#/tools');
    const panels = page.locator('main header button[aria-pressed]');
    await expect(panels).toHaveCount(3);
    for (const panel of await panels.all()) {
      if (await panel.getAttribute('aria-pressed') === 'false') await panel.click();
      await expect(panel).toHaveAttribute('aria-pressed', 'true');
      await assertLayoutAndControlGeometry(page, `Tools with ${await panel.innerText()}`);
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

    for (const route of APP_ROUTES) {
      await gotoAppRoute(page, route.hash);
      await assertPageHeader(page, en[subtitles[route.name]]);
      await assertLayoutAndControlGeometry(page, `${route.name} (mobile)`, { maxSelectHeightPx: 50 });
    }

    errors.assertClean();
  });
});

for (const hasTouch of [false, true]) {
  test.describe(hasTouch ? 'Touch controls' : 'Desktop controls', () => {
    test.use({ hasTouch, viewport: { width: 1280, height: 820 } });

    test('Settings aligns selects, segmented controls and buttons at the same density', async ({ page }) => {
      await stubExternalNetwork(page);
      await gotoAppRoute(page, '#/settings');
      const height = hasTouch ? '44px' : '32px';
      await expect(page.getByRole('combobox', { name: 'Display language' })).toHaveCSS('height', height);
      await expect(page.getByRole('radio', { name: 'Guitar', exact: true })).toHaveCSS('height', height);
      await expect(page.getByRole('button', { name: 'Check now' })).toHaveCSS('height', height);
      await expect(page.getByRole('button', { name: 'Raise string 6 by a semitone' }))
        .toHaveCSS('height', hasTouch ? '44px' : '28px');
    });
  });
}

test.describe('Touch layouts', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('the full-screen exercise picker switches drills by touch', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/exercises');
    await page.getByRole('button', { name: 'Gallop & Rhythm Sync', exact: true }).tap();
    await page.getByRole('button', { name: 'Change exercise' }).tap();
    const picker = page.getByRole('dialog');
    await expect(picker).toHaveCSS('width', '390px');
    await expect(picker).toHaveCSS('height', '844px');
    await picker.getByRole('button', { name: 'Bend Intonation' }).tap();
    await expect(page.locator('main h1')).toHaveText(en['exercises.tab.bending']);
    await expect(picker).toHaveCount(0);
  });

  for (const [width, height] of [[390, 844], [844, 390], [768, 1024]] as const) {
    test(`German headers fit at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await stubExternalNetwork(page);
      await page.addInitScript(() => localStorage.setItem('gt_language', 'de'));
      for (const route of APP_ROUTES) {
        await gotoAppRoute(page, route.hash);
        await assertPageHeader(page, de[subtitles[route.name]]);
        await assertLayoutAndControlGeometry(page, route.name, { maxSelectHeightPx: 50 });
      }
    });
  }

  test('native mobile Songs describes synced playback', async ({ page }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' }));
    await gotoAppRoute(page, '#/track-extraction');
    await assertPageHeader(page, en['songs.mobileSubtitle']);
  });
});

test('desktop Songs keeps navigation and upload actions separate from descriptions', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/track-extraction');
  await assertPageHeader(page, en['songs.subtitle']);
  await page.getByRole('button', { name: en['songs.addSong'], exact: true }).click();
  await assertPageHeader(page, en['songs.addSubtitle']);
  await page.getByRole('button', { name: en['songs.backToLibrary'] }).click();
  await assertPageHeader(page, en['songs.subtitle']);
});

test('AI Jam keeps a visible header after enabling it on the web', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/jam');
  await page.getByRole('button', { name: en['jam.experimentalEnableBtn'] }).click();
  await expect(page.getByRole('heading', { name: en['jam.webGateTitle'] })).toBeVisible();
  await assertPageHeader(page, en['jam.subtitle']);
});

test('Session Runner sanitizes non-integer ?step= query parameter without crashing (AUD-037)', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'dark');
  const errors = attachErrorWatchers(page);

  await gotoAppRoute(page, '#/session/daily?step=0.5');
  await expect(page.getByTestId('session-header')).toBeVisible();
  await expect(page.locator('main h1').first()).toBeVisible();

  await gotoAppRoute(page, '#/session/daily?step=NaN');
  await expect(page.getByTestId('session-header')).toBeVisible();

  errors.assertClean();
});
