import { expect, test, type Locator, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function seedAdvancedGuitarProfile(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (!window.localStorage.getItem('guitarist_tools_v2_data')) {
      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } }),
      );
    }
  });
}

async function openRightClickMenu(page: Page, target: Locator, menu: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await target.hover();
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await expect(menu).toBeVisible();
}

async function assertInsideViewport(page: Page, locator: Locator, label: string, minWidth = 180): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, `${label} bounding box`).not.toBeNull();
  const vp = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
    const navRect = nav ? nav.getBoundingClientRect() : null;
    const isBottomNav = navRect !== null && navRect.height > 0 && navRect.bottom >= window.innerHeight - 8;
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      maxBottom: isBottomNav ? navRect.top : window.innerHeight,
    };
  });
  expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(minWidth);
  expect(box!.x, `${label} left edge`).toBeGreaterThanOrEqual(-1);
  expect(box!.y, `${label} top edge`).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width, `${label} right edge`).toBeLessThanOrEqual(vp.width + 1);
  expect(box!.y + box!.height, `${label} bottom edge`).toBeLessThanOrEqual(vp.maxBottom + 1);
}

test.describe('Batch 5 Regression Audit (AUD-021..AUD-024)', () => {
  test('AUD-021: TabToolsPopover, MetronomePopoverControl, and BarContextMenu stay unclipped and unsquished across desktop viewports', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    for (const viewport of [
      { width: 1280, height: 820 },
      { width: 820, height: 700 },
    ]) {
      await page.setViewportSize(viewport);
      await gotoAppRoute(page, '#/tabs?tab=starter-tab-gallop');
      await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

      // 1. TabToolsPopover stays within viewport and un-squished
      const toolsBtn = page.getByRole('button', { name: /^Tools$/i }).first();
      await expect(toolsBtn).toBeVisible();
      await toolsBtn.click();
      const toolsPopover = page.locator('[role="dialog"][aria-label="Bar and score tools"]:popover-open');
      await expect(toolsPopover).toBeVisible();
      await assertInsideViewport(page, toolsPopover, `TabToolsPopover ${viewport.width}x${viewport.height}`, 240);
      await page.keyboard.press('Escape');
      await expect(toolsPopover).toBeHidden();
      await expect(toolsBtn).toHaveAttribute('aria-expanded', 'false');

      // 2. MetronomePopoverControl opens via disclosure, fits cleanly, and restores focus on Escape
      const metBtn = page.getByRole('button', { name: /Configure metronome beats/i }).first();
      await expect(metBtn).toHaveAttribute('aria-expanded', 'false');
      await metBtn.click();
      await expect(metBtn).toHaveAttribute('aria-expanded', 'true');
      const metPopover = page.locator('[role="dialog"]:popover-open').first();
      await expect(metPopover).toBeVisible();
      await assertInsideViewport(page, metPopover, `MetronomePopoverControl ${viewport.width}x${viewport.height}`, 220);
      await page.keyboard.press('Escape');
      await expect(metPopover).toBeHidden();
      await expect(metBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(metBtn).toBeFocused();

      // 3. BarContextMenu opens at right edge without squishing and stays clear of viewport/mobile-nav
      const lastBar = page.locator('[data-bar-staff="true"]').last();
      const barMenu = page.locator('[popover]:popover-open').filter({ has: page.getByRole('menu') }).first();
      await openRightClickMenu(page, lastBar, barMenu);
      await assertInsideViewport(page, barMenu, `BarContextMenu ${viewport.width}x${viewport.height}`, 180);
      await page.keyboard.press('Escape');
      await expect(barMenu).toBeHidden();
    }

    errors.assertClean();
  });

  test('AUD-021: Mobile coarse targets >= 44px, landscape popovers fit, RhythmSyncMonitor sliders align, and Study .preview isolates overscroll', async ({
    browser,
  }) => {
    // 1. Mobile portrait with real coarse pointer (hasTouch + isMobile)
    const portraitCtx = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
    });
    try {
      const page = await portraitCtx.newPage();
      await stubExternalNetwork(page);
      await seedAdvancedGuitarProfile(page);
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);

      // Verify @media (pointer: coarse) is active and StudyToolbar targets >= 44px
      const coarseActive = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
      expect(coarseActive).toBe(true);

      await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');
      const controlsBtn = page.getByRole('button', { name: 'Controls' }).first();
      await expect(controlsBtn).toBeVisible();
      await controlsBtn.click();

      const minHeights = await page.evaluate(() => {
        const readHeights = (selector: string) =>
          Array.from(document.querySelectorAll<HTMLElement>(selector))
            .filter((el) => el.getBoundingClientRect().height > 0)
            .map((el) => el.getBoundingClientRect().height);
        return {
          tbBtns: readHeights('[class*="tbBtn"]'),
          speedPills: readHeights('[class*="speedPill"]'),
        };
      });
      expect(minHeights.tbBtns.length).toBeGreaterThan(0);
      for (const h of minHeights.tbBtns) expect(h).toBeGreaterThanOrEqual(43.5);
      expect(minHeights.speedPills.length).toBeGreaterThan(0);
      for (const h of minHeights.speedPills) expect(h).toBeGreaterThanOrEqual(43.5);

      // TabBuilder coarse buttons >= 44px
      await gotoAppRoute(page, '#/tabs');
      await page.getByRole('button', { name: /New Tab/i }).first().click();
      await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
      const tabToolbarHeights = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('[class*="mobileToolbarHost"] [class*="tbBtn"]'))
          .filter((el) => el.getBoundingClientRect().height > 0)
          .map((el) => el.getBoundingClientRect().height),
      );
      expect(tabToolbarHeights.length).toBeGreaterThan(0);
      for (const h of tabToolbarHeights) expect(h).toBeGreaterThanOrEqual(43.5);

      errors.assertClean();
    } finally {
      await portraitCtx.close();
    }

    // 2. Mobile landscape viewport check
    const landCtx = await browser.newContext({
      viewport: { width: 852, height: 393 },
      hasTouch: true,
      isMobile: true,
    });
    try {
      const page = await landCtx.newPage();
      await stubExternalNetwork(page);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/tabs?tab=starter-tab-gallop');
      await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
      const metBtn = page.getByRole('button', { name: /Configure metronome beats/i }).first();
      if (await metBtn.isVisible()) {
        await metBtn.click();
        const metPopover = page.locator('[role="dialog"]:popover-open').first();
        await expect(metPopover).toBeVisible();
        await assertInsideViewport(page, metPopover, 'MetronomePopoverControl landscape', 220);
        await page.keyboard.press('Escape');
      }

      errors.assertClean();
    } finally {
      await landCtx.close();
    }

    // 3. Desktop RhythmSyncMonitor Timing grid directly below Waveform & above Metronome + StudyEditor .preview overscroll
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    try {
      const page = await desktopCtx.newPage();
      await stubExternalNetwork(page);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
      const alignment = await page.evaluate(() => {
        const scope = document.querySelector<HTMLElement>('[class*="scopeCard"]');
        const timing = document.querySelector<HTMLElement>('[class*="telemetryCard"]');
        const metronome = document.querySelector<HTMLElement>('[class*="controlCard"]');
        if (!scope || !timing || !metronome) return null;
        const scopeRect = scope.getBoundingClientRect();
        const timingRect = timing.getBoundingClientRect();
        const metronomeRect = metronome.getBoundingClientRect();
        const boxes = Array.from(timing.querySelectorAll<HTMLElement>('[class*="metricBox"]'));
        const rowTops = new Set(boxes.map((b) => Math.round(b.getBoundingClientRect().top)));
        return {
          timingBelowScope: timingRect.top >= scopeRect.bottom - 1,
          metronomeBelowTiming: metronomeRect.top >= timingRect.bottom - 1,
          metricCount: boxes.length,
          singleRow: rowTops.size === 1,
          overflows: timing.scrollWidth > timing.clientWidth + 1,
        };
      });
      expect(alignment).not.toBeNull();
      expect(alignment!.timingBelowScope).toBe(true);
      expect(alignment!.metronomeBelowTiming).toBe(true);
      expect(alignment!.metricCount).toBe(4);
      expect(alignment!.singleRow).toBe(true);
      expect(alignment!.overflows).toBe(false);

      // StudyEditor .preview overscroll-behavior: contain
      await gotoAppRoute(page, '#/exercises?edit=new');
      await page.locator('[class*="preview"]').first().waitFor({ state: 'visible' });
      const overscroll = await page.evaluate(() => {
        const preview = document.querySelector<HTMLElement>('[class*="preview"]');
        if (!preview) return null;
        const cs = window.getComputedStyle(preview);
        return { x: cs.overscrollBehaviorX, y: cs.overscrollBehaviorY };
      });
      expect(overscroll).not.toBeNull();
      expect(overscroll!.y).toBe('contain');

      errors.assertClean();
    } finally {
      await desktopCtx.close();
    }
  });

  test('AUD-022: ARIA disclosure/speed-reset labels, mobile sheet aria-haspopup, and ChromaticTuner live-region isolation', async ({
    browser,
    page,
  }) => {
    await stubExternalNetwork(page);
    await seedAdvancedGuitarProfile(page);
    const errors = attachErrorWatchers(page);

    // 1. Desktop speed-reset WCAG 2.5.3 Label in Name & StudyPlayer disclosures without aria-pressed
    await page.setViewportSize({ width: 1280, height: 820 });
    await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');
    const studyTempoBtn = page.getByRole('button', { name: /^Tempo$/i }).first();
    await expect(studyTempoBtn).toHaveAttribute('aria-expanded', 'true');
    expect(await studyTempoBtn.getAttribute('aria-pressed')).toBeNull();
    const studyToolbar = page.getByRole('toolbar', { name: 'Tempo, meter, and sections' });
    const studySpeedReset = studyToolbar.getByRole('button', { name: /100%/i }).first();
    const studySpeedAria = await studySpeedReset.getAttribute('aria-label');
    expect(studySpeedAria).toContain('100%');
    expect(studySpeedAria!.length).toBeGreaterThan('100%'.length);
    await studyTempoBtn.click();
    await expect(studyTempoBtn).toHaveAttribute('aria-expanded', 'false');
    await studyTempoBtn.click();
    await expect(studyTempoBtn).toHaveAttribute('aria-expanded', 'true');

    const studyMetBtn = page.getByRole('button', { name: /^Metronome$/i }).first();
    await expect(studyMetBtn).toHaveAttribute('aria-expanded', 'false');
    expect(await studyMetBtn.getAttribute('aria-pressed')).toBeNull();

    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    const tabSpeedReset = page.getByRole('button', { name: /100%.*reset speed/i }).first();
    await expect(tabSpeedReset).toBeVisible();
    expect(await tabSpeedReset.getAttribute('aria-label')).toContain('100%');

    // ChromaticTuner 60 Hz readout omits aria-live while separate status live region exists
    await gotoAppRoute(page, '#/tools?tool=tuner');
    const tunerLive = await page.evaluate(() => ({
      statusRowLive: document.querySelector('[class*="statusRow"]')?.getAttribute('aria-live') ?? null,
      liveRegionCount: document.querySelectorAll('[role="status"][aria-live="polite"][aria-atomic="true"]').length,
    }));
    expect(tunerLive.statusRowLive).toBeNull();
    expect(tunerLive.liveRegionCount).toBeGreaterThan(0);

    errors.assertClean();

    // 2. Mobile disclosure & MobileActionSheet trigger attributes across pages
    const mobileCtx = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15',
    });
    try {
      const mp = await mobileCtx.newPage();
      await stubExternalNetwork(mp);
      await seedAdvancedGuitarProfile(mp);
      await installDesktopHarness(mp);
      const mErrors = attachErrorWatchers(mp);

      // StudyToolbar mobile controls disclosure
      await gotoAppRoute(mp, '#/exercises?tab=study-guitar-meshuggah');
      const controlsBtn = mp.getByRole('button', { name: 'Controls' }).first();
      await expect(controlsBtn).toHaveAttribute('aria-expanded', 'false');
      expect(await controlsBtn.getAttribute('aria-pressed')).toBeNull();

      // TodayPage sheet trigger
      await gotoAppRoute(mp, '#/');
      const todaySheetBtn = mp.getByRole('button', { name: 'More actions' }).first();
      await expect(todaySheetBtn).toHaveAttribute('aria-haspopup', 'dialog');
      await expect(todaySheetBtn).toHaveAttribute('aria-expanded', 'false');
      await todaySheetBtn.click();
      await expect(todaySheetBtn).toHaveAttribute('aria-expanded', 'true');
      await mp.keyboard.press('Escape');

      // RigBuilderPage sheet trigger
      await gotoAppRoute(mp, '#/rig-builder');
      const rigSheetBtn = mp.getByRole('button', { name: 'Preset actions' }).first();
      await expect(rigSheetBtn).toHaveAttribute('aria-haspopup', 'dialog');
      await expect(rigSheetBtn).toHaveAttribute('aria-expanded', 'false');
      await rigSheetBtn.click();
      await expect(rigSheetBtn).toHaveAttribute('aria-expanded', 'true');
      await mp.keyboard.press('Escape');

      // WorkoutsPage sheet trigger (create a routine if empty so routine toolbar mounts)
      await gotoAppRoute(mp, '#/workouts');
      const newRoutineBtn = mp.getByRole('button', { name: /New Routine/i }).first();
      if (await newRoutineBtn.isVisible()) {
        await newRoutineBtn.click();
      }
      const workoutSheetBtn = mp.getByRole('button', { name: 'Routine actions' }).first();
      await expect(workoutSheetBtn).toHaveAttribute('aria-haspopup', 'dialog');
      await expect(workoutSheetBtn).toHaveAttribute('aria-expanded', 'false');
      await workoutSheetBtn.click();
      await expect(workoutSheetBtn).toHaveAttribute('aria-expanded', 'true');
      await mp.keyboard.press('Escape');

      // TabBuilderPage sheet trigger + MobileTabToolbar disclosure
      await mp.goto('/app.html#/tabs', { waitUntil: 'domcontentloaded' });
      await mp.locator('h1').first().waitFor({ state: 'visible' });
      await mp.getByRole('button', { name: /New Tab/i }).first().click();
      await mp.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
      const tabSheetBtn = mp.getByRole('button', { name: 'Tab actions' }).first();
      await expect(tabSheetBtn).toHaveAttribute('aria-haspopup', 'dialog');
      await expect(tabSheetBtn).toHaveAttribute('aria-expanded', 'false');

      const tabDrawerBtn = mp.locator('[class*="mobileToolbarHost"] button[aria-expanded]').first();
      await expect(tabDrawerBtn).toHaveAttribute('aria-expanded', 'false');
      expect(await tabDrawerBtn.getAttribute('aria-pressed')).toBeNull();

      // MobileSongsStudio sheet triggers
      await gotoAppRoute(mp, '#/track-extraction');
      const syncSheetBtn = mp.getByRole('button', { name: 'Sync' }).first();
      await expect(syncSheetBtn).toHaveAttribute('aria-haspopup', 'dialog');
      await expect(syncSheetBtn).toHaveAttribute('aria-expanded', 'false');
      await syncSheetBtn.click();
      await expect(syncSheetBtn).toHaveAttribute('aria-expanded', 'true');
      await mp.keyboard.press('Escape');

      mErrors.assertClean();
    } finally {
      await mobileCtx.close();
    }
  });

  test('AUD-023: ExercisesPage preserves cross-instrument deep links with switch action and clears invalid ?edit= cleanly', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width: 1280, height: 820 });

    // Start explicitly in guitar mode and open a bass-only exercise deep link.
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } }),
      );
    });
    await gotoAppRoute(page, '#/exercises?tab=bass-patterns');
    await expect(page).toHaveURL(/#\/exercises\?tab=bass-patterns/);

    const notice = page.getByRole('status').filter({ hasText: /Bass/i }).first();
    await expect(notice).toBeVisible();
    await notice.getByRole('button').first().click();
    await expect(page.getByRole('heading', { name: /Interval Sequences|Bass Patterns/i })).toBeVisible();

    // Nonexistent ?edit=<id> clears param cleanly and shows notice instead of opening broken editor.
    await gotoAppRoute(page, '#/exercises?edit=nonexistent-study-id-999');
    await expect(page).toHaveURL(/#\/exercises$/);
    const invalidNotice = page.getByRole('status').first();
    await expect(invalidNotice).toBeVisible();

    errors.assertClean();
  });

  test('AUD-024: TabSheetView and TabBuilderCanvas preserve active playhead classes across React re-renders', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await seedAdvancedGuitarProfile(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width: 1280, height: 820 });

    // 1. TabSheetView: start StudyPlayer, verify active playhead lane/staff, toggle Loop -> playhead must stay visible!
    await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');
    const studyToolbar = page.getByRole('toolbar', { name: 'Tab player controls' });
    const countInBtn = studyToolbar.getByRole('button', { name: /Count-In/i });
    if ((await countInBtn.getAttribute('aria-pressed')) === 'true') {
      await countInBtn.click();
    }
    await studyToolbar.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForSelector('[data-playhead="true"]', { timeout: 5000 });

    const studyLoopBtn = studyToolbar.getByRole('button', { name: /Loop/i });
    await studyLoopBtn.click();
    await studyLoopBtn.click();

    const sheetPlayhead = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-playhead="true"]');
      if (!el) return null;
      return {
        tag: el.tagName,
        hasActiveClass: Array.from(el.classList).some((c) => /Active/.test(c)),
      };
    });
    expect(sheetPlayhead).not.toBeNull();
    expect(sheetPlayhead!.hasActiveClass).toBe(true);
    await studyToolbar.getByRole('button', { name: 'Stop', exact: true }).click();

    // 2. TabBuilderCanvas: create/open new tab with notes, start Play, wait for [data-playhead="true"], toggle Loop (React re-render), check colPlaying preserved!
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    const tbPlay = page.getByRole('button', { name: /^Play$/i }).first();
    await tbPlay.click();
    await page.waitForSelector('[data-play-lane][data-playhead="true"]', { timeout: 5000 });

    const tbLoop = page.getByRole('button', { name: /Loop/i }).first();
    await tbLoop.click();
    await tbLoop.click();

    const builderPlayhead = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-play-lane][data-playhead="true"]');
      if (!el) return null;
      return {
        hasPlayingClass: Array.from(el.classList).some((c) => c.includes('colPlaying')),
      };
    });
    expect(builderPlayhead).not.toBeNull();
    expect(builderPlayhead!.hasPlayingClass).toBe(true);
    await page.getByRole('button', { name: /^Stop$/i }).first().click();

    errors.assertClean();
  });
});
