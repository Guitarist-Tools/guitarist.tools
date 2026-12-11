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

const VALID_NAM_JSON = JSON.stringify({
  version: '0.5.4',
  architecture: 'WaveNet',
  config: { layers: [] },
  weights: [0.1, -0.2],
  metadata: { name: 'Studio 5150', gear_type: 'amp' },
});

/** Minimal valid 44-byte mono PCM WAV header + 2 silent frames for IR mock downloads. */
function makeMinimalWavBuffer(): Buffer {
  const buf = Buffer.alloc(48);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(40, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(48000, 24);
  buf.writeUInt32LE(96000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(4, 40);
  return buf;
}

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
        body: VALID_NAM_JSON,
      });
      return;
    }
    if (url.pathname.startsWith('/dl/ir-')) {
      await route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        body: makeMinimalWavBuffer(),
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
    await page.getByRole('button', { name: /Browse TONE3000 NAM amp captures/i }).click();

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
    await page.getByRole('button', { name: /Browse TONE3000 NAM amp captures/i }).click();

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
      await installMockTone3000Api(page, { signedIn: true });
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/rig-builder');
      await page.getByRole('button', { name: /Browse TONE3000 NAM amp captures/i }).click();

      const dialog = page.locator('dialog[open]').first();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('@tone_player')).toBeVisible();
      await expect(dialog.getByRole('heading', { name: '5150 III Blue Channel — Studio Crunch' })).toBeVisible();
      await expect(dialog.getByText('Blue Ch Gain 5 (Standard)')).toBeVisible();

      // Audition live and verify banner + Save to Rig action
      const firstModel = dialog.getByRole('listitem').filter({ hasText: 'Blue Ch Gain 5 (Standard)' });
      await firstModel.getByRole('button', { name: 'Audition' }).click();
      await expect(dialog.getByText(/Auditioning Live: 5150 III Blue Channel/i)).toBeVisible();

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
});
