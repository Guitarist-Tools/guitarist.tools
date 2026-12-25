import { expect, test, type Page } from '@playwright/test';
import { buildDeterministicWavBuffer, installDesktopHarness, MOCK_TRACKS_API_URL } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork, type ThemeMode } from './helpers';

const STORAGE_KEY = 'guitarist_tools_v2_data';

async function seedTodayPracticeActivity(page: Page): Promise<void> {
  const endedAtIso = new Date().toISOString();
  await page.addInitScript(
    ({ key, endedIso }: { key: string; endedIso: string }) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({
          version: 2,
          sessions: [],
          bpmLogs: [],
          customWorkouts: [],
          practiceActivities: [
            {
              id: 'audit-act-1',
              source: 'exercise',
              category: 'rhythm',
              title: 'Gallop & Rhythm Sync',
              endedAtIso: endedIso,
              durationSec: 420,
              instrument: 'guitar',
              workoutName: 'Daily Focus',
              metrics: { accuracyPct: 92, bpm: 140 },
            },
            {
              id: 'audit-act-2',
              source: 'exercise',
              category: 'lead',
              title: 'Bend Intonation',
              endedAtIso: endedIso,
              durationSec: 300,
              instrument: 'guitar',
              metrics: { accuracyPct: 88 },
            },
          ],
        }),
      );
    },
    { key: STORAGE_KEY, endedIso: endedAtIso },
  );
}

