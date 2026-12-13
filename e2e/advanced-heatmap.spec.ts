import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function openHeatmap(page: Page) {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    if (!localStorage.getItem('guitarist_tools_v2_data')) {
      localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
        version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      }));
    }
  });
  await gotoAppRoute(page, '#/exercises?tab=scale-heatmap');
  await expect(page.getByRole('heading', { name: 'Harmonic Heatmap', level: 1 })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('CAGED');
}

for (const theme of ['dark', 'light'] as const) {
  test(`Advanced Heatmap lets players examine each chord at desktop and phone widths (${theme})`, async ({ page }) => {
    await initTheme(page, theme);
    await openHeatmap(page);
    const analysis = page.getByRole('checkbox', { name: 'Harmonic Heatmap' });
    await expect(analysis).not.toBeChecked();
    await page.getByRole('button', { name: /G7/ }).click();
    await expect(page.getByRole('button', { name: /G7/ })).toHaveAttribute('aria-pressed', 'true');
    await analysis.check();
    await expect(page.locator('main')).toContainText('No audio is saved');
    for (const [width, height] of [[1280, 820], [390, 844], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      await assertLayoutAndControlGeometry(page, `Heatmap ${theme} ${width}`, { maxSelectHeightPx: 50 });
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    }
  });
}

declare global {
  interface Window {
    heatmapInput?: MediaStreamTrack;
  }
}

test('a sustained F spans changing chords, saves an ungraded take and releases input', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.enumerateDevices = async () => [];
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const destination = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.frequency.value = 349.228;
      tone.connect(destination);
      tone.start();
      window.heatmapInput = destination.stream.getAudioTracks()[0];
      return destination.stream;
    };
  });
  await openHeatmap(page);
  await page.getByLabel('Tempo (BPM) · 1/4').fill('150');
  await page.getByRole('checkbox', { name: 'Harmonic Heatmap' }).check();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.heatmapInput?.readyState)).toBe('live');
  await expect(page.getByText('Repetitions · 2')).toBeVisible({ timeout: 12000 });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.heatmapInput?.readyState)).toBe('ended');
  const review = page.getByRole('region', { name: 'Harmonic heatmap' });
  await expect(review.getByRole('rowheader', { name: 'F', exact: true })).toBeVisible();
  const choice = review.getByRole('combobox', { name: 'Chord progression' });
  await choice.selectOption({ label: '2 · G7' });
  await expect(review.getByRole('row', { name: /F ♭7/ })).toBeVisible();
  const readHistory = () => page.evaluate(() => JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).practiceActivities);
  await expect.poll(readHistory).toHaveLength(1);
  const [{ metrics }] = await readHistory();
  expect(metrics).toMatchObject({ bpm: 150, usedGuitarInput: true, completedCycles: 1 });
  expect(metrics.harmonicSummary.positions.map((p: {symbol: string}) => p.symbol)).toEqual(['Dm7', 'G7', 'Cmaj7']);
  expect(metrics).not.toHaveProperty('accuracyPct');
  expect(metrics).not.toHaveProperty('misses');
  await gotoAppRoute(page, '#/statistics');
  await page.getByRole('combobox', { name: 'Source' }).selectOption('analysis');
  await page.getByRole('button', { name: 'Harmonic heatmap', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Chord progression' }).selectOption({ label: '3 · Cmaj7' });
  await expect(dialog.getByRole('row', { name: /F 4/ })).toBeVisible();
  errors.assertClean();
});

test('a Heatmap duplicate stores its own mode and string pair without changing the original', async ({ page }) => {
  await openHeatmap(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const radio = (name: string) => page.getByRole('radio', { name, exact: true });
  await button('Library').click();
  await button('More actions · Harmonic Heatmap').click();
  await button('Duplicate').click();
  await page.getByLabel('Exercise title').fill('Dorian on the middle strings');
  const mode = page.getByRole('combobox', { name: 'Mode', exact: true });
  await mode.selectOption('2');
  await radio('Horizontal').click();
  await radio('3–4').click();
  await button('Save').click();
  await button('Dorian on the middle strings').click();
  await button('Edit').click();
  await expect(mode).toHaveValue('2');
  await expect(radio('3–4')).toHaveAttribute('aria-checked', 'true');
  await button('Cancel').click();
  await button('Harmonic Heatmap').click();
  await button('Edit').click();
  await expect(radio('Full Neck')).toHaveAttribute('aria-checked', 'true');
});
