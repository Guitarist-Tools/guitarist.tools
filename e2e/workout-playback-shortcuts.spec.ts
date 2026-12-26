import { expect, test } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test('Space follows the active workout player and leaves the countdown alone', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const block = {
      mode: 'timer', durationMin: 5, defaultBpm: 80, subdivision: 1, beatsPerBar: 4, cues: [],
    };
    const studyId = 'study-guitar-articulation';
    const blocks = [
      {
        ...block, id: 'riff', exerciseId: 'riff', title: 'Riff', category: 'rhythm',
        tab: 'e|--------|--------|\nB|--------|--------|\nG|--------|--------|\nD|--------|--------|\nA|--------|--------|\nE|-0--0---|-0--0---|',
      },
      {
        ...block, id: 'legato', exerciseId: 'legato', title: 'Hammer-ons', category: 'legato',
        widget: { type: 'legato', drillId: 'hammer-climb', baseFret: 7, stringIndex: 2 },
      },
      {
        ...block, id: 'study', exerciseId: studyId, title: 'Articulation', category: 'custom',
        widget: { type: 'study', studyId, revision: studyId + '-v2', instrument: 'guitar' },
      },
    ];
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, customWorkouts: [{ id: 'shortcuts', name: 'Playback', blocks }],
    }));
  });
  await gotoAppRoute(page, '#/session/shortcuts');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const heading = page.getByRole('heading', { level: 1 });
  const steps = page.getByTestId('session-header');

  // The exercise countdown starts paused until the user presses Start.
  // The tab and a separate metronome are both visible. Only the tab should play on Space.
  await expect(button('Play')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await heading.click();
  await page.keyboard.press('Space');
  await expect(page.getByTitle('Pause playback (Space)')).toBeVisible();
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();

  // Starting the metronome starts the exercise timer; stopping it pauses the timer (and vice versa).
  await steps.getByRole('button', { name: /Hammer-ons/ }).click();
  await expect(button('Start Timer')).toBeVisible();
  await button('Metronome').click();
  await page.keyboard.press('Space');
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  // Timer Pause stops the metronome
  await button('Pause').click();
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  // Timer Start starts the metronome
  await button('Start Timer').click();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  // Metronome Stop pauses the timer
  await page.keyboard.press('Space');
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();

  // StudyPlayer bidirectionally syncs playback with the session timer (just like Song Practice & Gallop).
  const timerActions = page.getByTestId('session-timer-actions');
  await steps.getByRole('button', { name: /Articulation/ }).click();
  await expect(button('Play')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Pause')).toHaveCount(2);
  await expect(button('Start Timer')).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await expect(button('Pause')).toHaveCount(0);
  // Starting from Start Timer resumes StudyPlayer; timer Pause pauses StudyPlayer; Stop on StudyPlayer pauses the timer.
  await button('Start Timer').click();
  await expect(button('Pause')).toHaveCount(2);
  await timerActions.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(button('Play')).toBeVisible();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await expect(button('Pause')).toHaveCount(0);
  await button('Start Timer').click();
  await expect(button('Pause')).toHaveCount(2);
  await button('Stop').click();
  await expect(button('Play')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await expect(button('Pause')).toHaveCount(0);
});

test('mobile portrait session timer buttons stay on a single row and sync with study playback', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(() => {
    const studyId = 'study-guitar-articulation';
    const blocks = [
      {
        id: 'study',
        exerciseId: studyId,
        title: 'Articulation',
        category: 'custom',
        mode: 'timer',
        durationMin: 30,
        defaultBpm: 90,
        subdivision: 1,
        beatsPerBar: 4,
        cues: [],
        widget: { type: 'study', studyId, revision: studyId + '-v2', instrument: 'guitar' },
      },
    ];
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2,
      globalRigEnabled: true,
      customWorkouts: [{ id: 'mobile-study-session', name: 'Mobile Study', blocks }],
    }));
  });

  await gotoAppRoute(page, '#/session/mobile-study-session');
  const timerActions = page.getByTestId('session-timer-actions');
  await expect(timerActions).toBeVisible();

  for (const width of [393, 320]) {
    await page.setViewportSize({ width, height: 852 });
    const rowMetrics = await timerActions.evaluate((container) => {
      const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'));
      const rects = buttons.map((btn) => btn.getBoundingClientRect());
      const firstTop = rects[0]?.top ?? 0;
      const singleRow = rects.every((r) => Math.abs(r.top - firstTop) <= 2);
      const minWidth = Math.min(...rects.map((r) => r.width));
      const minHeight = Math.min(...rects.map((r) => r.height));
      return {
        count: buttons.length,
        singleRow,
        allTouchTargetsSized: minWidth >= 43.5 && minHeight >= 43.5,
        containerOverflow: container.scrollWidth > container.clientWidth + 1,
        docOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    expect(rowMetrics, `Timer actions row at ${width}px`).toEqual({
      count: 4,
      singleRow: true,
      allTouchTargetsSized: true,
      containerOverflow: false,
      docOverflow: false,
    });
  }

  await page.setViewportSize({ width: 393, height: 852 });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(timerActions.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await timerActions.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(timerActions.getByRole('button', { name: 'Start Timer', exact: true })).toBeVisible();
  await timerActions.getByRole('button', { name: 'Start Timer', exact: true }).click();
  await expect(timerActions.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(timerActions.getByRole('button', { name: 'Start Timer', exact: true })).toBeVisible();
});

test('CAGED Heatmap and Scale Heatmap bidirectionally sync Metronome and Timer Start/Pause', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const base = {
      mode: 'timer', durationMin: 5, defaultBpm: 90, subdivision: 1, beatsPerBar: 4, cues: [],
    };
    const blocks = [
      {
        ...base,
        id: 'caged-heatmap',
        exerciseId: 'warmup-caged-eminor',
        title: 'CAGED Heatmap',
        category: 'caged',
        widget: { type: 'caged', drillMode: 'heatmap', keyIndex: 4, scaleType: 'minor-pentatonic' },
      },
      {
        ...base,
        id: 'scale-heatmap',
        exerciseId: 'scale-heatmap',
        title: 'Scale Heatmap',
        category: 'fretboard',
        widget: { type: 'scale-heatmap' },
      },
    ];
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, customWorkouts: [{ id: 'heatmap-sync', name: 'Heatmap Sync', blocks }],
    }));
  });

  await gotoAppRoute(page, '#/session/heatmap-sync');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const steps = page.getByTestId('session-header');

  // 1. CAGED Heatmap: Metronome Start <-> Timer Start, Metronome Stop <-> Timer Pause
  await expect(button('Start Timer')).toBeVisible();
  await button('Start').click();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  await button('Pause').click();
  await expect(button('Start Timer')).toBeVisible();
  await expect(button('Start')).toBeVisible();
  await button('Start Timer').click();
  await expect(button('Pause')).toBeVisible();
  await expect(button('Stop')).toBeVisible();
  await button('Stop').click();
  await expect(button('Start Timer')).toBeVisible();

  // 2. Scale Heatmap (AdvancedHeatmap): Metronome <-> Timer Start/Pause
  await steps.getByRole('button', { name: /Scale Heatmap/ }).click();
  await expect(button('Start Timer')).toBeVisible();
  await expect(button('Metronome')).toHaveAttribute('aria-expanded', 'false');
  await expect(button('Start')).toBeVisible();
  await button('Start').click();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  await button('Pause').click();
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await button('Start Timer').click();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  await button('Stop').click();
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
});

