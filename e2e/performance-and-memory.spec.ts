import { expect, test } from '@playwright/test';
import {
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
} from './helpers';

test.describe('Performance, CLS & Memory Lifecycle Regressions', () => {
  test('Route transitions stay below CLS < 0.05 budget with zero runaway idle RAF loops', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await page.addInitScript(() => {
      let clsTotal = 0;
      let rafCount = 0;
      const origRaf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => {
        rafCount += 1;
        return origRaf(cb);
      };
      (window as unknown as Record<string, unknown>).__gtPerf = {
        getCls: () => clsTotal,
        resetCls: () => {
          clsTotal = 0;
        },
        getRafCount: () => rafCount,
        resetRafCount: () => {
          rafCount = 0;
        },
      };
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) {
            if (!entry.hadRecentInput && typeof entry.value === 'number') {
              clsTotal += entry.value;
            }
          }
        });
        obs.observe({ type: 'layout-shift', buffered: true });
      } catch {
        // Unsupported observer type.
      }
    });

    const routeSequence = ['#/', '#/exercises', '#/tabs', '#/rig-builder', '#/tools', '#/settings'];
    for (const hash of routeSequence) {
      await gotoAppRoute(page, hash);
      await page.waitForTimeout(250);
      const cls = await page.evaluate(() =>
        (window as unknown as { __gtPerf: { getCls: () => number } }).__gtPerf.getCls(),
      );
      expect(cls, `CLS exceeded 0.05 on ${hash} (got ${cls.toFixed(4)})`).toBeLessThan(0.05);
    }

    // Verify no runaway idle requestAnimationFrame loop on Settings/Today when nothing is playing
    await gotoAppRoute(page, '#/settings');
    await page.waitForTimeout(300);
    await page.evaluate(() =>
      (window as unknown as { __gtPerf: { resetRafCount: () => void } }).__gtPerf.resetRafCount(),
    );
    await page.waitForTimeout(800);
    const idleRafCalls = await page.evaluate(() =>
      (window as unknown as { __gtPerf: { getRafCount: () => number } }).__gtPerf.getRafCount(),
    );
    // An idle 60fps loop would fire ~48 times in 800ms; allow <= 6 for benign one-shot layout frames
    expect(idleRafCalls, `Detected idle RAF loop (${idleRafCalls} calls in 800ms)`).toBeLessThanOrEqual(6);

    errors.assertClean();
  });

  test('Repeated navigation cycles across heavy views stay free of errors and runaway DOM/heap growth', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/');
    // First visits add Vite modulepreload and stylesheet links to the head.
    // Track those separately from the rendered page, starting after one pass.
    const todayNodes = async () => {
      await expect(page.getByRole('heading', { name: 'Routine History', exact: true })).toBeVisible();
      return page.evaluate(() => ({
        body: document.body.querySelectorAll('*').length,
        head: document.head.querySelectorAll('*').length,
      }));
    };
    const baseline = await todayNodes();
    let loadedHead: number | undefined;

    const cycle = ['#/tabs', '#/rig-builder', '#/exercises', '#/statistics', '#/settings', '#/'];
    for (let round = 0; round < 3; round += 1) {
      for (const hash of cycle) {
        await page.evaluate((nextHash) => {
          window.location.hash = nextHash;
        }, hash);
        await page.locator('h1').first().waitFor({ state: 'visible' });
        await page.waitForTimeout(80);
      }
      const current = await todayNodes();
      loadedHead ??= current.head;
      expect(current.head, 'Head grew after all routes had loaded').toBeLessThanOrEqual(loadedHead);
      expect(current.body, `Page grew after navigation cycle ${round + 1}`).toBeLessThanOrEqual(baseline.body + 80);
    }

    errors.assertClean();
  });
});
