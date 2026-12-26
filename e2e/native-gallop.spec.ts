import { expect, test } from '@playwright/test';
import { emitTauriEvent, getTauriInvocations, installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test('native Gallop sends Studio pulses without changing sixteenth-note grading', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises?tab=gallop-sync&pattern=reverse-gallop');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const lastPulses = async () => {
    const patches = (await getTauriInvocations(page)).filter(call => call.cmd === 'update_audio_params')
      .map(call => (call.args?.patch as { clickPulses?: number[] })?.clickPulses);
    return patches.findLast(pulses => pulses !== undefined);
  };

  await button('Metronome').click();
  const notes = page.getByRole('combobox', { name: 'Note value' });
  await notes.selectOption('eighth-triplet');
  await page.locator('button[data-tick="8"]').click();
  await expect.poll(async () => (await lastPulses())?.slice(0, 9)).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 3]);
  await expect(button('Start')).toBeEnabled();
  await page.getByRole('main').press('Space');
  await expect(notes).toBeDisabled();
  const sound = page.getByRole('group', { name: 'Metronome sound' });
  await expect(sound).toHaveCount(1);
  await sound.getByRole('combobox', { name: 'Normal' }).selectOption('clave-meinl');
  const accent = sound.getByRole('combobox', { name: 'Accent' });
  await accent.selectOption('clave-african');
  const lastSound = async () => (await getTauriInvocations(page))
    .filter(call => call.cmd === 'update_audio_params')
    .map(call => call.args?.patch as { soundType?: string; accentSound?: string })
    .findLast(patch => patch?.soundType !== undefined);
  await expect.poll(lastSound).toMatchObject({ soundType: 'clave-meinl', accentSound: 'clave-african' });
  await accent.selectOption('');
  await expect.poll(lastSound).toMatchObject({ soundType: 'clave-meinl', accentSound: 'clave-meinl' });
  await expect(notes).toBeDisabled();
  await emitTauriEvent(page, 'rhythm:step', {
    slotInBar: 0, barIndex: 0, audioTime: 1, barStartTime: 1, barDurationSec: 2,
  });
  await emitTauriEvent(page, 'rhythm:attack', { audioTime: 1.01, rawAudioTime: 1.01, strength: 0.45 });
  const grid = page.getByLabel('Sixteenth-note grid');
  await expect(grid.locator('span')).toHaveCount(16);
  await expect(grid.locator('div').first()).toHaveClass(/grade_tight/);
  await emitTauriEvent(page, 'rhythm:step', {
    slotInBar: 1, barIndex: 0, audioTime: 1.125, barStartTime: 1, barDurationSec: 2,
  });
  await expect(page.locator('button[data-tick="8"]')).toHaveAttribute('aria-current', 'step');

  // A recovered stream starts again at bar zero on a new audio timeline.
  await emitTauriEvent(page, 'rhythm:recovered', { running: true, metronomePlaying: true, hal: null });
  await expect(grid.locator('div').first()).not.toHaveClass(/grade_tight/);
  await expect(page.locator('button[data-tick][aria-current="step"]')).toHaveCount(0);
  await emitTauriEvent(page, 'rhythm:step', {
    slotInBar: 0, barIndex: 0, audioTime: 8, barStartTime: 8, barDurationSec: 2,
  });
  await emitTauriEvent(page, 'rhythm:attack', { audioTime: 8.01, rawAudioTime: 8.01, strength: 0.45 });
  await expect(grid.locator('div').first()).toHaveClass(/grade_tight/);

  // The first new-tempo step reanchors the already scheduled second beat.
  // The former 120 BPM grid expected 8.5, the new 150 BPM grid expects 8.425.
  await emitTauriEvent(page, 'rhythm:step', {
    slotInBar: 1, barIndex: 0, audioTime: 8.125, barStartTime: 8.025, barDurationSec: 1.6,
  });
  await emitTauriEvent(page, 'rhythm:attack', { audioTime: 8.425, rawAudioTime: 8.425, strength: 0.45 });
  await expect(grid.locator('div').nth(4)).toHaveClass(/grade_tight/);
  await button('Stop').click();
  await page.getByRole('radiogroup', { name: 'Click Subdivision' }).getByRole('radio').first().click();
  await expect.poll(lastPulses).toEqual([]);
  await expect(button('Metronome')).toHaveAttribute('aria-expanded', 'true');
  await expect(notes).toHaveValue('half');
  await button('Metronome').click();
  await expect(notes).toHaveCount(0);
  await button('Metronome').click();
  await expect(notes).toHaveValue('half');
  errors.assertClean();
});