test('multi-step mobile portrait study workout stays free of horizontal drift across step switches, rotation, and safe-top scroll', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  try {
    await stubExternalNetwork(page);
    await page.addInitScript(() => {
      const studyId = 'study-guitar-articulation';
      const base = {
        mode: 'timer',
        durationMin: 10,
        defaultBpm: 88,
        subdivision: 2,
        beatsPerBar: 4,
        cues: [],
      };
      const blocks = Array.from({ length: 7 }, (_, i) => ({
        ...base,
        id: `blk-step-${i + 1}`,
        exerciseId: studyId,
        title: `War Pigs · Section ${i + 1} · Bars ${i * 8 + 1}–${(i + 1) * 8}`,
        category: 'custom',
        widget: { type: 'study', studyId, revision: `${studyId}-v2`, instrument: 'guitar' },
      }));
      localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({
          version: 2,
          globalRigEnabled: true,
          customWorkouts: [{ id: 'mobile-seven-step-study', name: 'Seven Step Study', blocks }],
        }),
      );
    });

    await gotoAppRoute(page, '#/session/mobile-seven-step-study?step=6');
    await page.addStyleTag({ content: ':root { --safe-top: 59px; --safe-bottom: 34px; }' });
    await expect(page.locator('[data-tab-scroll-viewport="true"]')).toBeVisible();

    const step7Metrics = await page.evaluate(() => {
      const strip = document.querySelector<HTMLElement>('header[data-testid="session-header"] nav');
      const activePill = strip?.querySelector<HTMLElement>('[aria-current="step"]');
      const shield = document.querySelector<HTMLElement>('[data-mobile-safe-top-shield="true"]');
      const scoreHeader = document.querySelector<HTMLElement>('[data-study-score-header="true"]');
      const tuningEl = scoreHeader?.querySelector<HTMLElement>('[data-study-score-tuning="true"]') ?? null;
      const scoreView = scoreHeader?.querySelector<HTMLElement>('[data-tab-score-view-control="true"]') ?? null;
      const zoomEl = scoreHeader?.querySelector<HTMLElement>('[data-tab-zoom-control="true"]') ?? null;
      const rHeader = scoreHeader?.getBoundingClientRect();
      const rTuning = tuningEl?.getBoundingClientRect();
      const rScoreView = scoreView?.getBoundingClientRect();
      const rZoom = zoomEl?.getBoundingClientRect();
      return {
        docSw: document.documentElement.scrollWidth,
        vw: window.innerWidth,
        scrollX: window.scrollX,
        stripScrollLeft: strip?.scrollLeft ?? 0,
        activeRightWithinStrip:
          Boolean(strip && activePill) &&
          activePill!.getBoundingClientRect().right <= strip!.getBoundingClientRect().right + 2,
        shieldHeight: shield ? Math.round(shield.getBoundingClientRect().height) : 0,
        scoreHeaderHeight: rHeader ? Math.round(rHeader.height) : 0,
        scoreViewHeight: rScoreView ? Math.round(rScoreView.height) : 0,
        tuningWidth: rTuning ? Math.round(rTuning.width) : 0,
        scoreHeaderSingleRow: Boolean(
          rHeader &&
            rTuning &&
            rScoreView &&
            rZoom &&
            Math.abs(rTuning.top - rScoreView.top) <= 12 &&
            Math.abs(rScoreView.top - rZoom.top) <= 4 &&
            rTuning.right <= rScoreView.left + 1 &&
            rScoreView.right <= rZoom.left + 1 &&
            rZoom.right <= rHeader.right + 1,
        ),
      };
    });
    expect(step7Metrics.docSw).toBeLessThanOrEqual(step7Metrics.vw + 1);
    expect(step7Metrics.scrollX).toBe(0);
    expect(step7Metrics.stripScrollLeft).toBeGreaterThan(0);
    expect(step7Metrics.activeRightWithinStrip).toBe(true);
    expect(step7Metrics.shieldHeight).toBe(59);
    expect(step7Metrics.scoreHeaderHeight).toBeGreaterThan(0);
    expect(step7Metrics.scoreHeaderHeight).toBeLessThanOrEqual(48);
    expect(step7Metrics.scoreViewHeight).toBeGreaterThan(0);
    expect(step7Metrics.scoreViewHeight).toBeLessThanOrEqual(36);
    expect(step7Metrics.tuningWidth).toBeGreaterThanOrEqual(40);
    expect(step7Metrics.scoreHeaderSingleRow).toBe(true);

    // Narrow 320px viewport must wrap cleanly without clipping controls or overflowing horizontally
    await page.setViewportSize({ width: 320, height: 667 });
    const narrowMetrics = await page.evaluate(() => {
      const scoreHeader = document.querySelector<HTMLElement>('[data-study-score-header="true"]');
      const tuningEl = scoreHeader?.querySelector<HTMLElement>('[data-study-score-tuning="true"]') ?? null;
      const scoreView = scoreHeader?.querySelector<HTMLElement>('[data-tab-score-view-control="true"]') ?? null;
      const zoomEl = scoreHeader?.querySelector<HTMLElement>('[data-tab-zoom-control="true"]') ?? null;
      const rHeader = scoreHeader?.getBoundingClientRect();
      const rTuning = tuningEl?.getBoundingClientRect();
      const rScoreView = scoreView?.getBoundingClientRect();
      const rZoom = zoomEl?.getBoundingClientRect();
      return {
        docSw: document.documentElement.scrollWidth,
        vw: window.innerWidth,
        tuningWidth: rTuning ? Math.round(rTuning.width) : 0,
        controlsWithinHeader: Boolean(
          rHeader &&
            rScoreView &&
            rZoom &&
            rScoreView.left >= rHeader.left - 1 &&
            rScoreView.right <= rHeader.right + 1 &&
            rZoom.left >= rHeader.left - 1 &&
            rZoom.right <= rHeader.right + 1,
        ),
      };
    });
    expect(narrowMetrics.docSw).toBeLessThanOrEqual(narrowMetrics.vw + 1);
    expect(narrowMetrics.tuningWidth).toBeGreaterThanOrEqual(40);
    expect(narrowMetrics.controlsWithinHeader).toBe(true);

    const scoreViewGroup = page.getByRole('radiogroup', { name: 'Score view' });
    await scoreViewGroup.getByRole('radio', { name: 'Staff', exact: true }).click();
    await expect(scoreViewGroup.getByRole('radio', { name: 'Staff', exact: true })).toBeChecked();
    await scoreViewGroup.getByRole('radio', { name: 'TAB', exact: true }).click();
    await expect(scoreViewGroup.getByRole('radio', { name: 'TAB', exact: true })).toBeChecked();

    await page.setViewportSize({ width: 393, height: 852 });

    // Switching steps in the overflowing strip must keep window.scrollX pinned at 0
    const stepStrip = page.locator('header[data-testid="session-header"] nav');
    await stepStrip.getByRole('button', { name: /6\./ }).click();
    await stepStrip.getByRole('button', { name: /7\./ }).click();
    const afterStepSwitch = await page.evaluate(() => ({
      docSw: document.documentElement.scrollWidth,
      vw: window.innerWidth,
      scrollX: window.scrollX,
    }));
    expect(afterStepSwitch.docSw).toBeLessThanOrEqual(afterStepSwitch.vw + 1);
    expect(afterStepSwitch.scrollX).toBe(0);

    // Scrolling vertically in portrait keeps the safe-area top shield pinned at top: 0
    await page.evaluate(() => window.scrollTo(0, 120));
    const shieldWhileScrolled = await page.evaluate(() => {
      const shield = document.querySelector<HTMLElement>('[data-mobile-safe-top-shield="true"]');
      const rect = shield?.getBoundingClientRect();
      return {
        top: rect ? Math.round(rect.top) : -1,
        height: rect ? Math.round(rect.height) : 0,
        scrollX: window.scrollX,
      };
    });
    expect(shieldWhileScrolled).toEqual({ top: 0, height: 59, scrollX: 0 });
    await page.evaluate(() => window.scrollTo(0, 0));

    // Rotate Landscape -> wait for actual landscape layout & widened score -> rotate back to Portrait
    await page.setViewportSize({ width: 852, height: 393 });
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const shield = document.querySelector<HTMLElement>('[data-mobile-safe-top-shield="true"]');
          const vp = document.querySelector<HTMLElement>('[data-tab-scroll-viewport="true"]');
          return {
            shieldHeight: shield ? Math.round(shield.getBoundingClientRect().height) : 0,
            vpWidth: vp ? Math.round(vp.clientWidth) : 0,
          };
        }),
      )
      .toEqual({ shieldHeight: 0, vpWidth: expect.any(Number) });
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const vp = document.querySelector<HTMLElement>('[data-tab-scroll-viewport="true"]');
          return vp ? Math.round(vp.clientWidth) : 0;
        }),
      )
      .toBeGreaterThan(600);

    await page.setViewportSize({ width: 393, height: 852 });
    await page.waitForTimeout(100);
    const portraitAfterRotate = await page.evaluate(() => {
      const vp = document.querySelector<HTMLElement>('[data-tab-scroll-viewport="true"]');
      return {
        docSw: document.documentElement.scrollWidth,
        vw: window.innerWidth,
        scrollX: window.scrollX,
        vpOverflow: vp ? vp.scrollWidth - vp.clientWidth : 0,
      };
    });
    expect(portraitAfterRotate.docSw).toBeLessThanOrEqual(portraitAfterRotate.vw + 1);
    expect(portraitAfterRotate.scrollX).toBe(0);
    expect(portraitAfterRotate.vpOverflow).toBeLessThanOrEqual(2);
  } finally {
    await context.close();
  }
});
