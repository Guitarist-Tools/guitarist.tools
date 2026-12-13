import { expect, test, type Page } from '@playwright/test';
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

test('Metronome and Tuner cards match heights side by side and stacked', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tools?tool=metronome');
  await page.getByRole('button', { name: 'Tuner', exact: true }).click();
  const cards = page.locator('#studio-metronome > :first-child, #studio-tuner > :first-child');
  await expect(cards).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);

  for (const width of [1440, 650]) {
    await page.setViewportSize({ width, height: 900 });
    const [metronome, tuner] = await cards.evaluateAll((elements) =>
      elements.map((card) => {
        const { top, bottom, height } = card.getBoundingClientRect();
        return { top, bottom, height };
      }),
    );
    expect(metronome!.height).toBeGreaterThan(0);
    expect(tuner!.height).toBeCloseTo(metronome!.height, 1);
    if (width === 1440) expect(tuner!.top).toBeCloseTo(metronome!.top, 1);
    else expect(tuner!.top).toBeGreaterThan(metronome!.bottom);
  }
});