test('web Gallop lights triplets between sixteenth-note slots and clears the pulse on stop', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Metronome').click();
  await page.getByRole('combobox', { name: 'Note value' }).selectOption('eighth-triplet');
  await button('Start').click();
  await page.waitForFunction(() => {
    const current = document.querySelector('button[data-tick][aria-current="step"]');
    return current && Number(current.getAttribute('data-tick')) % 6 !== 0;
  });
  await button('Stop').click();
  await expect(page.locator('button[data-tick][aria-current="step"]')).toHaveCount(0);
  errors.assertClean();
});

test('mobile & desktop Gallop place Waveform at top, Timing stats directly below Waveform, and Metronome underneath', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
    const getHeadings = () =>
      page.locator('[class*="wrapper"] h2, [class*="wrapper"] h3').evaluateAll((els) =>
        els.map((el) => el.textContent?.trim() ?? ''),
      );
    await expect.poll(getHeadings).toEqual([
      'Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Metronome',
    ]);
    await expect(page.getByText(/Iron Maiden/i)).toHaveCount(0);
    await expect(page.getByText(/Early \(rushing\)/i)).toHaveCount(0);
    await expect(page.getByText(/Late \(dragging\)/i)).toHaveCount(0);

    // All 4 Timing KPI boxes sit in one compact single-row strip directly below Waveform on portrait phone
    const getMetricTops = () =>
      page.locator('[class*="metricsGrid"] > [class*="metricBox"]').evaluateAll((els) =>
        els.map((el) => Math.round(el.getBoundingClientRect().top)),
      );
    const getCardVerticalOrder = () =>
      page.evaluate(() => {
        const scope = document.querySelector<HTMLElement>('[class*="scopeCard"]')?.getBoundingClientRect();
        const timing = document.querySelector<HTMLElement>('[class*="telemetryCard"]')?.getBoundingClientRect();
        const metronome = document.querySelector<HTMLElement>('[class*="controlCard"]')?.getBoundingClientRect();
        return {
          scopeBottom: Math.round(scope?.bottom ?? 0),
          timingTop: Math.round(timing?.top ?? 0),
          timingBottom: Math.round(timing?.bottom ?? 0),
          metronomeTop: Math.round(metronome?.top ?? 0),
        };
      });
    const portraitOrder = await getCardVerticalOrder();
    expect(portraitOrder.timingTop).toBeGreaterThanOrEqual(portraitOrder.scopeBottom - 1);
    expect(portraitOrder.metronomeTop).toBeGreaterThanOrEqual(portraitOrder.timingBottom - 1);
    const portraitTops = await getMetricTops();
    expect(portraitTops).toHaveLength(4);
    expect(new Set(portraitTops).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    // Coarse-pointer phone landscape (852x393) keeps Waveform + 4-column Timing strip visible inside 393px with zero overflow
    await page.setViewportSize({ width: 852, height: 393 });
    await expect.poll(getHeadings).toEqual([
      'Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Metronome',
    ]);
    const landscapeTops = await getMetricTops();
    expect(landscapeTops).toHaveLength(4);
    expect(new Set(landscapeTops).size).toBe(1);
    const landscapeBottom = await page.locator('[class*="telemetryCard"]').evaluate((el) =>
      Math.round(el.getBoundingClientRect().bottom),
    );
    expect(landscapeBottom).toBeLessThanOrEqual(393);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    // HiDPI canvas backing store tracks compact landscape height without distortion
    const landscapeCanvas = await page.locator('canvas[class*="canvas"]').evaluate((el) => {
      const c = el as HTMLCanvasElement;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      return {
        clientW: c.clientWidth,
        clientH: c.clientHeight,
        width: c.width,
        height: c.height,
        expectedW: Math.round(c.clientWidth * dpr),
        expectedH: Math.round(c.clientHeight * dpr),
      };
    });
    expect(landscapeCanvas.clientH).toBeGreaterThanOrEqual(88);
    expect(landscapeCanvas.width).toBe(landscapeCanvas.expectedW);
    expect(landscapeCanvas.height).toBe(landscapeCanvas.expectedH);

    // Desktop viewport keeps Timing 4-column grid directly under Waveform and Metronome beneath Timing
    await page.setViewportSize({ width: 1280, height: 820 });
    await expect.poll(getHeadings).toEqual([
      'Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Metronome',
    ]);
    const desktopOrder = await getCardVerticalOrder();
    expect(desktopOrder.timingTop).toBeGreaterThanOrEqual(desktopOrder.scopeBottom - 1);
    expect(desktopOrder.metronomeTop).toBeGreaterThanOrEqual(desktopOrder.timingBottom - 1);
    const desktopMetricTops = await getMetricTops();
    expect(desktopMetricTops).toHaveLength(4);
    expect(new Set(desktopMetricTops).size).toBe(1);
    await expect.poll(() =>
      page.locator('canvas[class*="canvas"]').evaluate((el) => (el as HTMLCanvasElement).clientHeight),
    ).toBeGreaterThanOrEqual(200);
    errors.assertClean();
  } finally {
    await context.close();
  }
});

