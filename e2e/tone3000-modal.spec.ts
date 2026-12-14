import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork, type ThemeMode } from './helpers';

const MOCK_NAM_TONES = [
  {
    id: 501,
    title: '5150 III Blue Channel — Studio Crunch',
    description:
      'Captured direct from a 5150 III 50W Blue Channel at edge-of-breakup through a custom load box with calibrated input gain. Ideal for tight modern rock rhythms and articulate lead work.',
    gear: 'amp',
    format: 'nam',
    license: 'CC-BY-4.0',
    user: { username: 'studio_capturer', display_name: 'Studio Capturer' },
    makes: ['EVH', 'Mesa'],
    tags: ['metal', 'crunch', 'tight'],
    a2_models_count: 1,
    downloads_count: 14_320,
    favorites_count: 842,
    is_favorite: false,
  },
  {
    id: 502,
    title: 'Twin Reverb 1965 Full Rig (2x12 Jensen)',
    description: 'Warm sparkling clean full rig capture ready to play without an external cabinet IR.',
    gear: 'amp-cab',
    format: 'nam',
    license: 'MIT',
    user: { username: 'clean_tones', display_name: 'Clean Tones' },
    makes: ['Fender'],
    tags: ['clean', 'jazz'],
    a2_models_count: 0,
    downloads_count: 3_210,
    favorites_count: 195,
    is_favorite: true,
  },
];

const MOCK_IR_TONES = [
  {
    id: 601,
    title: 'Mesa 4x12 V30 SM57 Off-Axis IR',
    description: 'Tight studio 4x12 impulse response captured with an SM57.',
    gear: 'cab',
    format: 'ir',
    license: 'MIT',
    user: { username: 'cab_lab', display_name: 'Cab Lab' },
    makes: ['Mesa'],
    tags: ['v30', 'metal'],
    a2_models_count: 0,
    downloads_count: 5_400,
    favorites_count: 310,
    is_favorite: false,
  },
];

const MOCK_MODELS: Record<number, Array<Record<string, unknown>>> = {
  501: [
    {
      id: 9001,
      name: 'Blue Ch Gain 5 (Standard)',
      size: 'standard',
      model_url: 'https://www.tone3000.com/dl/model-9001.nam',
      architecture_version: '2',
    },
    {
      id: 9002,
      name: 'Blue Ch Boosted (Feather)',
      size: 'feather',
      model_url: 'https://www.tone3000.com/dl/model-9002.nam',
      architecture_version: '1',
    },
  ],
  502: [
    {
      id: 9003,
      name: 'Twin Clean Full Rig',
      size: 'standard',
      model_url: 'https://www.tone3000.com/dl/model-9003.nam',
      architecture_version: '1',
    },
  ],
  601: [
    {
      id: 9101,
      name: 'V30 SM57 48kHz.wav',
      size: '48k',
      model_url: 'https://www.tone3000.com/dl/ir-9101.wav',
      architecture_version: null,
    },
  ],
};

const REAL_NAM_JSON = fs.readFileSync(
  path.resolve(process.cwd(), 'public/nam/models/5153.nam'),
  'utf8',
);
const REAL_IR_WAV = fs.readFileSync(
  path.resolve(process.cwd(), 'public/nam/irs/mesa.wav'),
);

