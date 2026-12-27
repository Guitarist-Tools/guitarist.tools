import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

declare global {
  interface Window {
    studioMicRequests: number;
    studioMicTrack?: MediaStreamTrack;
    finishStudioDeviceScan?: () => void;
  }
}

async function stubMicrophone(page: Page) {
  await page.addInitScript(() => {
    window.studioMicRequests = 0;
    navigator.mediaDevices.enumerateDevices = async () => [];
    navigator.mediaDevices.getUserMedia = async () => {
      window.studioMicRequests++;
      const stream = new AudioContext().createMediaStreamDestination().stream;
      window.studioMicTrack = stream.getAudioTracks()[0];
      return stream;
    };
  });
}

test('Studio keeps the click running across scale changes and restores panels with audio off', async ({ page }) => {
  await stubExternalNetwork(page);
  await stubMicrophone(page);
  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced' }).click();
  const nav = page.locator('aside nav');
  await nav.getByRole('link', { name: 'Tools', exact: true }).click();
  const metro = page.getByRole('button', { name: 'Metronome', exact: true });
  const deck = page.getByRole('region', { name: 'Metronome', exact: true });
  const start = deck.getByRole('button', { name: 'Start', exact: true });
  const stop = deck.getByRole('button', { name: 'Stop', exact: true });
  const tuner = page.getByRole('button', { name: 'Tuner', exact: true });
  const explorer = page.getByRole('button', { name: 'Fretboard & Scales', exact: true });
  await expect(explorer).toHaveAttribute('aria-pressed', 'true');
  await metro.click();
  await start.click();
  await page.getByRole('radio', { name: 'Symmetric', exact: true }).click();
  await tuner.click();
  await expect(stop).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Tuner' })).toBeVisible();
  expect(await page.evaluate(() => window.studioMicRequests)).toBe(0);

  await page.getByRole('button', { name: 'Start Tuner' }).click();
  await expect(page.getByRole('button', { name: 'Stop Tuner' })).toBeVisible();
  await tuner.click();
  await expect.poll(() => page.evaluate(() => window.studioMicTrack?.readyState)).toBe('ended');
  await tuner.click();
  await expect(page.getByRole('button', { name: 'Start Tuner' })).toBeVisible();
  await expect(stop).toBeVisible();

  await page.getByRole('button', { name: 'Start Tuner' }).click();
  await expect(page.getByRole('button', { name: 'Stop Tuner' })).toBeVisible();
  await nav.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.studioMicTrack?.readyState)).toBe('ended');
  await nav.getByRole('link', { name: 'Tools', exact: true }).click();
  await expect(start).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Tuner' })).toBeVisible();
  expect(await page.evaluate(() => window.studioMicRequests)).toBe(2);

  await page.reload();
  for (const panel of [explorer, metro, tuner]) {
    await expect(panel).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(start).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Tuner' })).toBeVisible();
  expect(await page.evaluate(() => window.studioMicRequests)).toBe(0);
});

test('finishing an old device scan keeps a newly opened tuner running', async ({ page }) => {
  await stubExternalNetwork(page);
  await stubMicrophone(page);
  await gotoAppRoute(page, '#/tools?tool=tuner');
  await page.evaluate(() => {
    navigator.mediaDevices.enumerateDevices = async () => {
      if (window.studioMicRequests === 1 && !window.finishStudioDeviceScan) {
        await new Promise<void>((resolve) => { window.finishStudioDeviceScan = resolve; });
      }
      return [];
    };
  });
  const tuner = page.getByRole('button', { name: 'Tuner', exact: true });
  const start = page.getByRole('button', { name: 'Start Tuner' });
  await start.click();
  await expect.poll(() => page.evaluate(() => Boolean(window.finishStudioDeviceScan))).toBe(true);
  await tuner.click();
  await tuner.click();
  await start.click();
  await expect(page.getByRole('button', { name: 'Stop Tuner' })).toBeVisible();
  await page.evaluate(() => window.finishStudioDeviceScan!());
  expect(await page.evaluate(() => window.studioMicTrack?.readyState)).toBe('live');
});

test('a Studio deep link opens its panel alongside the saved layout and can be toggled off', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome&ref=practice');
  const fretboard = page.getByRole('button', { name: 'CAGED Fretboard', exact: true });
  const metro = page.getByRole('button', { name: 'Metronome', exact: true });
  await expect(fretboard).toHaveAttribute('aria-pressed', 'true');
  await expect(metro).toHaveAttribute('aria-pressed', 'true');
  await metro.click();
  await expect(page).toHaveURL(/#\/tools\?ref=practice$/);
  await fretboard.click();
  await page.reload();
  await expect(fretboard).toHaveAttribute('aria-pressed', 'false');
  await expect(metro).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('Select a tool to open it.')).toBeVisible();
});