test('native Gallop grades hits into 4 Timing boxes directly below Waveform, omits Audio interface/Diagnostics, and places Metronome below Timing', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
  });
  const page = await context.newPage();
  try {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
    const getHeadings = () =>
      page.locator('[class*="wrapper"] h2, [class*="wrapper"] h3').evaluateAll((els) =>
        els.map((el) => el.textContent?.trim() ?? ''),
      );
    await expect.poll(getHeadings).toEqual([
      'Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Metronome',
    ]);
    await expect(page.getByRole('button', { name: /Record Diagnostics|Capture 10s debug/i })).toHaveCount(0);
    await expect(page.getByText(/Audio interface/i)).toHaveCount(0);

    // Start and grade 2 tight hits, then an off-grid hit, verifying Streak / Best updates cleanly
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await emitTauriEvent(page, 'rhythm:step', {
      slotInBar: 0, barIndex: 0, audioTime: 1, barStartTime: 1, barDurationSec: 2,
    });
    await emitTauriEvent(page, 'rhythm:attack', { audioTime: 1.005, rawAudioTime: 1.005, strength: 0.45 });
    await emitTauriEvent(page, 'rhythm:attack', { audioTime: 1.255, rawAudioTime: 1.255, strength: 0.45 });
    await expect(page.getByRole('table', { name: 'Timing' })).toContainText('2 / 2');
    await expect(page.getByRole('table', { name: 'Timing' })).toContainText('100%');

    // A stray off-grid attack resets current streak to 0 while keeping best streak at 2
    await emitTauriEvent(page, 'rhythm:attack', { audioTime: 1.15, rawAudioTime: 1.15, strength: 0.45 });
    await expect(page.getByRole('table', { name: 'Timing' })).toContainText('0 / 2');

    // Mobile portrait keeps zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    errors.assertClean();
  } finally {
    await context.close();
  }
});

test('Gallop workout session bidirectionally syncs Metronome Start/Stop and Timer Start/Pause (native desktop & web)', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  const errors = attachErrorWatchers(page);

  await page.addInitScript(() => {
    const blocks = [
      {
        id: 'gallop-block',
        exerciseId: 'tech-nwobhm-gallop',
        title: 'Gallop',
        category: 'gallop',
        mode: 'timer',
        durationMin: 5,
        defaultBpm: 135,
        subdivision: 4,
        beatsPerBar: 4,
        cues: [],
        widget: { type: 'gallop', patternId: 'gallop', bpm: 135 },
      },
    ];
    localStorage.setItem(
      'guitarist_tools_v2_data',
      JSON.stringify({ version: 2, customWorkouts: [{ id: 'gallop-sync-test', name: 'Gallop Sync', blocks }] }),
    );
  });

  await gotoAppRoute(page, '#/session/gallop-sync-test');
  const button = (name: string) => page.getByRole('button', { name, exact: true });

  // Starts paused: both timer and metronome wait for user action
  await expect(button('Start Timer')).toBeVisible();
  await expect(button('Start')).toBeEnabled();

  // 1. Metronome Start -> starts timer countdown
  await button('Start').click();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();

  // 2. Timer Pause -> stops/pauses metronome
  await button('Pause').click();
  await expect(button('Start Timer')).toBeVisible();
  await expect(button('Start')).toBeVisible();

  // 3. Timer Start -> starts metronome
  await button('Start Timer').click();
  await expect(button('Pause')).toBeVisible();
  await expect(button('Stop')).toBeVisible();

  // 4. Metronome Stop -> pauses timer countdown
  await button('Stop').click();
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();

  errors.assertClean();
});
