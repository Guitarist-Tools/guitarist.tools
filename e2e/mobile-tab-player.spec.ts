import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

type AppearancePreset = 'studio' | 'walnut' | 'manuscript';

const TAB_ID = 'mobile-scroll-tab-40';
const WORKOUT_ID = 'w-mobile-tab-40';

async function initPreset(page: Page, preset: AppearancePreset): Promise<void> {
  const scheme = preset === 'manuscript' ? 'light' : 'dark';
  await page.emulateMedia({ colorScheme: scheme });
  await page.addInitScript((p: AppearancePreset) => {
    window.localStorage.setItem('color-scheme', p);
  }, preset);
}

/** Seeds a deterministic 40-bar tab (with "Verse 2" at bar 25) in both Tab Library and Session Reference Card. */
async function seedFortyBarTabAndWorkout(page: Page): Promise<void> {
  await page.addInitScript(
    ({ tabId, workoutId }) => {
      const now = new Date().toISOString();
      const bars = Array.from({ length: 40 }, (_, i) => ({
        index: i,
        barNumber: i + 1,
        stepsPerBar: 8,
        beats: 4,
        beatType: 4,
        section: i === 0 ? 'Intro' : i === 24 ? 'Verse 2' : undefined,
        columns: Array.from({ length: 8 }, (_, s) => ({
          id: `mbar-${i}-${s}`,
          barIndex: i,
          stepInBar: s,
          isPalmMuted: true,
          notes: [
            { stringIndex: 5, fret: 12, midiNote: 52, durationSteps: 1, technique: 'pm' },
            { stringIndex: 4, fret: 14, midiNote: 59, durationSteps: 1, technique: 'pm' },
          ],
        })),
      }));

      window.localStorage.setItem(
        'guitarist_tools_tab_library_fallback_v1',
        JSON.stringify({
          version: 1,
          folders: [],
          tabs: [
            {
              id: tabId,
              title: 'Mobile Scroll Riff 40',
              artist: 'Regression Suite',
              folderId: null,
              bpm: 132,
              tuning: { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] },
              bars,
              createdAt: now,
              updatedAt: now,
            },
          ],
        }),
      );

      const stanza = [
        'e|--------|--------|--------|--------|',
        'B|--------|--------|--------|--------|',
        'G|--------|--------|--------|--------|',
        'D|--------|--------|--------|--------|',
        'A|-14--14-|-14--14-|-14--14-|-14--14-|',
        'E|-12--12-|-12--12-|-12--12-|-12--12-|',
      ].join('\n');
      const ascii40 = Array.from({ length: 10 }, () => stanza).join('\n\n');

      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({
          version: 2,
          sessions: [],
          bpmLogs: [],
          practiceActivities: [],
          customWorkouts: [
            {
              id: workoutId,
              name: 'Mobile Tab Player 40-Bar',
              description: 'Regression workout for mobile TabPlayer sticky controls',
              blocks: [
                {
                  id: 'blk-mobile-40',
                  exerciseId: 'ex-mobile-40',
                  title: '40-Bar Riff Reference',
                  subtitle: '',
                  category: 'rhythm',
                  mode: 'timer',
                  durationMin: 5,
                  defaultBpm: 132,
                  subdivision: 1,
                  beatsPerBar: 4,
                  cues: ['Keep palm mute tight across bars 23–27'],
                  tab: ascii40,
                },
              ],
            },
          ],
        }),
      );
    },
    { tabId: TAB_ID, workoutId: WORKOUT_ID },
  );
}

async function assertAxeClean(page: Page, label: string): Promise<void> {
  const a11y = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = a11y.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(severe, `[${label}] WCAG 2.1 AA violations`).toEqual([]);
}

