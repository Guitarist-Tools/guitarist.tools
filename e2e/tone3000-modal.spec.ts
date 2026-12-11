import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork, type ThemeMode } from './helpers';

const MOCK_TONES = [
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
};

const VALID_NAM_JSON = JSON.stringify({
  version: '0.5.4',
  architecture: 'WaveNet',
  config: { layers: [] },
  weights: [0.1, -0.2],
  metadata: { name: 'Studio 5150', gear_type: 'amp' },
});

async function installMockTone3000Api(page: Page, signedIn: boolean) {
  if (signedIn) {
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

  let failFirstFeed = false;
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
    if (url.pathname.startsWith('/api/v1/tones/search') || url.pathname === '/api/v1/tones') {
      if (failFirstFeed) {
        failFirstFeed = false;
        await route.fulfill({ status: 503, body: 'Temporary upstream outage' });
        return;
      }
      const q = (url.searchParams.get('query') ?? '').toLowerCase();
      const filtered = q
        ? MOCK_TONES.filter(
            (t) =>
              t.title.toLowerCase().includes(q) ||
              t.tags.some((tag) => tag.toLowerCase().includes(q)) ||
              t.makes.some((make) => make.toLowerCase().includes(q)),
          )
        : MOCK_TONES;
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
    if (url.pathname === '/api/v1/favorites') {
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
    await route.fulfill({ status: 404, body: 'Not found' });
  });
}

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('TONE3000 Library Modal — Design System, Workflows & WCAG AA', () => {
  test('Signed-out onboarding hides dead tabs and guards secret keys in Advanced OAuth Settings', async ({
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
    await pubInput.fill('t3k_cs_secret_should_be_blocked');
    await expect(pubInput).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByRole('button', { name: 'Save Settings' })).toBeDisabled();

    const axe = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

    errors.assertClean();
  });

  for (const theme of THEMES) {
    test(`Signed-in browse, tag filter, live audition, save-to-rig, and WCAG AA (${theme})`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await installMockTone3000Api(page, true);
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