test.describe('Batch 1 Visual, Theme & Mobile Regression Audit', () => {
  test('Settings switches render opaque track backgrounds in dark & light modes and tuning Active colon has no stray space', async ({
    page,
  }) => {
    for (const theme of ['dark', 'light'] as readonly ThemeMode[]) {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/settings');

      const switches = page.locator('[role="switch"]');
      const switchCount = await switches.count();
      expect(switchCount, `${theme} switches count`).toBeGreaterThan(0);

      for (let i = 0; i < switchCount; i += 1) {
        const sw = switches.nth(i);
        await sw.scrollIntoViewIfNeeded();
        const styleInfo = await sw.evaluate((input) => {
          const wrap = input.parentElement;
          const track = wrap?.querySelector('span');
          const cs = track ? window.getComputedStyle(track) : null;
          return {
            bg: cs?.backgroundColor ?? 'missing',
            borderColor: cs?.borderTopColor ?? 'missing',
            borderWidth: cs?.borderTopWidth ?? '0px',
            w: track?.getBoundingClientRect().width ?? 0,
            h: track?.getBoundingClientRect().height ?? 0,
          };
        });
        expect(styleInfo.bg, `${theme} switch #${i} non-transparent track`).not.toBe('rgba(0, 0, 0, 0)');
        expect(styleInfo.bg, `${theme} switch #${i} non-transparent track`).not.toBe('transparent');
        expect(styleInfo.w).toBeGreaterThanOrEqual(32);
        expect(styleInfo.h).toBeGreaterThanOrEqual(16);
      }

      const instTab = page.getByRole('tab', { name: /Instrument/i });
      if (await instTab.count()) {
        await instTab.click();
        const activeSummary = page.locator('[class*="summaryPill"]').first();
        await expect(activeSummary).toBeVisible();
        const text = (await activeSummary.innerText()).replace(/\s+/g, ' ').trim();
        expect(text).toMatch(/Active:/i);
        expect(text).not.toMatch(/Active\s+:/i);
      }

      errors.assertClean();
    }
  });

  test('Tab Editor Tools & Effects popovers do not cover triggers or overflow 1280x820 viewport', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();

    const checkScoreBtn = page.locator('[aria-controls^="gp8-check-"]').first();
    await expect(checkScoreBtn).toBeVisible();

    for (const [btnLocator, popLabel] of [
      [page.getByRole('button', { name: /^Tools$/i }).first(), 'Bar and score tools'],
      [page.getByRole('button', { name: /^Effects$/i }).first(), 'Advanced note effects'],
      [checkScoreBtn, 'Check score'],
    ] as const) {
      await expect(btnLocator).toBeVisible();
      await btnLocator.click();

      const pop = page.locator(`[aria-label="${popLabel}"]:popover-open`);
      await expect(pop).toBeVisible();

      const [btnBox, popBox] = await Promise.all([btnLocator.boundingBox(), pop.boundingBox()]);
      const below = popBox!.y >= btnBox!.y + btnBox!.height - 1;
      const above = popBox!.y + popBox!.height <= btnBox!.y + 1;
      expect(below || above, `${popLabel} must not overlap trigger`).toBe(true);
      expect(popBox!.y, `${popLabel} top >= 0`).toBeGreaterThanOrEqual(0);
      expect(popBox!.y + popBox!.height, `${popLabel} bottom <= 820`).toBeLessThanOrEqual(820.5);
      expect(popBox!.x, `${popLabel} left >= 0`).toBeGreaterThanOrEqual(0);
      expect(popBox!.x + popBox!.width, `${popLabel} right <= 1280`).toBeLessThanOrEqual(1280.5);

      await page.keyboard.press('Escape');
      await expect(pop).toHaveCount(0);
    }

    errors.assertClean();
  });

  test('Bend Intonation +200¢ label does not intersect target reference line and AI Jam updates status immediately', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/exercises?tab=bending');
    await page.getByRole('button', { name: /200¢/ }).first().waitFor({ state: 'visible' });

    const assertBendLabelAboveBandAndLine = async (label: string) => {
      const bendGeom = await page.evaluate(() => {
        const band = document.querySelector('[class*="targetZoneBand"]');
        const line = document.querySelector('[class*="targetCenterLine"]');
        const tag = document.querySelector('[class*="tickTag"]');
        if (!band || !line || !tag) return null;
        return {
          bandTop: band.getBoundingClientRect().top,
          lineTop: line.getBoundingClientRect().top,
          tagBottom: tag.getBoundingClientRect().bottom,
          text: tag.textContent?.trim(),
        };
      });
      expect(bendGeom, label).not.toBeNull();
      expect(bendGeom!.text, label).toContain('200¢');
      expect(bendGeom!.tagBottom, `${label} clears targetZoneBand`).toBeLessThanOrEqual(bendGeom!.bandTop + 0.5);
      expect(bendGeom!.tagBottom, `${label} clears targetCenterLine`).toBeLessThanOrEqual(bendGeom!.lineTop + 0.5);
    };

    await assertBendLabelAboveBandAndLine('Standard tolerance');
    const studioTolBtn = page.getByRole('button', { name: /Studio/i }).first();
    if (await studioTolBtn.count()) {
      await studioTolBtn.click();
      await assertBendLabelAboveBandAndLine('Studio tolerance');
    }

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const status = page.locator('[data-jam-status]');
    await expect(status).toHaveText('4-bit Fast (GPTQ) · Guitar + AI Band');
    await page.locator('[data-jam-tier="q8"]').click();
    await expect(status).toHaveText('8-bit Studio · Guitar + AI Band');
    await page.locator('[data-jam-mix="band"]').click();
    await expect(status).toHaveText('8-bit Studio · AI Band Only');

    errors.assertClean();
  });

  test.describe('Mobile Portrait (393x852, hasTouch)', () => {
    test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

    test('Gallop 16ths, Scale Explorer Bebop & Blues, Statistics charts, Landing footer, and Action sheets render unclipped', async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, 'dark');
      await seedTodayPracticeActivity(page);
      const errors = attachErrorWatchers(page);

      // 1. Gallop & Rhythm Sync 16ths button not clipped
      await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
      const gallopBtn = page.getByRole('radio', { name: /16ths/i }).first();
      await expect(gallopBtn).toBeVisible();
      const gallopCheck = await gallopBtn.evaluate((btn) => {
        const group = btn.closest('[role="radiogroup"]');
        const b = btn.getBoundingClientRect();
        const g = group?.getBoundingClientRect();
        return { bRight: b.right, gRight: g?.right ?? 393, bLeft: b.left, gLeft: g?.left ?? 0 };
      });
      expect(gallopCheck.bLeft).toBeGreaterThanOrEqual(gallopCheck.gLeft - 1);
      expect(gallopCheck.bRight).toBeLessThanOrEqual(gallopCheck.gRight + 1);
      expect(gallopCheck.bRight).toBeLessThanOrEqual(393);

      // 2. Scale Explorer Bebop & Blues tab not clipped
      await gotoAppRoute(page, '#/scale-explorer');
      const bebopTab = page.getByRole('radio', { name: /Bebop/i }).first();
      await expect(bebopTab).toBeVisible();
      const bebopCheck = await bebopTab.evaluate((btn) => {
        const group = btn.closest('[role="radiogroup"]');
        const b = btn.getBoundingClientRect();
        const g = group?.getBoundingClientRect();
        return { bRight: b.right, gRight: g?.right ?? 393, bLeft: b.left, gLeft: g?.left ?? 0 };
      });
      expect(bebopCheck.bLeft).toBeGreaterThanOrEqual(bebopCheck.gLeft - 1);
      expect(bebopCheck.bRight).toBeLessThanOrEqual(bebopCheck.gRight + 1);
      expect(bebopCheck.bRight).toBeLessThanOrEqual(393);

      // 3. Statistics volume chart right label & heatmap axis separation
      await gotoAppRoute(page, '#/statistics');
      const statsCheck = await page.evaluate(() => {
        const svg = document.querySelector('svg[role="group"]');
        const svgRect = svg?.getBoundingClientRect();
        const clippedTexts = Array.from(svg?.querySelectorAll('text') ?? []).filter((t) => {
          const r = t.getBoundingClientRect();
          return !svgRect || r.right > svgRect.right + 0.5 || r.left < svgRect.left - 0.5;
        });
        const labels = document.querySelector('[class*="weekdayLabels"]')?.getBoundingClientRect();
        const scroller = document.querySelector('[class*="gridScroller"]')?.getBoundingClientRect();
        return {
          hasSvg: Boolean(svg),
          clippedCount: clippedTexts.length,
          labelsRight: labels?.right ?? 0,
          scrollerLeft: scroller?.left ?? 0,
          hasHeatmap: Boolean(labels && scroller),
        };
      });
      expect(statsCheck.hasSvg).toBe(true);
      expect(statsCheck.clippedCount).toBe(0);
      expect(statsCheck.hasHeatmap).toBe(true);
      expect(statsCheck.labelsRight).toBeLessThanOrEqual(statsCheck.scrollerLeft + 1);

      // 4. Studio bottom action sheet fits inside 852 and Escape dismisses on Tabs sheet
      await page.getByRole('button', { name: 'Studio', exact: true }).click();
      const studioSheet = page.locator('dialog[open]');
      await expect(studioSheet).toBeVisible();
      const lastStudioBottom = await studioSheet.evaluate((dlg) => {
        const btns = Array.from(dlg.querySelectorAll('button'));
        return btns[btns.length - 1]!.getBoundingClientRect().bottom;
      });
      expect(lastStudioBottom).toBeLessThanOrEqual(852);
      await page.keyboard.press('Escape');
      await expect(studioSheet).toHaveCount(0);

      await gotoAppRoute(page, '#/tabs');
      await page.getByRole('button', { name: /Tab library actions/i }).click();
      const tabsSheet = page.locator('dialog[open]');
      await expect(tabsSheet).toBeVisible();
      const lastTabsBottom = await tabsSheet.evaluate((dlg) => {
        const btns = Array.from(dlg.querySelectorAll('button'));
        return btns[btns.length - 1]!.getBoundingClientRect().bottom;
      });
      expect(lastTabsBottom).toBeLessThanOrEqual(852);
      await page.keyboard.press('Escape');
      await expect(tabsSheet).toHaveCount(0);

      // 5. Landing footer GitHub link does not wrap mid-word and maintains single-line text metrics
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const ghMetrics = await page.locator('.footer-link', { hasText: 'GitHub' }).evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const textRects = Array.from(range.getClientRects());
        const box = el.getBoundingClientRect();
        return {
          boxHeight: box.height,
          lineCount: textRects.length,
          textHeight: textRects[0]?.height ?? 99,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(ghMetrics.lineCount).toBe(1);
      expect(ghMetrics.textHeight).toBeLessThanOrEqual(28);
      expect(ghMetrics.boxHeight).toBeGreaterThanOrEqual(44);
      expect(ghMetrics.overflowX).toBeLessThanOrEqual(0);

      errors.assertClean();
    });

    test('MobileRecordingDock fits inside 393px width with >= 44px touch targets', async ({ page }) => {
      await stubExternalNetwork(page);
      await installDesktopHarness(page);
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);
      await page.addInitScript((apiUrl: string) => {
        Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
        const internals = (
          window as unknown as {
            __TAURI_INTERNALS__: {
              invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
            };
          }
        ).__TAURI_INTERNALS__;
        const origInvoke = internals.invoke;
        let recActive = false;
        let recStartedAt = 0;
        internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === 'get_device_sync_status') {
            return {
              isPaired: true,
              pairedDeviceName: 'Studio MacBook Pro',
              autoSyncRecordings: true,
              syncedTracksApiUrl: apiUrl,
              syncedSongsCount: 1,
            };
          }
          if (cmd === 'mobile_rec_start') {
            recActive = true;
            recStartedAt = Date.now();
            return 'take-rec-audit-1';
          }
          if (cmd === 'mobile_rec_status') {
            return {
              active: recActive,
              takeId: recActive ? 'take-rec-audit-1' : null,
              elapsedSec: recActive ? Math.max(0.2, (Date.now() - recStartedAt) / 1000) : 0,
              wetPeak: 0.42,
              dryPeak: 0.35,
              clipped: false,
              droppedFrames: 0,
              sampleRate: 48_000,
              countInRemainingBeats: 0,
            };
          }
          if (cmd === 'mobile_rec_discard' || cmd === 'mobile_rec_stop') {
            recActive = false;
            return null;
          }
          return origInvoke(cmd, args);
        };
      }, MOCK_TRACKS_API_URL);

      await gotoAppRoute(page, '#/track-extraction');
      await page.getByText('Neon Riff (Studio Session)').first().click();

      const recordBtn = page.getByRole('button', { name: /Record take/i });
      await expect(recordBtn).toBeVisible();
      await expect(recordBtn).toBeEnabled();
      await recordBtn.click();

      const startRec = page.getByRole('button', { name: /Start Recording/i });
      await expect(startRec).toBeVisible();
      await startRec.click();

      const liveDock = page.getByRole('region', { name: 'Live recording controls' });
      await expect(liveDock).toBeVisible();

      const dockStats = await liveDock.evaluate((dock) => {
        const buttons = Array.from(dock.querySelectorAll('button')).map((b) => {
          const r = b.getBoundingClientRect();
          return {
            label: b.getAttribute('aria-label') || b.innerText.trim(),
            left: r.left,
            right: r.right,
            width: r.width,
            height: r.height,
          };
        });
        return {
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          buttons,
        };
      });

      expect(dockStats.overflowX).toBeLessThanOrEqual(0);
      expect(dockStats.buttons).toHaveLength(4);
      for (const b of dockStats.buttons) {
        expect(b.left, `${b.label} left >= 0`).toBeGreaterThanOrEqual(0);
        expect(b.right, `${b.label} right <= 393`).toBeLessThanOrEqual(393.5);
        expect(b.width, `${b.label} width >= 44`).toBeGreaterThanOrEqual(44);
        expect(b.height, `${b.label} height >= 44`).toBeGreaterThanOrEqual(44);
      }

      const lockBtn = page.getByRole('button', { name: /Unlock|Locked/i }).first();
      const lockBox = await lockBtn.boundingBox();
      expect(lockBox).not.toBeNull();
      expect(lockBox!.width, 'banner lockBtn width >= 44').toBeGreaterThanOrEqual(44);
      expect(lockBox!.height, 'banner lockBtn height >= 44').toBeGreaterThanOrEqual(44);
      expect(lockBox!.x + lockBox!.width, 'banner lockBtn right <= 393').toBeLessThanOrEqual(393.5);

      await page.setViewportSize({ width: 852, height: 393 });
      const landscapeButtons = await liveDock.evaluate((dock) =>
        Array.from(dock.querySelectorAll('button')).map((b) => {
          const r = b.getBoundingClientRect();
          return { right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        }),
      );
      expect(landscapeButtons).toHaveLength(4);
      for (const b of landscapeButtons) {
        expect(b.right).toBeLessThanOrEqual(852.5);
        expect(b.bottom).toBeLessThanOrEqual(393.5);
        expect(b.width).toBeGreaterThanOrEqual(44);
        expect(b.height).toBeGreaterThanOrEqual(44);
      }

      await page.getByRole('button', { name: /Discard take/i }).click();
      errors.assertClean();
    });

    for (const theme of ['dark', 'light'] as const) {
      test(`Range sliders keep transparent 44px touch host boxes on coarse-pointer mobile (${theme})`, async ({
        page,
      }) => {
        const errors = attachErrorWatchers(page);
        await stubExternalNetwork(page);
        await initTheme(page, theme);

        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await page.locator('.gms-slider').first().scrollIntoViewIfNeeded();
        const isCoarsePointer = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
        expect(isCoarsePointer).toBe(true);

        const landingSliders = await page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLInputElement>('input[type="range"]'))
            .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0)
            .map((el) => {
              const cs = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return {
                label: el.getAttribute('aria-label') || el.className,
                bgImage: cs.backgroundImage,
                bgColor: cs.backgroundColor,
                height: r.height,
              };
            }),
        );

        expect(landingSliders.length).toBeGreaterThanOrEqual(5);
        for (const slider of landingSliders) {
          expect(slider.bgImage, `${slider.label} host backgroundImage`).toBe('none');
          expect(slider.bgColor, `${slider.label} host backgroundColor`).toBe('rgba(0, 0, 0, 0)');
          expect(slider.height, `${slider.label} coarse touch height >= 44px`).toBeGreaterThanOrEqual(44);
        }

        await gotoAppRoute(page, '#/tabs?tab=starter-tab-blues');
        await page.getByRole('button', { name: /Controls/i }).first().click();
        const appSliders = await page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLInputElement>('input[type="range"]'))
            .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0)
            .map((el) => {
              const cs = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return {
                label: el.getAttribute('aria-label') || el.className,
                bgImage: cs.backgroundImage,
                bgColor: cs.backgroundColor,
                height: r.height,
              };
            }),
        );
        expect(appSliders.length).toBeGreaterThanOrEqual(1);
        for (const slider of appSliders) {
          expect(slider.bgImage, `${slider.label} host backgroundImage`).toBe('none');
          expect(slider.bgColor, `${slider.label} host backgroundColor`).toBe('rgba(0, 0, 0, 0)');
          expect(slider.height, `${slider.label} coarse touch height >= 44px`).toBeGreaterThanOrEqual(44);
        }

        errors.assertClean();
      });
    }
  });

  test.describe('Mobile Landscape (852x393, hasTouch)', () => {
    test.use({ viewport: { width: 852, height: 393 }, hasTouch: true, isMobile: true });

    test('Landing headers across /, /guitar/, and /bass/ stay compact on a single row (<= 68px)', async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);

      for (const route of ['/', '/guitar/', '/bass/'] as const) {
        await page.setViewportSize({ width: 852, height: 393 });
        await page.goto(route, { waitUntil: 'domcontentloaded' });
        const hdr852 = await page.evaluate(() => {
          const el = document.querySelector('.landing-header');
          const nav = document.querySelector('.header-nav');
          return {
            height: el?.getBoundingClientRect().height ?? 999,
            navVisible: nav ? window.getComputedStyle(nav).display !== 'none' : false,
            overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
        });
        expect(hdr852.height, `${route} @852 height`).toBeLessThanOrEqual(68);
        expect(hdr852.navVisible, `${route} @852 nav visible`).toBe(true);
        expect(hdr852.overflowX, `${route} @852 overflow`).toBeLessThanOrEqual(0);

        await page.setViewportSize({ width: 740, height: 360 });
        const hdr740 = await page.evaluate(() => ({
          height: document.querySelector('.landing-header')?.getBoundingClientRect().height ?? 999,
          switchVisible:
            window.getComputedStyle(document.querySelector('.header-studio-switch')!).display !== 'none',
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }));
        expect(hdr740.height, `${route} @740 height`).toBeLessThanOrEqual(68);
        expect(hdr740.switchVisible, `${route} @740 studio switch visible`).toBe(true);
        expect(hdr740.overflowX, `${route} @740 overflow`).toBeLessThanOrEqual(0);
      }

      errors.assertClean();
    });
  });

  test.describe('Narrow Desktop 280x640 (420px @ 150% UI Scale)', () => {
    test.use({ viewport: { width: 280, height: 640 } });

    test('Statistics has zero horizontal overflow', async ({ page }) => {
      await stubExternalNetwork(page);
      await initTheme(page, 'dark');
      await seedTodayPracticeActivity(page);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/statistics');
      const overflow = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));

      expect(overflow.scrollW).toBeLessThanOrEqual(overflow.clientW + 1);
      errors.assertClean();
    });
  });

  test.describe('Batch 1 Periodic Audit (AUD-001 to AUD-008)', () => {
    test('Desktop Study Editor Modules buttons keep uniform row heights (AUD-001)', async ({ page }) => {
      await stubExternalNetwork(page);
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/exercises');
      await page.getByRole('button', { name: 'New exercise', exact: true }).click();
      await page.getByRole('heading', { name: 'Modules', exact: true }).waitFor({ state: 'visible' });

      const heights = await page.evaluate(() => {
        const picker = document.querySelector('[class*="modulePicker"]');
        if (!picker) return [];
        return Array.from(picker.querySelectorAll('button')).map((btn) =>
          Math.round(btn.getBoundingClientRect().height * 10) / 10,
        );
      });
      expect(heights.length).toBeGreaterThanOrEqual(4);
      const minH = Math.min(...heights);
      const maxH = Math.max(...heights);
      expect(maxH - minH, `Module picker heights should be uniform (${heights.join(', ')})`).toBeLessThanOrEqual(2);

      errors.assertClean();
    });

    test.describe('Mobile Portrait Form & Control Grid Alignment (393x852, hasTouch)', () => {
      test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

      test('Study Editor Chord Progression, Rhythm & Scale modules align grids, heights >= 44px, and flush Remove chord (AUD-001, AUD-002)', async ({
        page,
      }) => {
        await stubExternalNetwork(page);
        await initTheme(page, 'dark');
        const errors = attachErrorWatchers(page);

        await gotoAppRoute(page, '#/exercises');
        await page.getByRole('button', { name: 'New exercise', exact: true }).click();

        // Enable Chord progression, Rhythm, and Scale Explorer modules
        await page.getByRole('button', { name: 'Chord progression', exact: true }).click();
        await page.getByRole('button', { name: 'Rhythm', exact: true }).click();
        await page.getByRole('button', { name: 'Scale Explorer', exact: true }).click();
        await page.evaluate(() => document.fonts.ready);

        // 1. Chord progression module alignment
        const quality = page.getByRole('combobox', { name: 'Quality', exact: true });
        const rootBox = await page.getByRole('combobox', { name: 'Root', exact: true }).boundingBox();
        const qualityBox = await quality.boundingBox();
        const inversionBox = await page.getByRole('combobox', { name: 'Inversion', exact: true }).boundingBox();
        const spacingBox = await page.getByRole('combobox', { name: 'Spacing', exact: true }).boundingBox();
        const durationNumBox = await page.getByLabel('Exact Duration', { exact: true }).last().boundingBox();
        const durationDenBox = await page.getByRole('combobox', { name: 'Exact Duration (1/n)', exact: true }).last().boundingBox();
        const shape = page.getByRole('combobox', { name: 'Choose a shape', exact: true });
        const findShape = page.getByRole('button', { name: 'Find a shape', exact: true });
        const shapeBox = await shape.boundingBox();
        const findBox = await findShape.boundingBox();
        const removeBtnBox = await page.getByRole('button', { name: 'Remove chord', exact: true }).boundingBox();

        const chordControls = [
          rootBox, qualityBox, inversionBox, spacingBox, durationNumBox, durationDenBox, shapeBox, findBox, removeBtnBox,
        ];
        for (const box of chordControls) {
          expect(box?.height).toBeGreaterThanOrEqual(44);
        }

        // Column 1 alignment (Root, Inversion, Duration numerator, Shape, flush Remove chord)
        expect(Math.abs(rootBox!.x - inversionBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(rootBox!.x - durationNumBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(rootBox!.x - shapeBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(rootBox!.x - removeBtnBox!.x)).toBeLessThanOrEqual(2);

        // Column 2 right-edge alignment (Quality, Spacing, Duration denominator, Find a shape)
        const col2Right = qualityBox!.x + qualityBox!.width;
        expect(Math.abs(col2Right - (spacingBox!.x + spacingBox!.width))).toBeLessThanOrEqual(2);
        expect(Math.abs(col2Right - (durationDenBox!.x + durationDenBox!.width))).toBeLessThanOrEqual(2);
        expect(Math.abs(col2Right - (findBox!.x + findBox!.width))).toBeLessThanOrEqual(2);
        expect(shapeBox!.x + shapeBox!.width).toBeLessThan(findBox!.x);

        // Equal row alignment
        expect(Math.abs(rootBox!.y - qualityBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(inversionBox!.y - spacingBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(durationNumBox!.y - durationDenBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(shapeBox!.y - findBox!.y)).toBeLessThanOrEqual(2);

        // 2. Rhythm module alignment
        const stepsBox = await page.getByLabel('Steps', { exact: true }).boundingBox();
        const subdivBox = await page.getByRole('combobox', { name: 'Subdivision', exact: true }).boundingBox();
        const rhythmBox = await page.getByRole('combobox', { name: 'Rhythm', exact: true }).boundingBox();
        const techBox = await page.getByRole('combobox', { name: 'Technique', exact: true }).boundingBox();
        const shiftBox = await page.getByLabel('Shift (steps)', { exact: true }).boundingBox();

        expect(stepsBox && subdivBox && rhythmBox && techBox && shiftBox).toBeTruthy();
        expect(Math.abs(stepsBox!.y - subdivBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(stepsBox!.x - rhythmBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(stepsBox!.x - shiftBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs((subdivBox!.x + subdivBox!.width) - (techBox!.x + techBox!.width))).toBeLessThanOrEqual(2);
        for (const box of [stepsBox!, subdivBox!, rhythmBox!, techBox!, shiftBox!]) {
          expect(box.height).toBeGreaterThanOrEqual(44);
        }

        // 3. Scale module select grid alignment
        const parentKeyBox = await page.getByRole('combobox', { name: 'Parent Key', exact: true }).boundingBox();
        const familyBox = await page.getByRole('combobox', { name: 'Scale Family', exact: true }).boundingBox();
        const modeBox = await page.getByRole('combobox', { name: 'Mode', exact: true }).boundingBox();
        const spellingBox = await page.getByRole('combobox', { name: 'Spelling', exact: true }).boundingBox();

        expect(parentKeyBox && familyBox && modeBox && spellingBox).toBeTruthy();
        expect(Math.abs(parentKeyBox!.x - modeBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(familyBox!.x - spellingBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(parentKeyBox!.y - familyBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(modeBox!.y - spellingBox!.y)).toBeLessThanOrEqual(2);

        const overflowX = () => page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(await overflowX()).toBeLessThanOrEqual(0);

        // On narrower screens the button wraps and the selector fills the row.
        await page.setViewportSize({ width: 320, height: 852 });
        const narrowShape = await shape.boundingBox();
        const narrowFind = await findShape.boundingBox();
        const narrowQuality = await quality.boundingBox();
        expect(narrowFind!.y).toBeGreaterThan(narrowShape!.y + narrowShape!.height);
        expect(Math.abs(narrowFind!.x - narrowShape!.x)).toBeLessThanOrEqual(2);
        const narrowRight = narrowQuality!.x + narrowQuality!.width;
        expect(Math.abs(narrowRight - (narrowShape!.x + narrowShape!.width))).toBeLessThanOrEqual(2);
        expect(await overflowX()).toBeLessThanOrEqual(0);
        errors.assertClean();
      });

      test('Scale Explorer renders 2x2 symmetric category tabs and aligned select grid (AUD-002)', async ({
        page,
      }) => {
        await stubExternalNetwork(page);
        await initTheme(page, 'dark');
        const errors = attachErrorWatchers(page);

        await gotoAppRoute(page, '#/scale-explorer');

        const categoryGroup = page.getByRole('radiogroup', { name: 'Scale Explorer' });
        await expect(categoryGroup).toBeVisible();
        const tabRects = await categoryGroup.evaluate((group) =>
          Array.from(group.querySelectorAll('[role="radio"]')).map((el) => {
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          }),
        );
        expect(tabRects).toHaveLength(4);
        // Symmetric 2x2 grid: tabs 0 & 1 on row 1, tabs 2 & 3 on row 2, aligned column edges
        expect(Math.abs(tabRects[0]!.y - tabRects[1]!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(tabRects[2]!.y - tabRects[3]!.y)).toBeLessThanOrEqual(2);
        expect(tabRects[2]!.y).toBeGreaterThan(tabRects[0]!.y + 20);
        expect(Math.abs(tabRects[0]!.x - tabRects[2]!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(tabRects[1]!.x - tabRects[3]!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(tabRects[0]!.width - tabRects[3]!.width)).toBeLessThanOrEqual(2);

        // Expand Scale & position mobile disclosure if collapsed, then check 2x2 select alignment
        const parentKey = page.getByRole('combobox', { name: 'Parent Key', exact: true });
        const disclosure = page.locator('summary', { hasText: /Scale & position/i }).first();
        if (!(await parentKey.isVisible()) && (await disclosure.isVisible())) {
          await disclosure.click();
        }
        await expect(parentKey).toBeVisible();

        const parentKeyBox = await parentKey.boundingBox();
        const familyBox = await page.getByRole('combobox', { name: 'Scale Family', exact: true }).boundingBox();
        const modeBox = await page.getByRole('combobox', { name: 'Mode', exact: true }).boundingBox();
        const spellingBox = await page.getByRole('combobox', { name: 'Spelling', exact: true }).boundingBox();
        expect(parentKeyBox && familyBox && modeBox && spellingBox).toBeTruthy();
        expect(Math.abs(parentKeyBox!.x - modeBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(familyBox!.x - spellingBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(parentKeyBox!.width - familyBox!.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(modeBox!.width - spellingBox!.width)).toBeLessThanOrEqual(2);

        const overflowX = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflowX).toBeLessThanOrEqual(0);
        errors.assertClean();
      });

      test('Guide Tones, Rhythmic Displacement, Chords Scale Overlay, and Bending Drill align mobile select grids with zero overflow (AUD-003, AUD-004, AUD-006)', async ({
        page,
      }) => {
        await stubExternalNetwork(page);
        await initTheme(page, 'dark');
        await page.addInitScript((key: string) => {
          window.localStorage.setItem(
            key,
            JSON.stringify({
              version: 2,
              workspaceMode: { instrument: 'guitar', profile: 'classic' },
              customWorkouts: [
                {
                  id: 'audit-batch1',
                  name: 'Audit Batch 1',
                  description: 'Batch 1 visual audit workout',
                  totalDurationMin: 10,
                  blocks: [
                    {
                      id: 'b-gt',
                      title: 'Guide Tones Audit',
                      category: 'chords',
                      durationMin: 5,
                      defaultBpm: 80,
                      cues: [],
                      widget: {
                        type: 'exercise',
                        definition: {
                          id: 'custom-audit-gt',
                          title: 'Guide Tones Audit',
                          cues: '',
                          trainer: 'guide-tones',
                          settings: {
                            sequenceId: null,
                            name: 'ii–V–I',
                            transpose: 0,
                            chords: [
                              { spec: { rootPc: 2, quality: 'm7', inversion: 0, spacing: 'any' }, degree: 3 },
                              { spec: { rootPc: 7, quality: '7', inversion: 0, spacing: 'any' }, degree: 7 },
                              { spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any' }, degree: 3 },
                            ],
                          },
                        },
                      },
                    },
                    {
                      id: 'b-rd',
                      title: 'Displacement Audit',
                      category: 'rhythm',
                      durationMin: 5,
                      defaultBpm: 90,
                      cues: [],
                      widget: {
                        type: 'exercise',
                        definition: {
                          id: 'custom-audit-rd',
                          title: 'Displacement Audit',
                          cues: '',
                          trainer: 'rhythmic-displacement',
                          settings: {
                            meter: '4/4',
                            bars: 1,
                            grouping: '4+4+4+4',
                            mode: 'loop',
                            steps: [2, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0],
                          },
                        },
                      },
                    },
                  ],
                },
              ],
            }),
          );
        }, STORAGE_KEY);
        const errors = attachErrorWatchers(page);

        // 1. Guide Tones
        await gotoAppRoute(page, '#/session/audit-batch1?step=0');
        const gtSeqBox = await page.getByRole('combobox', { name: 'Sequence', exact: true }).boundingBox();
        const gtTransBox = await page.getByRole('combobox', { name: 'Transpose', exact: true }).boundingBox();
        expect(gtSeqBox && gtTransBox).toBeTruthy();
        expect(Math.abs(gtSeqBox!.y - gtTransBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(gtSeqBox!.width - gtTransBox!.width)).toBeLessThanOrEqual(2);
        expect(gtSeqBox!.height).toBeGreaterThanOrEqual(44);
        expect(gtTransBox!.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

        // 2. Rhythmic Displacement
        await gotoAppRoute(page, '#/session/audit-batch1?step=1');
        const rdModeBox = await page.getByRole('combobox', { name: 'Mode', exact: true }).boundingBox();
        const rdMeterBox = await page.getByRole('combobox', { name: 'Time signature', exact: true }).boundingBox();
        const rdBarsBox = await page.getByRole('combobox', { name: 'bars', exact: true }).boundingBox();
        expect(rdModeBox && rdMeterBox && rdBarsBox).toBeTruthy();
        expect(Math.abs(rdModeBox!.y - rdMeterBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(rdModeBox!.x - rdBarsBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(rdModeBox!.width - rdMeterBox!.width)).toBeLessThanOrEqual(2);
        expect(rdModeBox!.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

        // 3. Chords Scale Overlay
        await gotoAppRoute(page, '#/chords');
        const overlaySection = page.getByRole('region', { name: /Scale overlay/i });
        await overlaySection.scrollIntoViewIfNeeded();
        const overlayFamily = overlaySection.getByRole('combobox', { name: 'Scale Family', exact: true });
        await overlayFamily.selectOption({ index: 1 });
        const ovFamBox = await overlayFamily.boundingBox();
        const ovRootBox = await overlaySection.getByRole('combobox', { name: /Root/i }).boundingBox();
        const ovModeBox = await overlaySection.getByRole('combobox', { name: 'Mode', exact: true }).boundingBox();
        expect(ovFamBox && ovRootBox && ovModeBox).toBeTruthy();
        expect(Math.abs(ovFamBox!.y - ovRootBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(ovFamBox!.x - ovModeBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs((ovRootBox!.x + ovRootBox!.width) - (ovModeBox!.x + ovModeBox!.width))).toBeLessThanOrEqual(2);
        expect(ovFamBox!.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

        // 4. Bending Drill
        await gotoAppRoute(page, '#/exercises?tab=bending');
        const bendOptions = page.locator('summary', { hasText: /Bend options/i }).first();
        if (await bendOptions.isVisible()) {
          await bendOptions.click();
        }
        const startNoteBox = await page.getByRole('combobox', { name: 'Start Note', exact: true }).boundingBox();
        const endNoteBox = await page.getByRole('combobox', { name: 'End Note', exact: true }).boundingBox();
        expect(startNoteBox && endNoteBox).toBeTruthy();
        expect(Math.abs(startNoteBox!.y - endNoteBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(startNoteBox!.width - endNoteBox!.width)).toBeLessThanOrEqual(2);
        expect(startNoteBox!.height).toBeGreaterThanOrEqual(44);
        expect(endNoteBox!.height).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

        errors.assertClean();
      });

      test('CagedStepper aligns inlineControls grid and keeps listenRight Auto-next compact (AUD-002)', async ({
        page,
      }) => {
        await stubExternalNetwork(page);
        await initTheme(page, 'dark');
        const errors = attachErrorWatchers(page);

        await gotoAppRoute(page, '#/exercises?tab=caged-shapes');
        const keyBox = await page.getByRole('combobox', { name: 'Key', exact: true }).boundingBox();
        const scaleBox = await page.getByRole('combobox', { name: 'Scale', exact: true }).boundingBox();
        expect(keyBox && scaleBox).toBeTruthy();
        expect(Math.abs(keyBox!.y - scaleBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(keyBox!.width - scaleBox!.width)).toBeLessThanOrEqual(2);
        expect(keyBox!.height).toBeGreaterThanOrEqual(44);
        expect(scaleBox!.height).toBeGreaterThanOrEqual(44);

        const listenBarBox = await page.locator('[class*="listenBar"]').first().boundingBox();
        const autoNextBox = await page.getByRole('button', { name: /Auto-next/i }).first().boundingBox();
        expect(listenBarBox && autoNextBox).toBeTruthy();
        // Auto-next chip in .listenRight must NOT be stretched to 100% of the listenBar width
        expect(autoNextBox!.width).toBeLessThan(listenBarBox!.width * 0.85);
        expect(autoNextBox!.height).toBeGreaterThanOrEqual(44);

        const overflowX = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflowX).toBeLessThanOrEqual(0);
        errors.assertClean();
      });

      test('Transcription Studio Workspace, Anchors, and TrimAudio align mobile field grids with zero overflow (AUD-005)', async ({
        page,
      }) => {
        await stubExternalNetwork(page);
        await initTheme(page, 'dark');
        const errors = attachErrorWatchers(page);

        await gotoAppRoute(page, '#/exercises?transcription');
        const picking = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: 'Import WAV', exact: true }).click();
        await (await picking).setFiles({
          name: 'AuditRiff.wav',
          mimeType: 'audio/wav',
          buffer: buildDeterministicWavBuffer(440, 8),
        });

        // 1. Workspace Start/End range fields
        const startBox = await page.getByLabel('Start (s)', { exact: true }).first().boundingBox();
        const endBox = await page.getByLabel('End (s)', { exact: true }).first().boundingBox();
        expect(startBox && endBox).toBeTruthy();
        expect(Math.abs(startBox!.y - endBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(startBox!.width - endBox!.width)).toBeLessThanOrEqual(2);
        expect(startBox!.height).toBeGreaterThanOrEqual(44);
        expect(endBox!.height).toBeGreaterThanOrEqual(44);

        // 2. Anchors (Bar timing) fields
        const anchorsSummary = page.locator('details summary', { hasText: /Bar timing/i }).first();
        await anchorsSummary.scrollIntoViewIfNeeded();
        await anchorsSummary.click();
        const anchorsDetails = page.locator('details', { hasText: /Bar timing/i }).first();
        const anchorBarBox = await anchorsDetails.locator('select').first().boundingBox();
        const anchorStartBox = await anchorsDetails.getByLabel('Start (s)', { exact: true }).boundingBox();
        expect(anchorBarBox && anchorStartBox).toBeTruthy();
        expect(Math.abs(anchorBarBox!.y - anchorStartBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(anchorBarBox!.width - anchorStartBox!.width)).toBeLessThanOrEqual(2);
        expect(anchorBarBox!.height).toBeGreaterThanOrEqual(44);
        expect(anchorStartBox!.height).toBeGreaterThanOrEqual(44);

        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

        // 3. TrimAudio modal Before/After fields
        await page.getByRole('button', { name: /Trim audio/i }).click();
        const dialog = page.locator('dialog[open]');
        await expect(dialog).toBeVisible();
        const beforeBox = await dialog.getByLabel('Pre-roll (s)', { exact: true }).boundingBox();
        const afterBox = await dialog.getByLabel('Post-roll (s)', { exact: true }).boundingBox();
        const destBox = await dialog.getByRole('combobox', { name: 'Save as', exact: true }).boundingBox();
        expect(beforeBox && afterBox && destBox).toBeTruthy();
        expect(Math.abs(beforeBox!.y - afterBox!.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(beforeBox!.width - afterBox!.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(beforeBox!.x - destBox!.x)).toBeLessThanOrEqual(2);
        expect(Math.abs((afterBox!.x + afterBox!.width) - (destBox!.x + destBox!.width))).toBeLessThanOrEqual(2);
        expect(beforeBox!.height).toBeGreaterThanOrEqual(44);
        expect(afterBox!.height).toBeGreaterThanOrEqual(44);

        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        errors.assertClean();
      });
    });

    test.describe('Coarse-Pointer Tablet Touch Targets (820x1024, hasTouch)', () => {
      test.use({ viewport: { width: 820, height: 1024 }, hasTouch: true, isMobile: true });

      test('TabBuilderToolbar sliders and SongMarkersPanel icon/color controls keep >= 44px touch targets (AUD-008)', async ({
        page,
      }) => {
        await stubExternalNetwork(page);
        await installDesktopHarness(page);
        await initTheme(page, 'dark');
        const errors = attachErrorWatchers(page);

        // 1. TabBuilderToolbar speed & volume sliders on coarse-pointer tablet
        await gotoAppRoute(page, '#/tabs');
        await page.getByRole('button', { name: /New Tab/i }).first().click();
        await expect(page.locator('input[class*="speedSlider"]').first()).toBeVisible();
        await expect(page.locator('input[class*="volumeSlider"]').first()).toBeVisible();
        const sliderStats = await page.evaluate(() => {
          const sliders = Array.from(
            document.querySelectorAll<HTMLInputElement>('input[class*="speedSlider"], input[class*="volumeSlider"]'),
          ).filter((el) => el.getBoundingClientRect().width > 0);
          return sliders.map((el) => ({
            cls: el.className,
            height: el.getBoundingClientRect().height,
            thumbVar: window.getComputedStyle(el).getPropertyValue('--slider-thumb-size').trim(),
          }));
        });
        expect(sliderStats.length).toBeGreaterThanOrEqual(2);
        for (const s of sliderStats) {
          expect(s.height, `${s.cls} touch height >= 44`).toBeGreaterThanOrEqual(44);
          expect(s.thumbVar, `${s.cls} coarse --slider-thumb-size`).toBe('1.35rem');
        }

        // 2. SongMarkersPanel .chipIconBtn and .colorDot touch targets
        await gotoAppRoute(page, '#/track-extraction');
        await page.getByText('Neon Riff (Studio Session)').first().click();
        const addMarkerBtn = page.getByRole('button', { name: /^Marker$/i }).first();
        await expect(addMarkerBtn).toBeVisible();
        await addMarkerBtn.click();

        const editMarkerBtn = page.locator('button[class*="chipIconBtn"]').first();
        await expect(editMarkerBtn).toBeVisible();
        const chipIconBox = await editMarkerBtn.boundingBox();
        expect(chipIconBox).not.toBeNull();
        expect(chipIconBox!.width, 'chipIconBtn width >= 44').toBeGreaterThanOrEqual(44);
        expect(chipIconBox!.height, 'chipIconBtn height >= 44').toBeGreaterThanOrEqual(44);

        await editMarkerBtn.click();
        const colorDots = await page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLButtonElement>('button[class*="colorDot"]')).map((el) => {
            const r = el.getBoundingClientRect();
            return {
              width: r.width,
              height: r.height,
              bgClip: window.getComputedStyle(el).backgroundClip,
            };
          }),
        );
        expect(colorDots.length).toBeGreaterThanOrEqual(4);
        for (const dot of colorDots) {
          expect(dot.width, 'colorDot width >= 44').toBeGreaterThanOrEqual(44);
          expect(dot.height, 'colorDot height >= 44').toBeGreaterThanOrEqual(44);
          expect(dot.bgClip, 'colorDot uses content-box background-clip').toBe('content-box');
        }

        errors.assertClean();
      });
    });

    test.describe('Mobile Landscape Safe-Area (852x393, hasTouch)', () => {
      test.use({ viewport: { width: 852, height: 393 }, hasTouch: true, isMobile: true });

      test('MobileRigJamDock respects --android-safe-bottom in phone landscape (AUD-007)', async ({
        page,
      }) => {
        await stubExternalNetwork(page);
        await installDesktopHarness(page);
        await initTheme(page, 'dark');
        const errors = attachErrorWatchers(page);

        await page.addInitScript(() => {
          Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
          const internals = (
            window as unknown as {
              __TAURI_INTERNALS__: {
                invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
              };
            }
          ).__TAURI_INTERNALS__;
          const origInvoke = internals.invoke;
          let recActive = false;
          let recStartedAt = 0;
          internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
            if (cmd === 'mobile_rec_start') {
              recActive = true;
              recStartedAt = Date.now();
              return 'take-rig-landscape-1';
            }
            if (cmd === 'mobile_rec_status') {
              return {
                active: recActive,
                takeId: recActive ? 'take-rig-landscape-1' : null,
                elapsedSec: recActive ? Math.max(0.2, (Date.now() - recStartedAt) / 1000) : 0,
                wetPeak: 0.35,
                dryPeak: 0.28,
                clipped: false,
                droppedFrames: 0,
                sampleRate: 48_000,
                countInRemainingBeats: 0,
              };
            }
            if (cmd === 'mobile_rec_discard' || cmd === 'mobile_rec_stop') {
              recActive = false;
              return null;
            }
            return origInvoke(cmd, args);
          };
        });

        await gotoAppRoute(page, '#/rig-builder');
        await page.evaluate(() => {
          document.documentElement.style.setProperty('--android-safe-bottom', '21px');
        });

        await page.getByRole('button', { name: /^Record$/i }).click();
        await page.getByRole('button', { name: /Start Recording/i }).click();

        const rigDock = page.locator('section[aria-label="Live Rig Jam Recording"]');
        await expect(rigDock).toBeVisible();

        const dockMetrics = await rigDock.evaluate((el) => {
          const cs = window.getComputedStyle(el);
          // Scroll to top so sticky dock sits against its inset-block-end clearance
          window.scrollTo(0, 0);
          const rect = el.getBoundingClientRect();
          return {
            computedBottom: parseFloat(cs.bottom),
            bottomClearance: window.innerHeight - rect.bottom,
          };
        });

        expect(dockMetrics.computedBottom).toBeGreaterThanOrEqual(27);
        expect(dockMetrics.bottomClearance).toBeGreaterThanOrEqual(26.5);

        await rigDock.getByRole('button', { name: /Stop/i }).click();
        errors.assertClean();
      });

      test('Landscape Exercise header avoids double safe-top padding under GlobalRigBar', async ({
        page,
      }) => {
        await stubExternalNetwork(page);
        await initTheme(page, 'dark');
        const errors = attachErrorWatchers(page);

        await gotoAppRoute(page, '#/rig-builder');
        const globalRigSwitch = page.getByRole('switch', { name: /Use globally/i });
        await globalRigSwitch.click();
        await expect(globalRigSwitch).toHaveAttribute('aria-checked', 'true');

        await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
        await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
        await page.addStyleTag({
          content: ':root { --android-safe-top: 44px; --android-safe-bottom: 21px; }',
        });

        const geom = await page.evaluate(() => {
          const rig = document.querySelector('[aria-label="Active global rig"]')?.getBoundingClientRect();
          const hdr = document.querySelector('header[class*="practiceHeader"]');
          const hdrRect = hdr?.getBoundingClientRect();
          const padTop = hdr ? Number.parseFloat(getComputedStyle(hdr).paddingTop) : -1;
          return {
            gap: rig && hdrRect ? hdrRect.top - rig.bottom : -1,
            padTop,
          };
        });

        expect(geom.padTop).toBeGreaterThanOrEqual(0);
        expect(geom.padTop).toBeLessThanOrEqual(8);
        expect(geom.gap).toBeGreaterThanOrEqual(0);
        expect(geom.gap).toBeLessThanOrEqual(20);
        errors.assertClean();
      });
    });
  });

  test('Desktop Builder drop-zone and Bend Intonation cards avoid oversized empty voids', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/workouts');
    await page.getByRole('button', { name: /New Routine/i }).click();
    const quickAdd = page.getByRole('combobox', { name: /Quick add/i });
    await quickAdd.fill('a');
    await quickAdd.press('Enter');

    const zoneGeom = await page.evaluate(() => {
      const zone = document.querySelector('div[class*="dropZone"]')?.getBoundingClientRect();
      const list = document.querySelector('div[class*="dropZone"] > ul')?.getBoundingClientRect();
      const quickAddEl = document.querySelector('div[class*="dropZone"] > div:last-child')?.getBoundingClientRect();
      return {
        zoneH: zone?.height ?? -1,
        listH: list?.height ?? -1,
        quickAddH: quickAddEl?.height ?? -1,
      };
    });
    expect(zoneGeom.zoneH).toBeGreaterThan(0);
    expect(zoneGeom.quickAddH).toBeGreaterThan(0);
    expect(zoneGeom.zoneH).toBeLessThanOrEqual(zoneGeom.listH + zoneGeom.quickAddH + 40);

    await page.getByRole('button', { name: /Browse Library/i }).first().click();
    const dialog = page.getByRole('dialog', { name: /Add exercises, tabs, and songs/i });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /Songs/i }).click();
    const emptySongsBox = await dialog.locator('[class*="empty"]').first().boundingBox();
    expect(emptySongsBox).not.toBeNull();
    expect(emptySongsBox!.height).toBeGreaterThan(0);
    expect(emptySongsBox!.height).toBeLessThanOrEqual(140);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await gotoAppRoute(page, '#/exercises?tab=bending');
    const bendCardH = await page
      .locator('[class*="promptCard"]')
      .first()
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(bendCardH).toBeGreaterThan(150);
    expect(bendCardH).toBeLessThanOrEqual(345);

    errors.assertClean();
  });

  test.describe('Mobile Touch Summary & Jam Spacing (393x852)', () => {
    test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

    test('Touch <summary> centers vertically and JamPage drops redundant bottom padding', async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/track-extraction');
      const summaryMetrics = await page
        .locator('details summary')
        .first()
        .evaluate((el) => ({
          alignContent: getComputedStyle(el).alignContent,
          height: el.getBoundingClientRect().height,
        }));
      expect(summaryMetrics.alignContent).toBe('center');
      expect(summaryMetrics.height).toBeGreaterThanOrEqual(44);

      await gotoAppRoute(page, '#/jam');
      const jamPageCss = await page.locator('main > div > div').first().evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          paddingBottom: Number.parseFloat(cs.paddingBottom),
          rowGap: Number.parseFloat(cs.rowGap),
        };
      });
      expect(jamPageCss.paddingBottom).toBe(0);
      expect(jamPageCss.rowGap).toBeLessThanOrEqual(14);
      errors.assertClean();
    });
  });
});
