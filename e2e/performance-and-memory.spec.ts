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

  test('AUD-PERF-005: Chromatic Tuner runs zero runaway RAF loops when idle and pauses cleanly when hidden', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await page.addInitScript(() => {
      let hiddenVal = false;
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => hiddenVal,
      });
      let rafCount = 0;
      const origRaf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => {
        rafCount += 1;
        return origRaf(cb);
      };
      (window as unknown as Record<string, unknown>).__gtTunerPerf = {
        getRafCount: () => rafCount,
        resetRafCount: () => {
          rafCount = 0;
        },
        setHidden: (next: boolean) => {
          hiddenVal = next;
          document.dispatchEvent(new Event('visibilitychange'));
        },
      };
      navigator.mediaDevices.enumerateDevices = async () => [];
      navigator.mediaDevices.getUserMedia = async () =>
        new AudioContext().createMediaStreamDestination().stream;
    });

    await gotoAppRoute(page, '#/tools?tool=tuner');
    const startBtn = page.getByRole('button', { name: 'Start Tuner' });
    await expect(startBtn).toBeVisible();

    // Idle disconnected tuner: zero continuous RAF loops
    await page.waitForTimeout(250);
    await page.evaluate(() =>
      (window as unknown as { __gtTunerPerf: { resetRafCount: () => void } }).__gtTunerPerf.resetRafCount(),
    );
    await page.waitForTimeout(700);
    const idleDisconnectedRaf = await page.evaluate(() =>
      (window as unknown as { __gtTunerPerf: { getRafCount: () => number } }).__gtTunerPerf.getRafCount(),
    );
    expect(idleDisconnectedRaf, 'Idle disconnected Tuner scheduled unexpected RAF loops').toBeLessThanOrEqual(6);

    // Connect with silent input, then verify hiding page pauses all WebAudio & smoothing RAF ticks
    await startBtn.click();
    await expect(page.getByRole('button', { name: 'Stop Tuner' })).toBeVisible();
    await page.evaluate(() => {
      const api = (window as unknown as {
        __gtTunerPerf: { setHidden: (b: boolean) => void; resetRafCount: () => void };
      }).__gtTunerPerf;
      api.setHidden(true);
      api.resetRafCount();
    });
    await page.waitForTimeout(600);
    const hiddenConnectedRaf = await page.evaluate(() =>
      (window as unknown as { __gtTunerPerf: { getRafCount: () => number } }).__gtTunerPerf.getRafCount(),
    );
    expect(hiddenConnectedRaf, 'Hidden connected Tuner continued running RAF polling').toBeLessThanOrEqual(2);

    // Restore visibility & stop tuner cleanly -> returns to settled idle with zero runaway RAF
    await page.evaluate(() => {
      (window as unknown as { __gtTunerPerf: { setHidden: (b: boolean) => void } }).__gtTunerPerf.setHidden(false);
    });
    await page.getByRole('button', { name: 'Stop Tuner' }).click();
    await expect(startBtn).toBeVisible();
    await page.waitForTimeout(200);
    await page.evaluate(() =>
      (window as unknown as { __gtTunerPerf: { resetRafCount: () => void } }).__gtTunerPerf.resetRafCount(),
    );
    await page.waitForTimeout(600);
    const stoppedIdleRaf = await page.evaluate(() =>
      (window as unknown as { __gtTunerPerf: { getRafCount: () => number } }).__gtTunerPerf.getRafCount(),
    );
    expect(stoppedIdleRaf, 'Stopped Tuner leaked RAF loop').toBeLessThanOrEqual(6);

    errors.assertClean();
  });

  test('AUD-PERF-006: 150-bar tab in Tab Builder & Tab Player stays virtualized and bounded in DOM node count', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await page.addInitScript(() => {
      const now = new Date().toISOString();
      const bars = Array.from({ length: 150 }, (_, barIndex) => ({
        index: barIndex,
        barNumber: barIndex + 1,
        stepsPerBar: 16,
        beats: 4,
        beatType: 4,
        ...(barIndex === 0 ? { section: 'Intro' } : {}),
        ...(barIndex === 139 ? { section: 'Solo Finale' } : {}),
        columns: Array.from({ length: 16 }, (__, stepInBar) => ({
          id: `b-${barIndex}-${stepInBar}`,
          barIndex,
          stepInBar,
          notes:
            stepInBar % 4 === 0
              ? [
                  {
                    stringIndex: 5,
                    fret: (barIndex + stepInBar) % 12,
                    midiNote: 40 + ((barIndex + stepInBar) % 12),
                    durationSteps: 2,
                  },
                ]
              : [],
        })),
      }));

      window.localStorage.setItem(
        'guitarist_tools_tab_library_fallback_v1',
        JSON.stringify({
          version: 1,
          folders: [],
          tabs: [
            {
              id: 'perf-tab-150',
              title: 'Perf 150-Bar Stress Tab',
              artist: 'QA',
              folderId: null,
              bpm: 240,
              tuning: {
                stringCount: 6,
                presetId: '6-standard',
                midiNotes: [64, 59, 55, 50, 45, 40],
              },
              bars,
              createdAt: now,
              updatedAt: now,
            },
          ],
        }),
      );

      const stanza = [
        'e|---0---|---0---|---0---|---0---|---0---|',
        'B|---0---|---0---|---0---|---0---|---0---|',
        'G|---1---|---1---|---1---|---1---|---1---|',
        'D|---2---|---2---|---2---|---2---|---2---|',
        'A|---2---|---2---|---2---|---2---|---2---|',
        'E|---0---|---0---|---0---|---0---|---0---|',
      ].join('\n');
      const ascii150 = Array.from({ length: 30 }, () => stanza).join('\n\n');

      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({
          version: 2,
          sessions: [],
          bpmLogs: [],
          practiceActivities: [],
          customWorkouts: [
            {
              id: 'w-perf-150',
              name: '150-Bar Player Benchmark',
              description: 'Benchmarks TabPlayer virtualization',
              blocks: [
                {
                  id: 'blk-perf-150',
                  exerciseId: 'ex-perf-150',
                  title: '150-Bar Reference Tab',
                  subtitle: '',
                  category: 'rhythm',
                  mode: 'timer',
                  durationMin: 5,
                  defaultBpm: 120,
                  subdivision: 1,
                  beatsPerBar: 4,
                  cues: [],
                  tab: ascii150,
                },
              ],
            },
          ],
        }),
      );
    });

    // 1. Tab Builder Editor with 150 bars keeps rendered bars & total DOM nodes bounded
    await gotoAppRoute(page, '#/tabs?tab=perf-tab-150');
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await page.waitForTimeout(150);

    const builderMetrics = await page.evaluate(() => ({
      renderedBars: document.querySelectorAll('[data-bar-staff="true"]').length,
      totalDomNodes: document.body.querySelectorAll('*').length,
    }));
    expect(builderMetrics.renderedBars).toBeGreaterThan(0);
    expect(
      builderMetrics.renderedBars,
      `Tab Builder rendered ${builderMetrics.renderedBars}/150 bars without virtualization`,
    ).toBeLessThan(70);
    expect(
      builderMetrics.totalDomNodes,
      `Tab Builder DOM bloated to ${builderMetrics.totalDomNodes} nodes`,
    ).toBeLessThan(11000);

    // 1b. Scroll down inside virtualized 150-bar Tab Builder -> mounts lower bars cleanly without blanking
    const midScrollResult = await page.evaluate(async () => {
      const scrollContainer =
        Array.from(document.querySelectorAll<HTMLElement>('*')).find((el) => {
          const oy = getComputedStyle(el).overflowY;
          return (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 200;
        }) ?? document.scrollingElement ?? document.documentElement;
      const targetTop = Math.floor(scrollContainer.scrollHeight * 0.45);
      scrollContainer.scrollTo({ top: targetTop, behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
      await new Promise((r) => setTimeout(r, 80));
      return {
        barsCount: document.querySelectorAll('[data-bar-staff="true"]').length,
        hasBar0: document.querySelector('[data-bar-idx="0"]') !== null,
        maxBarIdx: Math.max(
          ...Array.from(document.querySelectorAll<HTMLElement>('[data-bar-idx]')).map((el) =>
            Number(el.dataset.barIdx),
          ),
        ),
      };
    });
    expect(midScrollResult.barsCount).toBeGreaterThan(0);
    expect(midScrollResult.barsCount).toBeLessThan(90);
    expect(midScrollResult.hasBar0).toBe(false);
    expect(midScrollResult.maxBarIdx).toBeGreaterThan(45);

    // 1c. Offscreen section jump ('Solo Finale' @ Bar 140) mounts Bar 140 & scrolls into view
    const sectionSelect = page.getByLabel('Jump to section');
    await expect(sectionSelect).toBeVisible();
    await sectionSelect.selectOption('139');
    const bar140 = page.locator('[data-bar-idx="139"]');
    await expect(bar140).toBeVisible();
    await expect(bar140).toBeInViewport();

    // Seek playhead to Bar 140 via Enter, jump back to Intro (unmounting Bar 140), then start Play -> re-pins & advances cleanly!
    await page.getByRole('button', { name: /^Bar 140, step 1, string E,/ }).click();
    await page.keyboard.press('Enter');
    await sectionSelect.selectOption('0');
    await expect(bar140).toHaveCount(0);

    await page.getByRole('button', { name: /^Play/i }).first().click();
    await expect(bar140).toBeVisible();
    await expect(bar140).toBeInViewport();
    await expect(bar140.locator('[class*="colPlaying"]')).toBeVisible();
    await page.getByRole('button', { name: /Pause|Stop/i }).first().click();

    // 1d. Playback advances smoothly across a system boundary via imperative cursor updates
    await page.getByRole('button', { name: /^Bar 140, step 1, string E,/ }).click();
    await sectionSelect.selectOption('0');
    await expect(page.locator('[data-system-index="0"]')).toBeVisible();
    const lastSys0BarIdx = await page.evaluate(() => {
      const sys0 = document.querySelector('[data-system-index="0"]');
      const barsInSys0 = sys0?.querySelectorAll<HTMLElement>('[data-bar-idx]') ?? [];
      const lastBar = barsInSys0[barsInSys0.length - 1];
      return lastBar ? Number(lastBar.dataset.barIdx) : -1;
    });
    expect(lastSys0BarIdx).toBeGreaterThanOrEqual(0);
    await page
      .getByRole('button', { name: new RegExp(`^Bar ${lastSys0BarIdx + 1}, step 13, string E,`) })
      .click();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /^Play/i }).first().click();
    await expect(page.locator('[data-system-index="1"] [class*="colPlaying"]')).toBeVisible();
    await page.getByRole('button', { name: /Pause|Stop/i }).first().click();

    // 2. Tab Player inside Session view with 150 bars keeps systems virtualized inside scroll viewport
    await gotoAppRoute(page, '#/session/w-perf-150');
    const viewport = page.locator('[data-tab-scroll-viewport="true"]');
    await expect(viewport).toBeVisible();
    await viewport.locator('[data-system-idx]').first().waitFor({ state: 'visible' });
    await page.waitForTimeout(150);

    const playerMetrics = await page.evaluate(() => ({
      renderedSystems: document.querySelectorAll('[data-tab-scroll-viewport="true"] [data-system-idx]').length,
      totalDomNodes: document.body.querySelectorAll('*').length,
    }));
    expect(playerMetrics.renderedSystems).toBeGreaterThan(0);
    expect(
      playerMetrics.renderedSystems,
      `Tab Player rendered ${playerMetrics.renderedSystems} systems (unvirtualized 150 bars ~= 38 systems)`,
    ).toBeLessThanOrEqual(16);
    expect(
      playerMetrics.totalDomNodes,
      `Tab Player DOM bloated to ${playerMetrics.totalDomNodes} nodes`,
    ).toBeLessThan(4500);

    errors.assertClean();
  });

  test('AUD-PERF-012: Landing page keeps CLS < 0.05 and lazy-hydrates below-the-fold mocks on scroll', async ({
    page,
  }) => {
    const errors = attachErrorWatchers(page);
    await page.addInitScript(() => {
      window.localStorage.setItem('color-scheme', 'dark');
      let clsTotal = 0;
      const clsEntries: Array<{ value: number; sources: string[] }> = [];
      (window as unknown as Record<string, unknown>).__gtLandingPerf = {
        getCls: () => clsTotal,
        getEntries: () => clsEntries,
      };
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as Array<
            PerformanceEntry & {
              hadRecentInput?: boolean;
              value?: number;
              sources?: Array<{ node?: Element | null }>;
            }
          >) {
            if (!entry.hadRecentInput && typeof entry.value === 'number') {
              clsTotal += entry.value;
              if (entry.value > 0.001) {
                clsEntries.push({
                  value: Number(entry.value.toFixed(4)),
                  sources: (entry.sources ?? []).map((s) =>
                    s.node ? `${s.node.tagName}.${String(s.node.className ?? '')}` : 'null',
                  ),
                });
              }
            }
          }
        });
        obs.observe({ type: 'layout-shift', buffered: true });
      } catch {
        // Unsupported observer type.
      }
    });

    await page.goto('/');
    await expect(page.locator('[data-hero-mock="songs"] .gms-slider').first()).toBeVisible();

    // At initial load (y=0), inactive Hero panels and deep below-the-fold Spotlights remain unhydrated
    const initialState = await page.evaluate(() => ({
      heroSongsHydrated: document.querySelectorAll('[data-hero-mock="songs"] .gm-stage').length,
      heroRigsChildren: document.querySelector('[data-hero-mock="rigs"]')?.children.length ?? -1,
      analyticsChildren:
        document.querySelector('[data-app-mock="analytics"]')?.children.length ?? -1,
      scalesCompactChildren:
        document.querySelector('[data-app-mock="scales-compact"]')?.children.length ?? -1,
    }));
    expect(initialState.heroSongsHydrated).toBe(1);
    expect(initialState.heroRigsChildren).toBe(0);
    expect(initialState.analyticsChildren).toBe(0);
    expect(initialState.scalesCompactChildren).toBe(0);

    // Clicking inactive Hero tab lazily hydrates it immediately
    await page.click('[data-showcase-tab="rigs"]');
    await expect(page.locator('[data-hero-mock="rigs"] .gm-stage')).toBeVisible();

    // Wait > 500ms past the click so Chromium counts any lazy-hydration shift as non-input CLS
    await page.waitForTimeout(550);

    // Scroll to below-the-fold Feature 01 Songs Studio (.gms-slider) & Spotlight mocks and verify hydration
    const featureSongs = page.locator('[data-app-mock="songs"]:not([data-hero-mock])');
    await featureSongs.scrollIntoViewIfNeeded();
    await expect(featureSongs.locator('.gms-slider').first()).toBeVisible();
    expect(await featureSongs.locator('.gms-slider').count()).toBeGreaterThanOrEqual(3);

    const analytics = page.locator('[data-app-mock="analytics"]');
    await analytics.scrollIntoViewIfNeeded();
    await expect(analytics.locator('[data-frontier-idx]').first()).toBeVisible();

    const compactScales = page.locator('[data-app-mock="scales-compact"]');
    await compactScales.scrollIntoViewIfNeeded();
    await expect(compactScales.locator('.gmsc-card')).toBeVisible();

    await page.waitForTimeout(200);
    const { cls, entries } = await page.evaluate(() => {
      const perf = (
        window as unknown as {
          __gtLandingPerf: {
            getCls: () => number;
            getEntries: () => Array<{ value: number; sources: string[] }>;
          };
        }
      ).__gtLandingPerf;
      return { cls: perf.getCls(), entries: perf.getEntries() };
    });
    expect(
      cls,
      `Landing page CLS exceeded 0.05 (got ${cls.toFixed(4)}, entries=${JSON.stringify(entries)})`,
    ).toBeLessThan(0.05);

    errors.assertClean();
  });
});
