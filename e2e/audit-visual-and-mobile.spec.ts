import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness, MOCK_TRACKS_API_URL } from './desktop-harness';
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
        await page.getByRole('button', { name: /Speed/i }).first().click();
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
});
