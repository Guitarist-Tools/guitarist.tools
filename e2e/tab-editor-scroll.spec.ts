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
});
