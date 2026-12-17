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

  await button('Practice metronome').click();
  const notes = page.getByRole('combobox', { name: 'Note value' });
  await notes.selectOption('eighth-triplet');
  await page.locator('button[data-tick="8"]').click();
  await expect.poll(async () => (await lastPulses())?.slice(0, 9)).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 3]);
  await expect(button('Start')).toBeEnabled();
  await page.getByRole('main').press('Space');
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
  await expect(button('Practice metronome')).toHaveAttribute('aria-expanded', 'false');
  await button('Practice metronome').click();
  await expect(notes).toHaveValue('half');
  errors.assertClean();
});

test('web Gallop lights triplets between sixteenth-note slots and clears the pulse on stop', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Practice metronome').click();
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

test('mobile Gallop places compact Timing right after Waveform, followed by Metronome and Audio input', async ({ browser }) => {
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
      'NWOBHM Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Metronome',
      'Audio input',
    ]);

    // Idle hint is hidden on phone; all 4 Timing KPI boxes sit in one compact single-row strip
    await expect(page.locator('[class*="telemetryIdleHint"]')).toBeHidden();
    const getMetricTops = () =>
      page.locator('[class*="metricsGrid"] > [class*="metricBox"]').evaluateAll((els) =>
        els.map((el) => Math.round(el.getBoundingClientRect().top)),
      );
    const portraitTops = await getMetricTops();
    expect(portraitTops).toHaveLength(4);
    expect(new Set(portraitTops).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    // Coarse-pointer phone landscape (852x393) keeps Waveform and all 4 Timing metrics visible simultaneously
    await page.setViewportSize({ width: 852, height: 393 });
    await expect.poll(getHeadings).toEqual([
      'NWOBHM Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Metronome',
      'Audio input',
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
    expect(landscapeCanvas.clientH).toBeGreaterThanOrEqual(110);
    expect(landscapeCanvas.width).toBe(landscapeCanvas.expectedW);
    expect(landscapeCanvas.height).toBe(landscapeCanvas.expectedH);

    // Desktop viewport keeps Timing directly under Waveform, restores idle hint, and resizes canvas back up
    await page.setViewportSize({ width: 1280, height: 820 });
    await expect.poll(getHeadings).toEqual([
      'NWOBHM Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Audio input',
      'Metronome',
    ]);
    await expect(page.locator('[class*="telemetryIdleHint"]')).toBeVisible();
    await expect.poll(() =>
      page.locator('canvas[class*="canvas"]').evaluate((el) => (el as HTMLCanvasElement).clientHeight),
    ).toBeGreaterThanOrEqual(200);
    errors.assertClean();
  } finally {
    await context.close();
  }
});

test('native mobile Gallop places compact Timing right after Waveform and shows live judgment on portrait & landscape', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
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
    await expect.poll(async () => (await getHeadings()).slice(0, 5)).toEqual([
      'NWOBHM Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Metronome',
      'Audio interface',
    ]);
    await expect(page.locator('[class*="telemetryIdleHint"]')).toBeHidden();

    // Start and grade a hit to verify live ±ms judgment remains visible on phone
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await emitTauriEvent(page, 'rhythm:step', {
      slotInBar: 0, barIndex: 0, audioTime: 1, barStartTime: 1, barDurationSec: 2,
    });
    await emitTauriEvent(page, 'rhythm:attack', { audioTime: 1.01, rawAudioTime: 1.01, strength: 0.45 });
    await expect(page.locator('[class*="telemetryLiveHint"]')).toBeVisible();
    await expect(page.locator('[class*="telemetryLiveHint"]')).toContainText('+10ms');

    // Coarse-pointer native landscape (852x393) fits Waveform + Timing with live judgment inside 393px
    await page.setViewportSize({ width: 852, height: 393 });
    await expect.poll(async () => (await getHeadings()).slice(0, 5)).toEqual([
      'NWOBHM Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Metronome',
      'Audio interface',
    ]);
    await expect(page.locator('[class*="telemetryLiveHint"]')).toBeVisible();
    const landscapeTops = await page.locator('[class*="metricsGrid"] > [class*="metricBox"]').evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().top)),
    );
    expect(landscapeTops).toHaveLength(4);
    expect(new Set(landscapeTops).size).toBe(1);
    const nativeLandscapeBottom = await page.locator('[class*="telemetryCard"]').evaluate((el) =>
      Math.round(el.getBoundingClientRect().bottom),
    );
    expect(nativeLandscapeBottom).toBeLessThanOrEqual(393);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    await page.setViewportSize({ width: 1280, height: 820 });
    await expect.poll(async () => (await getHeadings()).slice(0, 5)).toEqual([
      'NWOBHM Gallop',
      'Waveform and beat grid (1 bar)',
      'Timing',
      'Audio interface',
      'Metronome',
    ]);
    errors.assertClean();
  } finally {
    await context.close();
  }
});
