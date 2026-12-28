import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const LONG_TAB_ID = 'trooper-long-scroll-169';

/**
 * Seeds a 169-bar Trooper-style tab (alternating 16-step h/p trill bars, 8-step bars,
 * and palm-muted verse gallop bars) so TabBuilderCanvas virtualization exercises real
 * heterogeneous row heights across both desktop and mobile viewports.
 */
async function seedTrooperStyleTab(page: Page): Promise<void> {
  await page.addInitScript((tabId: string) => {
    const now = new Date().toISOString();
    const bars = Array.from({ length: 169 }, (_, i) => {
      const isRiff = (i >= 8 && i < 24) || (i >= 48 && i < 64) || (i >= 120 && i < 136);
      const isVerse = (i >= 32 && i < 40) || (i >= 64 && i < 80) || (i >= 136 && i < 152);
      const stepsPerBar = isRiff ? (i % 2 === 0 ? 16 : 8) : isVerse ? 16 : 8;
      const section =
        i === 0
          ? 'Intro'
          : i === 8
            ? 'Riff'
            : i === 24
              ? 'Verse 1'
              : i === 32
                ? 'Verse 2'
                : i === 88
                  ? 'Solo'
                  : i === 160
                    ? 'Outro'
                    : undefined;

      const columns = Array.from({ length: stepsPerBar }, (_, s) => {
        if (isRiff && stepsPerBar === 16 && (s === 4 || s === 5 || s === 6 || s === 7)) {
          const fret = s % 2 === 0 ? 7 : 8;
          const technique = s === 4 || s === 6 ? 'h' : s === 5 ? 'p' : undefined;
          return {
            id: `tr-${i}-${s}`,
            barIndex: i,
            stepInBar: s,
            isPalmMuted: false,
            notes: [{ stringIndex: 1, fret, midiNote: 59 + fret, durationSteps: 1, technique }],
          };
        }
        if (isVerse && (s === 2 || s === 3 || s === 6 || s === 7)) {
          return {
            id: `tr-${i}-${s}`,
            barIndex: i,
            stepInBar: s,
            isPalmMuted: true,
            notes: [{ stringIndex: 4, fret: 7, midiNote: 52, durationSteps: 1, technique: 'pm' }],
          };
        }
        return {
          id: `tr-${i}-${s}`,
          barIndex: i,
          stepInBar: s,
          isPalmMuted: false,
          notes: s === 0 ? [{ stringIndex: 4, fret: 7, midiNote: 52, durationSteps: 2 }] : [],
        };
      });

      return {
        index: i,
        barNumber: i + 1,
        beats: 4,
        beatType: 4,
        stepsPerBar,
        ...(section ? { section } : {}),
        ...(i === 0 ? { bpm: 163 } : {}),
        columns,
      };
    });

    window.localStorage.setItem(
      'guitarist_tools_tab_library_fallback_v1',
      JSON.stringify({
        version: 1,
        folders: [],
        tabs: [
          {
            id: tabId,
            title: 'The Trooper (Scroll Regression)',
            artist: 'Iron Maiden',
            folderId: null,
            bpm: 163,
            tuning: { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] },
            bars,
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
    );
  }, LONG_TAB_ID);
}

test.describe('Tab Editor smooth virtualized scrolling & loop stability', () => {
  test('scrolls monotonically down a 169-bar tab on desktop without content-visibility snaps or height jumps', async ({
    page,
  }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await seedTrooperStyleTab(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await gotoAppRoute(page, `#/tabs?tab=${LONG_TAB_ID}`);
    const firstSys = page.locator('[data-system-index="0"]');
    await expect(firstSys).toBeVisible({ timeout: 10_000 });

    // Virtualized system rows must never apply content-visibility: auto (which causes scroll snaps)
    const contentVis = await firstSys.evaluate((el) => getComputedStyle(el).contentVisibility);
    expect(contentVis).not.toBe('auto');

    // Step steadily down through 25+ scroll increments and verify zero backward jumps & bounded DOM
    let prevScrollY = 0;
    let prevTopVisibleSys = 0;
    for (let step = 1; step <= 24; step += 1) {
      const targetY = step * 180;
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), targetY);
      await page.waitForTimeout(45);

      const snapshot = await page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-system-index]'));
        let topVisible = -1;
        for (const n of nodes) {
          const r = n.getBoundingClientRect();
          if (r.bottom > 120) {
            topVisible = Number(n.dataset.systemIndex);
            break;
          }
        }
        return {
          scrollY: window.scrollY,
          mountedCount: nodes.length,
          topVisible,
        };
      });

      expect(snapshot.scrollY).toBeGreaterThanOrEqual(prevScrollY - 1);
      expect(snapshot.mountedCount).toBeLessThan(30);
      if (snapshot.topVisible >= 0) {
        expect(snapshot.topVisible).toBeGreaterThanOrEqual(prevTopVisibleSys);
        prevTopVisibleSys = snapshot.topVisible;
      }
      prevScrollY = snapshot.scrollY;
    }

    expect(prevTopVisibleSys).toBeGreaterThan(15);
    expect(errors.consoleErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
  });

  test('scrolls smoothly on mobile touch viewport without accidental loop selections', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await seedTrooperStyleTab(page);

    await gotoAppRoute(page, `#/tabs?tab=${LONG_TAB_ID}`);
    await expect(page.locator('[data-system-index="0"]')).toBeVisible({ timeout: 10_000 });

    // Simulate a touch drag starting on a tab cell (as happens when swiping to scroll on iPhone)
    const selectedAfterTouch = await page.evaluate(() => {
      const cell = document.querySelector<HTMLButtonElement>('[data-bar-staff="true"] button');
      if (!cell) return -1;
      const r = cell.getBoundingClientRect();
      cell.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerType: 'touch',
          clientX: r.left + 4,
          clientY: r.top + 4,
        }),
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerType: 'touch',
          clientX: r.left + 6,
          clientY: r.top + 140,
        }),
      );
      window.dispatchEvent(
        new PointerEvent('pointercancel', {
          bubbles: true,
          pointerType: 'touch',
          clientX: r.left + 6,
          clientY: r.top + 140,
        }),
      );
      return document.querySelectorAll('[class*="colSelected"]').length;
    });
    expect(selectedAfterTouch).toBe(0);

    // Scroll steadily down 20 increments on iPhone viewport and confirm monotonic progression
    let prevTopSys = 0;
    for (let step = 1; step <= 20; step += 1) {
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), step * 240);
      await page.waitForTimeout(45);
      const topSys = await page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-system-index]'));
        for (const n of nodes) {
          if (n.getBoundingClientRect().bottom > 110) {
            return Number(n.dataset.systemIndex);
          }
        }
        return -1;
      });
      if (topSys >= 0) {
        expect(topSys).toBeGreaterThanOrEqual(prevTopSys);
        prevTopSys = topSys;
      }
    }

    expect(prevTopSys).toBeGreaterThan(15);
    expect(errors.consoleErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
    await context.close();
  });

  test('has zero scroll drift when editing notes while scrolled deep into a virtualized tab', async ({
    page,
  }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await seedTrooperStyleTab(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await gotoAppRoute(page, `#/tabs?tab=${LONG_TAB_ID}`);
    await expect(page.locator('[data-system-index="0"]')).toBeVisible({ timeout: 10_000 });

    // Scroll deep into the virtualized score (well past system 12)
    const targetScrollY = await page.evaluate(() => {
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const y = Math.round(maxY * 0.7);
      window.scrollTo({ top: y, behavior: 'instant' });
      return y;
    });
    expect(targetScrollY).toBeGreaterThan(1400);
    await page.waitForTimeout(150);

    // Click a visible fret cell in the middle of the viewport
    const targetCell = await page.evaluate(() => {
      const cells = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-bar-staff="true"] button'));
      const mid = cells.find((c) => {
        const r = c.getBoundingClientRect();
        return r.top > 260 && r.bottom < 620;
      });
      if (!mid) return null;
      const r = mid.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    expect(targetCell).not.toBeNull();
    await page.mouse.click(targetCell!.x, targetCell!.y);
    await page.waitForTimeout(80);

    const scrollBeforeEdit = await page.evaluate(() => window.scrollY);
    expect(scrollBeforeEdit).toBeGreaterThan(1400);

    // Type several fret digits in place and verify 0px scroll drift on every keystroke
    for (const digit of ['5', '7', '9', '0']) {
      await page.keyboard.press(digit);
      await page.waitForTimeout(50);
      const scrollAfter = await page.evaluate(() => window.scrollY);
      expect(Math.abs(scrollAfter - scrollBeforeEdit)).toBeLessThanOrEqual(1);
    }

    expect(errors.consoleErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
  });

  test('renders equal measure widths regardless of note count and previews next system during playback on mobile', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await seedTrooperStyleTab(page);

    await gotoAppRoute(page, `#/tabs?tab=${LONG_TAB_ID}`);
    await expect(page.locator('[data-system-index="0"]')).toBeVisible({ timeout: 10_000 });

    // Scroll down into the Trooper trill/verse boundary (bars 21–26: mixed 16-step trills & 8-step bars)
    for (let y = 600; y <= 5000; y += 500) {
      await page.evaluate((scrollY) => window.scrollTo({ top: scrollY, behavior: 'instant' }), y);
      await page.waitForTimeout(60);
      if ((await page.locator('[data-bar-idx="23"]').count()) > 0) break;
    }

    const bar24 = page.locator('[data-bar-idx="23"]');
    await expect(bar24).toBeVisible({ timeout: 5_000 });

    // Verify mounted bars include BOTH 16-step trill bars and 8-step bars and ALL share identical width
    const barMetrics = await page.evaluate(() => {
      const bars = Array.from(document.querySelectorAll<HTMLElement>('[data-bar-staff="true"]'));
      return bars.map((el) => ({
        width: Math.round(el.getBoundingClientRect().width),
        steps: el.querySelectorAll('[data-play-lane]').length,
      }));
    });
    expect(barMetrics.length).toBeGreaterThanOrEqual(4);
    expect(barMetrics.some((b) => b.steps === 16)).toBe(true);
    expect(barMetrics.some((b) => b.steps === 8)).toBe(true);
    const widths = barMetrics.map((b) => b.width);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);

    // Unconditionally select bar 24, seek playhead there, push it to the bottom edge so bar 25 is
    // cut off below viewport, and press Play -> lookahead scroll MUST reveal bar 25 inside viewport!
    await bar24.locator('button').first().click();
    await page.keyboard.press('Enter');
    await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-bar-idx="23"]');
      if (el) {
        const r = el.getBoundingClientRect();
        window.scrollTo({ top: Math.max(0, window.scrollY + r.bottom - 720), behavior: 'instant' });
      }
    });
    await page.waitForTimeout(100);
    await page.getByRole('button', { name: /^Play/i }).first().click();
    await page.waitForTimeout(200);

    const visibility = await page.evaluate(() => {
      const cur = document.querySelector<HTMLElement>('[data-bar-idx="23"]');
      const next = document.querySelector<HTMLElement>('[data-bar-idx="24"]');
      const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
      const bottomEdge = nav ? nav.getBoundingClientRect().top : window.innerHeight;
      return {
        curTop: cur?.getBoundingClientRect().top ?? -1,
        curBottom: cur?.getBoundingClientRect().bottom ?? -1,
        nextTop: next?.getBoundingClientRect().top ?? -1,
        nextBottom: next?.getBoundingClientRect().bottom ?? -1,
        bottomEdge,
      };
    });
    expect(visibility.curTop).toBeGreaterThan(80);
    expect(visibility.nextBottom).toBeGreaterThan(0);
    expect(visibility.nextBottom).toBeLessThanOrEqual(visibility.bottomEdge);
    await page.getByRole('button', { name: /Pause|Stop/i }).first().click();

    expect(errors.consoleErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
    await context.close();
  });

  test('renders full-width equal-measure TabPlayer in SessionPage without an empty middle column on desktop', async ({
    page,
  }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    const asciiStanza = [
      'e|---------7-----------|-----------------|---------7-----------|-----------------|',
      'B|---8-7h8p7h8-8-7h8p7h8|-8-------8------|---8-7h8p7h8-8-7h8p7h8|-8-------7-------|',
      'G|-(9)-----------------|---9-9-7---7-9---|-(9)-----------------|---9-9-7-5-7-9---|',
      'D|---------------------|-----------------|---------------------|-------5-5-5-7---|',
      'A|---------------------|-----------------|---------------------|-----------------|',
      'E|---------------------|-----------------|---------------------|-----------------|',
    ].join('\n');
    const asciiTab = Array.from({ length: 4 }, () => asciiStanza).join('\n\n');

    await page.addInitScript((tabAscii: string) => {
      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({
          version: 2,
          sessions: [],
          bpmLogs: [],
          practiceActivities: [],
          customWorkouts: [
            {
              id: 'w-session-fullwidth-tab',
              name: 'Full-Width Tab Exercise',
              description: 'Regression test for full-width session TabPlayer layout',
              blocks: [
                {
                  id: 'blk-fw-1',
                  exerciseId: 'ex-fw-1',
                  title: 'The Trooper Riff',
                  subtitle: '',
                  category: 'rhythm',
                  mode: 'timer',
                  durationMin: 5,
                  defaultBpm: 163,
                  subdivision: 1,
                  beatsPerBar: 4,
                  cues: [],
                  tab: tabAscii,
                },
              ],
            },
          ],
        }),
      );
    }, asciiTab);

    await gotoAppRoute(page, '#/session/w-session-fullwidth-tab');
    const viewport = page.locator('[data-tab-scroll-viewport="true"]');
    await expect(viewport).toBeVisible({ timeout: 10_000 });

    const layout = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('#main-content');
      const vp = document.querySelector<HTMLElement>('[data-tab-scroll-viewport="true"]');
      const systems = Array.from(document.querySelectorAll<HTMLElement>('[data-tab-scroll-viewport="true"] [data-system-idx]'));
      const firstRowBars = systems[0]
        ? Array.from(systems[0].querySelectorAll<HTMLElement>('[data-measure-bar]')).map((el) =>
            Math.round(el.getBoundingClientRect().width),
          )
        : [];
      return {
        mainWidth: main?.getBoundingClientRect().width ?? 0,
        vpWidth: vp?.getBoundingClientRect().width ?? 0,
        firstRowBars,
      };
    });

    // TabPlayer spans full desktop content width (not squeezed into a 50% right column)
    expect(layout.vpWidth).toBeGreaterThan(layout.mainWidth * 0.75);
    expect(layout.firstRowBars.length).toBeGreaterThanOrEqual(4);
    // Dense trill bars (1 & 3) expand beyond sparser bars (2 & 4) while matching bars stay equal
    expect(layout.firstRowBars[0]!).toBeGreaterThan(layout.firstRowBars[1]!);
    expect(Math.abs(layout.firstRowBars[0]! - layout.firstRowBars[2]!)).toBeLessThanOrEqual(2);
    expect(errors.consoleErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
  });

  test('exposes sticky mobile section jump dropdown and steppers on portrait and inline on landscape without trapping drawer controls', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await seedTrooperStyleTab(page);

    try {
      await gotoAppRoute(page, `#/tabs?tab=${LONG_TAB_ID}`);
      // Emulate iPhone Dynamic Island top safe-area inset so sticky header clearance is tested at real height
      await page.evaluate(() => {
        document.documentElement.style.setProperty('--android-safe-top', '59px');
      });
      const toolbarHost = page.locator('[data-mobile-tab-toolbar="true"]');
      const sectionNav = toolbarHost.locator('[data-mobile-section-nav="true"]');
      const sectionSelect = sectionNav.locator('select');
      const prevBtn = sectionNav.getByRole('button', { name: 'Previous section' });
      const nextBtn = sectionNav.getByRole('button', { name: 'Next section' });

      // Section navigation lives inside the Playback tab under Controls, keeping the collapsed bar single-row
      await expect(sectionNav).toHaveCount(0);
      await toolbarHost.getByRole('button', { name: /Controls/i }).tap();
      await expect(sectionSelect).toBeVisible({ timeout: 10_000 });
      await expect(sectionSelect).toHaveValue('0');
      await expect(prevBtn).toBeDisabled();
      await expect(nextBtn).toBeEnabled();

      // Jump directly to Solo (barIndex 88) via dropdown, step backward & forward, then close drawer
      // and confirm the full jumped system row (including section/bar header) clears the sticky toolbar surface
      await sectionSelect.selectOption('88');
      await expect(sectionSelect).toHaveValue('88');
      await expect(prevBtn).toBeEnabled();

      const portraitTargets = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('[data-mobile-section-nav="true"]');
        if (!nav) return [];
        return Array.from(nav.querySelectorAll<HTMLElement>('button, select')).map((el) => ({
          w: Math.round(el.getBoundingClientRect().width),
          h: Math.round(el.getBoundingClientRect().height),
        }));
      });
      expect(portraitTargets).toHaveLength(3);
      for (const target of portraitTargets) {
        expect(target.w).toBeGreaterThanOrEqual(44);
        expect(target.h).toBeGreaterThanOrEqual(44);
      }

      await prevBtn.tap();
      await expect(sectionSelect).toHaveValue('32');

      await nextBtn.tap();
      await expect(sectionSelect).toHaveValue('88');

      await toolbarHost.getByRole('button', { name: /Hide/i }).tap();
      await page.waitForTimeout(150);
      const jumpedClearance = await page.evaluate(() => {
        const surface = document.querySelector<HTMLElement>('[data-mobile-tab-toolbar-surface="true"]');
        const bar = document.querySelector<HTMLElement>('[data-bar-idx="88"]');
        const system = bar?.closest<HTMLElement>('[data-system-index]') ?? bar;
        if (!surface || !system) return null;
        return {
          surfaceBottom: Math.round(surface.getBoundingClientRect().bottom),
          systemTop: Math.round(system.getBoundingClientRect().top),
        };
      });
      expect(jumpedClearance).not.toBeNull();
      expect(jumpedClearance!.surfaceBottom).toBeGreaterThanOrEqual(110);
      expect(jumpedClearance!.systemTop).toBeGreaterThanOrEqual(jumpedClearance!.surfaceBottom);

      const portraitOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(portraitOverflow).toBeLessThanOrEqual(1);

      // Reset to scrollY = 0 and verify open Controls drawer keeps its last control above fixed bottom nav
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await toolbarHost.getByRole('button', { name: /Controls/i }).tap();
      const drawerPanel = toolbarHost.locator('[role="tabpanel"]');
      await expect(drawerPanel).toBeVisible();

      const clearance = await page.evaluate(() => {
        const panel = document.querySelector<HTMLElement>('[data-mobile-tab-toolbar="true"] [role="tabpanel"]');
        const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
        if (!panel || !nav) return null;
        panel.scrollTop = panel.scrollHeight;
        const buttons = Array.from(panel.querySelectorAll<HTMLElement>('button, select, input'));
        const last = buttons[buttons.length - 1];
        if (!last) return null;
        const lastRect = last.getBoundingClientRect();
        const navRect = nav.getBoundingClientRect();
        const cx = lastRect.left + lastRect.width / 2;
        const cy = lastRect.top + lastRect.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        return {
          lastBottom: Math.round(lastRect.bottom),
          navTop: Math.round(navRect.top),
          hitInsideLast: Boolean(hit && (hit === last || last.contains(hit))),
        };
      });
      expect(clearance).not.toBeNull();
      expect(clearance!.lastBottom).toBeLessThanOrEqual(clearance!.navTop);
      expect(clearance!.hitInsideLast).toBe(true);

      // Switch to mobile landscape (852x393) and confirm section navigator renders cleanly inside Playback with zero overflow
      await page.setViewportSize({ width: 852, height: 393 });
      await expect(sectionSelect).toBeVisible();

      const landscapeLayout = await page.evaluate(() => {
        const secBar = document.querySelector<HTMLElement>('[data-mobile-section-nav="true"]');
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        if (!secBar) return null;
        const sRect = secBar.getBoundingClientRect();
        return {
          width: Math.round(sRect.width),
          height: Math.round(sRect.height),
          overflow,
        };
      });
      expect(landscapeLayout).not.toBeNull();
      expect(landscapeLayout!.width).toBeGreaterThan(150);
      expect(landscapeLayout!.height).toBeGreaterThanOrEqual(44);
      expect(landscapeLayout!.overflow).toBeLessThanOrEqual(1);

      expect(errors.consoleErrors).toEqual([]);
      expect(errors.pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