async function assertControlsVisibleAndTappable(
  page: Page,
  toolbarSelector: string,
  minTopY: number,
  maxBottomY: number,
  contextLabel: string,
): Promise<void> {
  const toolbar = page.locator(toolbarSelector);
  await expect(toolbar, `[${contextLabel}] sticky toolbar visible`).toBeVisible();

  const playBtn = toolbar.getByRole('button', { name: /^Play$/i });
  const stopBtn = toolbar.getByRole('button', { name: /^Stop$/i });
  await expect(playBtn, `[${contextLabel}] Play button visible`).toBeVisible();
  await expect(stopBtn, `[${contextLabel}] Stop button visible`).toBeVisible();

  const playBox = await playBtn.boundingBox();
  const stopBox = await stopBtn.boundingBox();
  expect(playBox, `[${contextLabel}] Play boundingBox`).not.toBeNull();
  expect(stopBox, `[${contextLabel}] Stop boundingBox`).not.toBeNull();

  // Strictly below safe-area-inset-top and strictly above bottom nav / viewport edge
  expect(playBox!.y, `[${contextLabel}] Play y >= ${minTopY}`).toBeGreaterThanOrEqual(minTopY);
  expect(stopBox!.y, `[${contextLabel}] Stop y >= ${minTopY}`).toBeGreaterThanOrEqual(minTopY);
  expect(
    playBox!.y + playBox!.height,
    `[${contextLabel}] Play bottom <= ${maxBottomY}`,
  ).toBeLessThanOrEqual(maxBottomY);
  expect(
    stopBox!.y + stopBox!.height,
    `[${contextLabel}] Stop bottom <= ${maxBottomY}`,
  ).toBeLessThanOrEqual(maxBottomY);

  // Touch target >= 44px
  expect(playBox!.height, `[${contextLabel}] Play height >= 44px`).toBeGreaterThanOrEqual(44);
  expect(stopBox!.height, `[${contextLabel}] Stop height >= 44px`).toBeGreaterThanOrEqual(44);
  expect(stopBox!.width, `[${contextLabel}] Stop width >= 44px`).toBeGreaterThanOrEqual(44);

  // Zero horizontal overflow
  const overflowX = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflowX, `[${contextLabel}] zero horizontal overflow`).toBeLessThanOrEqual(1);

  // Start playback -> Play becomes Pause, Stop becomes active -> click Stop -> Pause returns to Play
  await playBtn.click();
  const pauseBtn = toolbar.getByRole('button', { name: /^Pause$/i });
  await expect(pauseBtn, `[${contextLabel}] Pause visible after clicking Play`).toBeVisible();
  await expect(stopBtn, `[${contextLabel}] Stop enabled while playing`).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(stopBtn, `[${contextLabel}] Stop enabled while playing`).toBeEnabled();

  await stopBtn.click();
  await expect(playBtn, `[${contextLabel}] Play restored after clicking Stop`).toBeVisible();
}