test('Metronome and Tuner cards span full width with Metronome stacked above Tuner', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  await page.getByRole('button', { name: 'Tuner', exact: true }).click();
  const fretboardCard = page.locator('#studio-fretboard > :first-child');
  const metroCard = page.locator('#studio-metronome > :first-child');
  const tunerCard = page.locator('#studio-tuner > :first-child');
  await expect(fretboardCard).toBeVisible();
  await expect(metroCard).toBeVisible();
  await expect(tunerCard).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  for (const width of [1440, 650]) {
    await page.setViewportSize({ width, height: 900 });
    const [fretboard, metronome, tuner] = await Promise.all(
      [fretboardCard, metroCard, tunerCard].map((loc) =>
        loc.evaluate((card) => {
          const { top, bottom, width: w, height } = card.getBoundingClientRect();
          return { top, bottom, width: w, height };
        }),
      ),
    );
    expect(metronome.height).toBeGreaterThan(0);
    expect(metronome.width).toBeCloseTo(fretboard.width, 1);
    expect(tuner.width).toBeCloseTo(fretboard.width, 1);
    expect(tuner.top).toBeGreaterThan(metronome.bottom);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Metronome', exact: true }).click();
  await page.getByRole('button', { name: 'CAGED Fretboard', exact: true }).click();
  const soloTuner = await tunerCard.evaluate((card) => card.getBoundingClientRect().width);
  expect(soloTuner).toBeGreaterThan(900);
});

test('native mobile and desktop tuner keep Monitor + Stop Tuner intact without a volume slider or jump on start', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page, {
    audioDevices: {
      driverBackend: 'CoreAudio',
      inputs: [
        { name: 'iRig USB (1ch · In/Out)', channels: 1, isDefault: true, isAudioInterface: true, isFractal: false },
        { name: 'iPhone Microphone', channels: 1, isDefault: false, isAudioInterface: false, isFractal: false },
      ],
      outputs: [
        { name: 'iRig USB (1ch · In/Out)', channels: 2, isDefault: true, isAudioInterface: true, isFractal: false },
      ],
      recommendedInput: 'iRig USB (1ch · In/Out)',
      recommendedOutput: 'iRig USB (1ch · In/Out)',
    },
  });

  for (const viewport of [
    { width: 1440, height: 900, expectSideBySide: true },
    { width: 390, height: 844, expectSideBySide: true },
    { width: 360, height: 800, expectSideBySide: false },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await gotoAppRoute(page, '#/tools?tool=tuner');

    const tunerCard = page.locator('#studio-tuner');
    const monitorBtn = tunerCard.getByRole('button', { name: /Monitor/i });
    const startBtn = tunerCard.getByRole('button', { name: 'Start Tuner' });
    await expect(monitorBtn).toBeVisible();
    await expect(startBtn).toBeVisible();

    // Toggle Monitor On before starting — no volume slider may appear
    if ((await monitorBtn.getAttribute('aria-pressed')) !== 'true') {
      await monitorBtn.click();
    }
    await expect(monitorBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(tunerCard.locator('input[type="range"]')).toHaveCount(0);

    const stringBefore = await tunerCard.getByRole('button', { name: /E\s*6th/i }).boundingBox();
    expect(stringBefore).not.toBeNull();

    await startBtn.click();
    const stopBtn = tunerCard.getByRole('button', { name: 'Stop Tuner' });
    await expect(stopBtn).toBeVisible();
    await expect(tunerCard.getByLabel('Audio input device')).toBeVisible();
    await expect(tunerCard.locator('input[type="range"]')).toHaveCount(0);

    // Neither Monitor On nor Stop Tuner may overflow its own bounds or overlap the other
    for (const btn of [monitorBtn, stopBtn]) {
      const metrics = await btn.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }
    const monBox = await monitorBtn.boundingBox();
    const stopBox = await stopBtn.boundingBox();
    expect(monBox).not.toBeNull();
    expect(stopBox).not.toBeNull();
    const sameRow = Math.abs(monBox!.y - stopBox!.y) < 10;
    if (viewport.expectSideBySide) {
      expect(sameRow).toBe(true);
    }
    if (sameRow) {
      expect(monBox!.x + monBox!.width).toBeLessThanOrEqual(stopBox!.x + 1);
    }

    // Starting the tuner (with Monitor On + discovered devices) must not shift the string pills vertically
    const stringAfter = await tunerCard.getByRole('button', { name: /E\s*6th/i }).boundingBox();
    expect(stringAfter).not.toBeNull();
    expect(Math.abs(stringAfter!.y - stringBefore!.y)).toBeLessThanOrEqual(1);

    await stopBtn.click();
    await expect(tunerCard.getByRole('button', { name: 'Start Tuner' })).toBeVisible();
  }
});
