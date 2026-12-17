import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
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
const REAL_NAM_BASE64 = Buffer.from(REAL_NAM_JSON, 'utf8').toString('base64');
const REAL_IR_WAV = fs.readFileSync(
  path.resolve(process.cwd(), 'public/nam/irs/mesa.wav'),
);
const REAL_IR_BASE64 = REAL_IR_WAV.toString('base64');

async function installMockTone3000Api(
  page: Page,
  opts: { signedIn: boolean; failFirstFeed?: boolean },
) {
  await installDesktopHarness(page);
  await page.addInitScript(
    ({ signedIn, failFirstFeed, namTones, irTones, models, namBase64, irBase64 }) => {
      const tauri = (window as unknown as {
        __TAURI_INTERNALS__?: {
          invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
        };
      }).__TAURI_INTERNALS__;
      if (!tauri) return;
      const baseInvoke = tauri.invoke;
      let shouldFailFeed = Boolean(failFirstFeed);
      let config = { publishableKey: 't3k_pub_demo_key', redirectUri: 'auto' };
      let isSignedIn = Boolean(signedIn);
      const rigAssets = new Map<string, { id: string; kind: string; name: string; bytesBase64: string; tone3000?: unknown }>();

      tauri.invoke = async (cmd: string, args?: Record<string, unknown>) => {
        switch (cmd) {
          case 't3k_status':
            return {
              config,
              signedIn: isSignedIn,
              user: isSignedIn ? { username: 'tone_player', display_name: 'Tone Player' } : null,
            };
          case 't3k_update_config': {
            const next = (args?.config as { publishableKey?: string; redirectUri?: string }) ?? {};
            config = {
              publishableKey: next.publishableKey ?? config.publishableKey,
              redirectUri: next.redirectUri ?? config.redirectUri,
            };
            return config;
          }
          case 't3k_sign_out':
            isSignedIn = false;
            return null;
          case 't3k_cancel_sign_in':
            return null;
          case 't3k_fetch_feed': {
            if (shouldFailFeed) {
              shouldFailFeed = false;
              throw new Error('TONE3000 returned HTTP 503: Temporary upstream outage');
            }
            const query = (args?.query as { tab?: string; format?: string; query?: string; a2Only?: boolean }) ?? {};
            const fmt = query.format ?? 'nam';
            const q = (query.query ?? '').toLowerCase();
            const a2Only = Boolean(query.a2Only);
            const isFeedTab = query.tab === 'trending' || query.tab === 'latest';
            const pool = isFeedTab ? namTones : fmt === 'ir' ? irTones : namTones;
            const filtered = pool.filter((t) => {
              if (a2Only && t.a2_models_count === 0) return false;
              if (!q) return true;
              return (
                t.title.toLowerCase().includes(q) ||
                t.tags.some((tag) => tag.toLowerCase().includes(q)) ||
                t.makes.some((make) => make.toLowerCase().includes(q))
              );
            });
            return { data: filtered, page: 1, total_pages: 1, total: filtered.length };
          }
          case 't3k_fetch_models': {
            const toneId = Number(args?.toneId ?? 0);
            return models[toneId] ?? [];
          }
          case 't3k_toggle_favorite':
            return Boolean(args?.favorite);
          case 't3k_download_model': {
            const url = String(args?.modelUrl ?? '');
            return { bytesBase64: url.includes('/dl/ir-') ? irBase64 : namBase64 };
          }
          case 'list_local_rig_assets':
            return [...rigAssets.values()].map((a) => ({
              id: a.id,
              kind: a.kind,
              name: a.name,
              byteLength: Math.floor((a.bytesBase64.length * 3) / 4),
              tone3000: a.tone3000 ?? null,
            }));
          case 'read_local_rig_asset': {
            const key = `${String(args?.kind ?? '')}:${String(args?.id ?? '')}`;
            const found = rigAssets.get(key);
            return found ? { id: found.id, kind: found.kind, name: found.name, bytesBase64: found.bytesBase64, tone3000: found.tone3000 ?? null } : null;
          }
          case 'upsert_local_rig_asset': {
            const id = String(args?.id ?? '');
            const kind = String(args?.kind ?? '');
            const name = String(args?.name ?? '');
            const bytesBase64 = String(args?.bytesBase64 ?? '');
            rigAssets.set(`${kind}:${id}`, { id, kind, name, bytesBase64, tone3000: args?.tone3000 ?? undefined });
            return null;
          }
          case 'delete_local_rig_asset': {
            const key = `${String(args?.kind ?? '')}:${String(args?.id ?? '')}`;
            rigAssets.delete(key);
            return null;
          }
          default:
            return baseInvoke(cmd, args);
        }
      };
    },
    {
      signedIn: opts.signedIn,
      failFirstFeed: Boolean(opts.failFirstFeed),
      namTones: MOCK_NAM_TONES,
      irTones: MOCK_IR_TONES,
      models: MOCK_MODELS,
      namBase64: REAL_NAM_BASE64,
      irBase64: REAL_IR_BASE64,
    },
  );
}

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('TONE3000 Library Modal — Design System, Workflows & WCAG AA', () => {
  for (const theme of THEMES) {
    test(`Static Web (${theme}): clicking TONE3000 opens Desktop & Mobile App install prompt, purges legacy tokens, and passes WCAG AA`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      await page.addInitScript(() => {
        window.localStorage.setItem('gt_t3k_web_tokens', JSON.stringify({ access_token: 'legacy-stale' }));
      });
      let t3kRequests = 0;
      await page.route('https://www.tone3000.com/**', async (route) => {
        t3kRequests += 1;
        await route.abort();
      });
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/rig-builder');
      // Legacy web OAuth tokens are purged automatically on static web startup
      const remainingTokens = await page.evaluate(() => window.localStorage.getItem('gt_t3k_web_tokens'));
      expect(remainingTokens).toBeNull();

      await page.getByRole('button', { name: /Browse TONE3000 library/i }).click();
      const dialog = page.locator('dialog[open]').first();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('heading', { name: 'Install the Desktop or Mobile App' })).toBeVisible();
      await expect(dialog.getByText('Desktop & Mobile App', { exact: true })).toBeVisible();
      await expect(dialog.getByText('macOS · Windows · Linux')).toBeVisible();
      await expect(dialog.getByText('iOS · Android')).toBeVisible();
      await expect(dialog.getByRole('link', { name: /Get Desktop & Mobile Apps/i })).toHaveAttribute(
        'href',
        'https://github.com/Guitarist-Tools/guitarist.tools/releases/latest',
      );
      await expect(dialog.getByRole('link', { name: /Browse tone3000\.com/i })).toHaveAttribute(
        'href',
        'https://www.tone3000.com/',
      );
      // Expand Technical details
      await dialog.getByText('Technical details').click();
      await expect(dialog.getByText(/OS-sandboxed local storage/i)).toBeVisible();
      // Zero OAuth/API calls attempted from static web
      expect(t3kRequests).toBe(0);

      const axe = await new AxeBuilder({ page })
        .include('dialog[open]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

      errors.assertClean();
    });
  }

  test('Mobile Web (393x852): clicking T3K opens Desktop & Mobile App install prompt cleanly without overflow', async ({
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
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/rig-builder');
      const triggerBtn = page.getByRole('button', { name: /Browse TONE3000 library/i });
      await triggerBtn.click();
      const dialog = page.locator('dialog[open]').first();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('heading', { name: 'Install the Desktop or Mobile App' })).toBeVisible();
      await expect(dialog.getByRole('link', { name: /Get Desktop & Mobile Apps/i })).toBeVisible();

      const overflow = await page.evaluate(() => {
        const dlg = document.querySelector('dialog[open]') as HTMLElement | null;
        return {
          docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          dialogOverflow: dlg ? dlg.scrollWidth > dlg.clientWidth : true,
        };
      });
      expect(overflow).toEqual({ docOverflow: false, dialogOverflow: false });

      const axe = await new AxeBuilder({ page })
        .include('dialog[open]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      errors.assertClean();
    } finally {
      await context.close();
    }
  });

  test('Signed-out onboarding hides dead tabs, accepts desktop "auto" redirect URI, and guards secret keys', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installMockTone3000Api(page, { signedIn: false });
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
      // 1-tap T3K trigger button in phone preset bar (WCAG 2.5.3 Label in Name)
      const t3kBtn = page.getByRole('button', { name: /Browse TONE3000 library/i });
      await expect(t3kBtn).toBeVisible();
      const t3kLabelState = await t3kBtn.evaluate((el) => {
        const visibleText = Array.from(el.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE || !(n as Element).getAttribute?.('aria-hidden'))
          .map((n) => n.textContent ?? '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        return {
          visibleText,
          ariaLabel: el.getAttribute('aria-label') ?? '',
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        };
      });
      expect(t3kLabelState.visibleText).toBe('T3K');
      expect(t3kLabelState.ariaLabel.toLowerCase()).toContain(t3kLabelState.visibleText.toLowerCase());
      expect(t3kLabelState.scrollWidth).toBeLessThanOrEqual(t3kLabelState.clientWidth + 1);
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

      // Account menu opens cleanly with Pick in Browser / OAuth settings / Sign Out,
      // supports arrow-key navigation, and restores trigger focus on Escape.
      const accountTrigger = dialog.getByRole('button', { name: /TONE3000 account actions/i });
      await accountTrigger.click();
      const pickItem = dialog.getByRole('menuitem', { name: 'Pick in Browser' });
      const signOutItem = dialog.getByRole('menuitem', { name: 'Sign Out' });
      await expect(pickItem).toBeVisible();
      await expect(signOutItem).toBeVisible();
      await expect(pickItem).toBeFocused();
      await page.keyboard.press('End');
      await expect(signOutItem).toBeFocused();
      await page.keyboard.press('Home');
      await expect(pickItem).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(dialog.getByRole('menuitem', { name: /OAuth/i })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      await expect(accountTrigger).toBeFocused();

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
      // AUD-019: coarse touch targets in phone landscape stay >= 44px
      const landscapeTouchHeights = await dialog.evaluate((dlg) => {
        const measure = (sel: string) => {
          const el = dlg.querySelector<HTMLElement>(sel);
          return el ? Math.round(el.getBoundingClientRect().height) : 0;
        };
        return {
          closeBtn: measure('header > button, :scope > div:first-child > button'),
          tabBtn: measure('[role="tab"]'),
          filtersBtn: measure('[class*="mobileFiltersToggle"]'),
          accountTrigger: measure('[class*="accountMenuTrigger"]'),
          filterChip: measure('[class*="filterChip"]'),
          tagChip: measure('[class*="tagChipBtn"]'),
        };
      });
      expect(landscapeTouchHeights.closeBtn).toBeGreaterThanOrEqual(44);
      expect(landscapeTouchHeights.tabBtn).toBeGreaterThanOrEqual(44);
      expect(landscapeTouchHeights.filtersBtn).toBeGreaterThanOrEqual(44);
      expect(landscapeTouchHeights.accountTrigger).toBeGreaterThanOrEqual(44);
      expect(landscapeTouchHeights.filterChip).toBeGreaterThanOrEqual(44);
      expect(landscapeTouchHeights.tagChip).toBeGreaterThanOrEqual(44);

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