async function installMockTone3000Api(
  page: Page,
  opts: { signedIn: boolean; failFirstFeed?: boolean },
) {
  if (opts.signedIn) {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'gt_t3k_web_tokens',
        JSON.stringify({
          access_token: 'mock-access-token',
          refresh_token: 'mock-refresh-token',
          expires_at: Date.now() + 3_600_000,
        }),
      );
    });
  }

  let shouldFailFeed = Boolean(opts.failFirstFeed);
  await page.route('https://www.tone3000.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/user') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ username: 'tone_player', display_name: 'Tone Player' }),
      });
      return;
    }
    if (
      url.pathname === '/api/v1/tones/search' ||
      url.pathname === '/api/v1/tones/trending' ||
      url.pathname === '/api/v1/tones/latest' ||
      url.pathname === '/api/v1/tones/favorited' ||
      url.pathname === '/api/v1/tones/downloaded'
    ) {
      if (shouldFailFeed) {
        shouldFailFeed = false;
        await route.fulfill({ status: 503, body: 'Temporary upstream outage' });
        return;
      }
      const fmt = url.searchParams.get('format') ?? 'nam';
      const q = (url.searchParams.get('query') ?? '').toLowerCase();
      const a2Only = url.searchParams.get('architecture') === '2';
      const pool = fmt === 'ir' ? MOCK_IR_TONES : MOCK_NAM_TONES;
      const filtered = pool.filter((t) => {
        if (a2Only && t.a2_models_count === 0) return false;
        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          t.tags.some((tag) => tag.toLowerCase().includes(q)) ||
          t.makes.some((make) => make.toLowerCase().includes(q))
        );
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: filtered, page: 1, total_pages: 1, total: filtered.length }),
      });
      return;
    }
    if (url.pathname === '/api/v1/models') {
      const toneId = Number(url.searchParams.get('tone_id') ?? '0');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: MOCK_MODELS[toneId] ?? [] }),
      });
      return;
    }
    if (/^\/api\/v1\/tones\/\d+\/favorite$/.test(url.pathname)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
      return;
    }
    if (url.pathname.startsWith('/dl/model-')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: REAL_NAM_JSON,
      });
      return;
    }
    if (url.pathname.startsWith('/dl/ir-')) {
      await route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        body: REAL_IR_WAV,
      });
      return;
    }
    await route.fulfill({ status: 404, body: 'Not found' });
  });
}

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('TONE3000 Library Modal — Design System, Workflows & WCAG AA', () => {
  test('Signed-out onboarding hides dead tabs, accepts desktop "auto" redirect URI, and guards secret keys', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    // Strictly one consolidated TONE3000 trigger button exists in the Rig Builder preset bar
    await expect(page.getByRole('button', { name: /TONE3000/i })).toHaveCount(1);
    await page.getByRole('button', { name: /Browse TONE3000 library/i }).click();

    const dialog = page.locator('dialog[open]').first();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Connect to TONE3000' })).toBeVisible();
    await expect(dialog.getByRole('tablist')).toHaveCount(0);

    // Reveal advanced OAuth settings and verify secret-key guard
    await dialog.getByRole('button', { name: /Advanced OAuth Settings/i }).click();
    const pubInput = dialog.getByLabel('Publishable Key');
    const redirectInput = dialog.getByLabel('Redirect URI');
    await pubInput.fill('t3k_cs_secret_should_be_blocked');
    await expect(pubInput).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByRole('button', { name: 'Save Settings' })).toBeDisabled();

    // Valid publishable key + desktop "auto" redirect URI must save cleanly
    await pubInput.fill('t3k_pub_valid_demo_key');
    await redirectInput.fill('auto');
    await dialog.getByRole('button', { name: 'Save Settings' }).click();
    await expect(pubInput).toBeHidden();

    const axe = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

    errors.assertClean();
  });

  test('Handles feed errors with Retry recovery, favorite toggle, tabs, filters, and audition Revert', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installMockTone3000Api(page, { signedIn: true, failFirstFeed: true });
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    // Strictly one consolidated TONE3000 trigger button exists in the Rig Builder preset bar
    await expect(page.getByRole('button', { name: /TONE3000/i })).toHaveCount(1);
    await page.getByRole('button', { name: /Browse TONE3000 library/i }).click();

    const dialog = page.locator('dialog[open]').first();
    await expect(dialog.getByRole('alert')).toContainText('503');
    await dialog.getByRole('button', { name: 'Retry' }).click();
    await expect(dialog.getByRole('heading', { name: '5150 III Blue Channel — Studio Crunch' })).toBeVisible();

    // Favorite toggle hits PUT /api/v1/tones/501/favorite
    const favBtn = dialog.getByRole('button', { name: 'Favorite', exact: true });
    await favBtn.click();
    await expect(dialog.getByRole('button', { name: 'Favorited', exact: true })).toHaveAttribute('aria-pressed', 'true');

    // NAM A2 Only switch filters out non-A2 tones
    const a2Switch = dialog.getByRole('switch', { name: /NAM A2 Only/i });
    await a2Switch.click();
    await expect(a2Switch).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByText('Twin Reverb 1965 Full Rig')).toHaveCount(0);
    await a2Switch.click();

    // Simultaneous Full-Rig NAM + Cab IR audition -> Revert restores pre-audition rig cleanly
    await dialog.getByRole('button', { name: /Twin Reverb 1965 Full Rig/i }).click();
    const twinRow = dialog.getByRole('listitem').filter({ hasText: 'Twin Clean Full Rig' });
    await twinRow.getByRole('button', { name: 'Audition' }).click();
    await expect(dialog.getByText(/Auditioning Live: Twin Reverb/i)).toBeVisible();

    await dialog.getByRole('radio', { name: 'Cab IR', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Mesa 4x12 V30 SM57 Off-Axis IR' })).toBeVisible();
    const irRow = dialog.getByRole('listitem').filter({ hasText: 'V30 SM57 48kHz.wav' });
    await irRow.getByRole('button', { name: 'Audition' }).click();
    await expect(dialog.getByText(/Twin Clean Full Rig \+ Mesa 4x12/i)).toBeVisible();

    await dialog.getByRole('button', { name: 'Revert' }).first().click();
    await expect(dialog.getByText(/Auditioning Live:/i)).toHaveCount(0);

    // Roving keyboard navigation across tabs
    const searchTab = dialog.getByRole('tab', { name: 'Search' });
    await searchTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('tab', { name: 'Trending' })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('heading', { name: '5150 III Blue Channel — Studio Crunch' })).toBeVisible();

    // Closing modal and selecting a stompbox pedal keeps the top-level TONE3000 button visible
    await dialog.getByRole('button', { name: /Close/i }).first().click();
    await expect(dialog).toBeHidden();
    await page.getByLabel(/Tube Screamer .* click to configure/i).first().click();
    await expect(page.getByRole('button', { name: /TONE3000/i })).toHaveCount(1);
    await page.getByRole('button', { name: /Browse TONE3000 library/i }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'NAM', exact: true })).toHaveAttribute('aria-checked', 'true');

    expect(errors.pageErrors).toEqual([]);
    const unexpectedConsoleErrors = errors.consoleErrors.filter(
      (msg) => !msg.includes('status of 503'),
    );
    expect(unexpectedConsoleErrors).toEqual([]);
  });

  for (const theme of THEMES) {
    test(`Signed-in browse, tag filter, live audition, save-to-rig, and WCAG AA (${theme})`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await page.addInitScript(() => {
        let startedSources = 0;
        const origStart = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args: Parameters<AudioBufferSourceNode['start']>) {
          startedSources += 1;
          (window as unknown as { __t3kAuditionStarts: number }).__t3kAuditionStarts = startedSources;
          return origStart.apply(this, args);
        };
        (window as unknown as { __t3kAuditionStarts: number }).__t3kAuditionStarts = 0;
      });
      await installMockTone3000Api(page, { signedIn: true });
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/rig-builder');
      await expect(page.getByRole('button', { name: /TONE3000/i })).toHaveCount(1);
      await page.getByRole('button', { name: /Browse TONE3000 library/i }).click();

      const dialog = page.locator('dialog[open]').first();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('@tone_player')).toBeVisible();
      await expect(dialog.getByRole('heading', { name: '5150 III Blue Channel — Studio Crunch' })).toBeVisible();
      await expect(dialog.getByText('Blue Ch Gain 5 (Standard)')).toBeVisible();

      // Audition live and verify banner, real Web Audio playback scheduling, and replay controls
      const firstModel = dialog.getByRole('listitem').filter({ hasText: 'Blue Ch Gain 5 (Standard)' });
      await firstModel.getByRole('button', { name: 'Audition' }).click();
      await expect(dialog.getByText(/Auditioning Live: 5150 III Blue Channel/i)).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Play clean chord preview' })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Play riff preview' })).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => (window as unknown as { __t3kAuditionStarts: number }).__t3kAuditionStarts),
        )
        .toBeGreaterThan(0);

      // Replay chord preview right from the Live Audition banner
      const startsBeforeChord = await page.evaluate(
        () => (window as unknown as { __t3kAuditionStarts: number }).__t3kAuditionStarts,
      );
      await dialog.getByRole('button', { name: 'Play clean chord preview' }).click();
      await expect
        .poll(() =>
          page.evaluate(() => (window as unknown as { __t3kAuditionStarts: number }).__t3kAuditionStarts),
        )
        .toBeGreaterThan(startsBeforeChord);

      // Save permanently from the live audition banner -> becomes Active on Rig
      await dialog.getByRole('button', { name: 'Save to Rig' }).click();
      await expect(firstModel.getByText('Active on Rig')).toBeVisible();
      await expect(firstModel.getByRole('button', { name: 'Loaded' })).toBeVisible();

      // Click a tag chip to filter results cleanly
      await dialog.getByRole('button', { name: '#metal' }).click();
      await expect(dialog.getByRole('searchbox', { name: 'Search TONE3000' })).toHaveValue('metal');

      // WCAG 2.1 AA audit on open modal
      const axe = await new AxeBuilder({ page })
        .include('dialog[open]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'),
      ).toEqual([]);

      errors.assertClean();
    });
  }

  test('Mobile Portrait (393x852): 1-tap T3K entry, collapsible filters, Master->Detail drill-down, sticky audition dock, and WCAG AA', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    });
    const page = await context.newPage();
    try {
      await stubExternalNetwork(page);
      await installMockTone3000Api(page, { signedIn: true });
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/rig-builder');
      // 1-tap T3K trigger button in phone preset bar
      const t3kBtn = page.getByRole('button', { name: /Browse TONE3000 library/i });
      await expect(t3kBtn).toBeVisible();
      await t3kBtn.click();

      const dialog = page.locator('dialog[open]').first();
      await expect(dialog).toBeVisible();

      // Compact account menu & collapsed Filters drawer keep results above the fold
      await expect(dialog.getByRole('button', { name: /TONE3000 account actions/i })).toBeVisible();
      const filtersBtn = dialog.getByRole('button', { name: /Filters/i });
      await expect(filtersBtn).toBeVisible();
      await expect(filtersBtn).toHaveAttribute('aria-expanded', 'false');

      // Expand filters -> toggle NAM A2 Only -> verify active count badge updates
      await filtersBtn.click();
      await expect(filtersBtn).toHaveAttribute('aria-expanded', 'true');
      await dialog.getByRole('switch', { name: /NAM A2 Only/i }).click();
      await expect(dialog.getByText('Twin Reverb 1965 Full Rig')).toHaveCount(0);
      await filtersBtn.click();

      // Tap tone card -> drills into Detail pane with pinned top Back bar (no top gap on scroll)
      await dialog.getByRole('button', { name: /5150 III Blue Channel/i }).click();
      const backBtn = dialog.getByRole('button', { name: 'Results' });
      await expect(backBtn).toBeVisible();
      await expect(dialog.getByRole('heading', { name: '5150 III Blue Channel — Studio Crunch' })).toBeVisible();

      const rightPane = dialog.locator('[data-t3k-right-pane="true"]');
      const backBar = dialog.locator('[data-t3k-mobile-back-bar="true"]');
      const detailScroll = dialog.locator('[data-t3k-detail-scroll="true"]');
      await detailScroll.evaluate((el) => {
        el.scrollTop = 180;
      });
      const [paneBox, backBarBox, scrollBox] = await Promise.all([
        rightPane.boundingBox(),
        backBar.boundingBox(),
        detailScroll.boundingBox(),
      ]);
      expect(paneBox).not.toBeNull();
      expect(backBarBox).not.toBeNull();
      expect(scrollBox).not.toBeNull();
      // Back bar sits flush at top of rightPane (zero peeking gap above Results)
      expect(Math.abs(backBarBox!.y - paneBox!.y)).toBeLessThanOrEqual(2);
      // Scroll viewport begins strictly below the pinned Back bar
      expect(scrollBox!.y).toBeGreaterThanOrEqual(backBarBox!.y + backBarBox!.height - 1);

      // Stacked mobile model card must stay compact (no 176px flex-basis vertical void)
      const firstModel = dialog.getByRole('listitem').filter({ hasText: 'Blue Ch Gain 5 (Standard)' });
      const firstModelBox = await firstModel.boundingBox();
      expect(firstModelBox).not.toBeNull();
      expect(firstModelBox!.height).toBeLessThan(170);

      // Audition model -> sticky Live Audition dock visible & hit-testable above mobile nav
      await firstModel.getByRole('button', { name: 'Audition' }).click();
      const saveToRigBtn = dialog.getByRole('button', { name: 'Save to Rig' });
      await expect(saveToRigBtn).toBeVisible();

      // Navigate back to Master list -> sticky Live Audition dock stays visible
      await backBtn.click();
      await expect(dialog.getByRole('button', { name: /5150 III Blue Channel/i })).toBeVisible();
      await expect(saveToRigBtn).toBeVisible();

      // Account menu opens cleanly with Pick in Browser / OAuth settings / Sign Out
      await dialog.getByRole('button', { name: /TONE3000 account actions/i }).click();
      await expect(dialog.getByRole('menuitem', { name: 'Pick in Browser' })).toBeVisible();
      await expect(dialog.getByRole('menuitem', { name: 'Sign Out' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();

      // WCAG 2.1 AA audit on mobile portrait modal
      const axe = await new AxeBuilder({ page })
        .include('dialog[open]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'),
      ).toEqual([]);

      errors.assertClean();
    } finally {
      await context.close();
    }
  });

  test('Mobile Landscape (852x393): compact 2-column split with side-by-side list and detail', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 852, height: 393 },
      hasTouch: true,
      isMobile: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    });
    const page = await context.newPage();
    try {
      await stubExternalNetwork(page);
      await installMockTone3000Api(page, { signedIn: true });
      await initTheme(page, 'light');
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/rig-builder');
      await page.getByRole('button', { name: /Browse TONE3000 library/i }).click();

      const dialog = page.locator('dialog[open]').first();
      await expect(dialog).toBeVisible();
      // Both tone list and selected tone detail are visible simultaneously side-by-side
      const toneBtn = dialog.getByRole('button', { name: /5150 III Blue Channel/i });
      const detailHeading = dialog.getByRole('heading', { name: '5150 III Blue Channel — Studio Crunch' });
      await expect(toneBtn).toBeVisible();
      await expect(detailHeading).toBeVisible();

      const [listBox, detailBox, rightPaneBox, firstModelBox] = await Promise.all([
        toneBtn.boundingBox(),
        detailHeading.boundingBox(),
        dialog.locator('[data-t3k-right-pane="true"]').boundingBox(),
        dialog.getByRole('listitem').filter({ hasText: 'Blue Ch Gain 5 (Standard)' }).boundingBox(),
      ]);
      expect(listBox).not.toBeNull();
      expect(detailBox).not.toBeNull();
      expect(rightPaneBox).not.toBeNull();
      expect(firstModelBox).not.toBeNull();
      expect(detailBox!.x).toBeGreaterThan(listBox!.x + listBox!.width - 10);
      // Unified single-row landscape toolbar leaves > 55% of viewport height for split panes
      expect(rightPaneBox!.height).toBeGreaterThan(210);
      // Single-row landscape model card remains compact
      expect(firstModelBox!.height).toBeLessThan(110);

      // Filters toggle expands and collapses filter drawer cleanly in landscape
      const filtersBtn = dialog.getByRole('button', { name: /Filters/i });
      await expect(filtersBtn).toHaveAttribute('aria-expanded', 'false');
      await filtersBtn.click();
      await expect(filtersBtn).toHaveAttribute('aria-expanded', 'true');
      await expect(dialog.getByRole('switch', { name: /NAM A2 Only/i })).toBeVisible();
      await filtersBtn.click();
      await expect(filtersBtn).toHaveAttribute('aria-expanded', 'false');

      // WCAG 2.1 AA audit on landscape modal
      const axe = await new AxeBuilder({ page })
        .include('dialog[open]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'),
      ).toEqual([]);

      errors.assertClean();
    } finally {
      await context.close();
    }
  });
});