test.describe('Mobile Portrait (390x844, iPhone Dynamic Island safe-top 59px)', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  for (const preset of ['studio', 'walnut', 'manuscript'] as const) {
    test(`Tabs view keeps Play & Stop visible below iPhone safe-top while scrolled past bar 25 (${preset})`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initPreset(page, preset);
      await seedFortyBarTabAndWorkout(page);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
      await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

      // Simulate iPhone 15/16 Dynamic Island 59px top safe-area inset via --android-safe-top bridge
      await page.evaluate(() => {
        document.documentElement.style.setProperty('--android-safe-top', '59px');
      });

      // Scroll down deeply so bar 25 ("Verse 2") is in view and top chrome scrolls off
      await page.evaluate(async () => {
        window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.62), behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
      });
      await page.waitForTimeout(100);

      const scrollY = await page.evaluate(() => window.scrollY);
      expect(scrollY).toBeGreaterThan(300);

      const bottomNavTop = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
        return nav ? nav.getBoundingClientRect().top : window.innerHeight;
      });

      await assertControlsVisibleAndTappable(
        page,
        '[data-mobile-tab-toolbar="true"]',
        59,
        bottomNavTop,
        `Portrait Tabs (${preset})`,
      );

      if (preset === 'studio' || preset === 'manuscript') {
        await assertAxeClean(page, `Portrait Tabs (${preset})`);
      }

      errors.assertClean();
    });
  }

  test('Session TabPlayer keeps Play & Stop visible below iPhone safe-top while scrolling a 40-bar tab', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedFortyBarTabAndWorkout(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/session/${WORKOUT_ID}`);
    const scoreViewport = page.locator('[data-tab-scroll-viewport="true"]');
    await expect(scoreViewport).toBeVisible();
    await scoreViewport.locator('[data-system-idx]').first().waitFor({ state: 'visible' });

    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
    });

    // Scroll both the outer window and the internal tab score viewport down past bar 25
    await page.evaluate(async () => {
      const vp = document.querySelector<HTMLElement>('[data-tab-scroll-viewport="true"]');
      if (vp) vp.scrollTop = Math.floor(vp.scrollHeight * 0.65);
      window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.5), behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
    });
    await page.waitForTimeout(100);

    const bottomNavTop = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
      return nav ? nav.getBoundingClientRect().top : window.innerHeight;
    });

    await assertControlsVisibleAndTappable(
      page,
      '[data-tab-player-controls="true"]',
      59,
      bottomNavTop,
      'Portrait Session TabPlayer (studio)',
    );

    // Expanding Controls drawer works without horizontal overflow
    const controlsBtn = page.locator('[data-tab-player-controls="true"]').getByRole('button', { name: /Controls/i });
    await controlsBtn.click();
    const hideBtn = page.locator('[data-tab-player-controls="true"]').getByRole('button', { name: /^Hide$/i });
    await expect(hideBtn).toHaveAttribute('aria-expanded', 'true');
    const drawerOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(drawerOverflow).toBeLessThanOrEqual(1);
    const rowClip = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('[data-tab-player-controls="true"] [role="toolbar"]');
      return row ? row.scrollWidth - row.clientWidth : 0;
    });
    expect(rowClip).toBeLessThanOrEqual(1);
    await assertAxeClean(page, 'Portrait Session TabPlayer Controls Open (studio)');

    // Pressing Escape inside an open Metronome popover closes only the popover, keeping the outer drawer open.
    const controlsHost = page.locator('[data-tab-player-controls="true"]');
    const metronomeConfigBtn = controlsHost.getByRole('button', { name: /Configure metronome beats/i });
    await metronomeConfigBtn.click();
    const metronomePopover = controlsHost.locator('[popover]:popover-open');
    await expect(metronomePopover).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(metronomePopover).toHaveCount(0);
    await expect(hideBtn).toBeVisible();
    await expect(hideBtn).toHaveAttribute('aria-expanded', 'true');

    // Pressing Escape again closes the outer Controls drawer and restores focus to the Controls trigger.
    await hideBtn.focus();
    await page.keyboard.press('Escape');
    await expect(controlsBtn).toBeVisible();
    await expect(controlsBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(controlsBtn).toBeFocused();

    errors.assertClean();
  });

  test('Portrait Tabs view with active GlobalRigBar and 59px safe-top has zero overlap before and after scrolling', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedFortyBarTabAndWorkout(page);
    await page.addInitScript(() => {
      const raw = window.localStorage.getItem('guitarist_tools_v2_data');
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : { version: 2 };
      parsed.globalRigEnabled = true;
      window.localStorage.setItem('guitarist_tools_v2_data', JSON.stringify(parsed));
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
    });

    const rigBar = page.getByRole('region', { name: 'Active global rig' });
    await expect(rigBar).toBeVisible();

    const preScroll = await page.evaluate(() => {
      const rig = document.querySelector('[aria-label="Active global rig"]')?.getBoundingClientRect();
      const toolbar = document.querySelector('[data-mobile-tab-toolbar="true"]')?.getBoundingClientRect();
      return {
        rigBottom: rig?.bottom ?? -1,
        toolbarTop: toolbar?.top ?? -1,
      };
    });
    expect(preScroll.rigBottom).toBeGreaterThan(0);
    expect(preScroll.toolbarTop).toBeGreaterThanOrEqual(preScroll.rigBottom - 1);

    await page.evaluate(async () => {
      window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.62), behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
    });
    await page.waitForTimeout(100);

    const bottomNavTop = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
      return nav ? nav.getBoundingClientRect().top : window.innerHeight;
    });

    await assertControlsVisibleAndTappable(
      page,
      '[data-mobile-tab-toolbar="true"]',
      59,
      bottomNavTop,
      'Portrait Tabs + GlobalRigBar (studio)',
    );

    errors.assertClean();
  });
});

test.describe('Mobile Landscape (844x390, hasTouch)', () => {
  test.use({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
  });

  test('Tabs view keeps Play & Stop pinned in viewport when scrolled past bar 25 in landscape', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedFortyBarTabAndWorkout(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    // Simulate landscape top safe-area inset (capped by --landscape-safe-top to 1.25rem = 20px)
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '20px');
    });

    await page.evaluate(async () => {
      window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.62), behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
    });
    await page.waitForTimeout(100);

    const scrollY = await page.evaluate(() => window.scrollY);
    expect(scrollY).toBeGreaterThan(250);

    await assertControlsVisibleAndTappable(
      page,
      '[data-mobile-tab-toolbar="true"]',
      20,
      390,
      'Landscape Tabs (studio, 20px safe-top)',
    );

    await assertAxeClean(page, 'Landscape Tabs (studio)');
    errors.assertClean();
  });

  test('Session TabPlayer keeps Play & Stop pinned in viewport when scrolled in landscape (manuscript light)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'manuscript');
    await seedFortyBarTabAndWorkout(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/session/${WORKOUT_ID}`);
    const scoreViewport = page.locator('[data-tab-scroll-viewport="true"]');
    await expect(scoreViewport).toBeVisible();
    await scoreViewport.locator('[data-system-idx]').first().waitFor({ state: 'visible' });

    await page.evaluate(async () => {
      const vp = document.querySelector<HTMLElement>('[data-tab-scroll-viewport="true"]');
      if (vp) vp.scrollTop = Math.floor(vp.scrollHeight * 0.65);
      window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.55), behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
    });
    await page.waitForTimeout(100);

    await assertControlsVisibleAndTappable(
      page,
      '[data-tab-player-controls="true"]',
      0,
      390,
      'Landscape Session TabPlayer (manuscript)',
    );

    await assertAxeClean(page, 'Landscape Session TabPlayer (manuscript)');
    errors.assertClean();
  });
});
