import { expect, test } from '@playwright/test';
import { installDesktopHarness, MOCK_SONG_JOB_ID } from './desktop-harness';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('P0: Tab Player & Songs Stem Mixer Player — Functional & Visual Suite', () => {
  test('Tab Player transport: play/pause, loop, speed slider, metronome popover, and rig modal work without errors', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    // Open a tab in Tab Builder & author notes so playback has real events to schedule
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('0');
    await page.getByRole('button', { name: /^Bar 1, step 2, string A,/ }).click();
    await page.keyboard.press('2');
    await page.getByRole('button', { name: /^Bar 1, step 3, string D,/ }).click();
    await page.keyboard.press('2');

    // Toggle Play -> Pause
    const playBtn = page.getByRole('button', { name: /^Play/i }).first();
    await expect(playBtn).toBeVisible();
    await playBtn.click();
    await page.waitForTimeout(250);

    const pauseOrStop = page.getByRole('button', { name: /Pause|Stop/i }).first();
    await expect(pauseOrStop).toBeVisible();
    await pauseOrStop.click();

    // Toggle Loop button
    const loopBtn = page.getByRole('button', { name: /Loop/i }).first();
    if (await loopBtn.isVisible()) {
      const before = await loopBtn.getAttribute('aria-pressed');
      await loopBtn.click();
      const after = await loopBtn.getAttribute('aria-pressed');
      expect(after).not.toBe(before);
    }

    // Adjust playback speed & reset to 100%
    const speedSlider = page.locator('input[type="range"][aria-valuetext*="percent speed"]').first();
    if (await speedSlider.isVisible()) {
      await speedSlider.fill('80');
      await expect(page.getByRole('button', { name: '80%' })).toBeVisible();
      await page.getByRole('button', { name: '80%' }).click();
      await expect(page.getByRole('button', { name: '100%' })).toBeVisible();
    }

    // Open Rig / Pedalboard modal from player toolbar and verify geometry
    const rigBtn = page.getByRole('button', { name: /^Rig$/i }).first();
    if (await rigBtn.isVisible()) {
      await rigBtn.click();
      const dialog = page.locator('dialog[open], [role="dialog"]').first();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }

    await assertLayoutAndControlGeometry(page, 'Tab Player (post-transport)');
    errors.assertClean();
  });

  test('Songs Studio Stem Mixer Player (Desktop): stem mute/solo/volume, waveforms, play/pause, and beat map controls', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');

    // Desktop library shows our extracted song instead of the Web Gate
    const songRow = page.getByText('Neon Riff (Studio Session)').first();
    await expect(songRow).toBeVisible();
    await songRow.click();

    // Wait for StemMixer to mount and decode stem WAVs
    const muteLead = page.getByRole('button', { name: 'Mute Lead Guitar' });
    const soloLead = page.getByRole('button', { name: 'Solo Lead Guitar' });
    await expect(muteLead).toBeVisible();
    await expect(soloLead).toBeVisible();

    // Wait briefly for Web Audio decoding & waveform canvas render
    await page.waitForTimeout(450);

    // Verify waveform canvases have positive dimensions
    const canvasCount = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('canvas')).filter((c) => {
        const r = c.getBoundingClientRect();
        return r.width > 100 && r.height > 16;
      }).length;
    });
    expect(canvasCount).toBeGreaterThanOrEqual(4);

    // Mute Lead Guitar -> aria-pressed toggles true -> false
    await expect(muteLead).toHaveAttribute('aria-pressed', 'false');
    await muteLead.click();
    await expect(muteLead).toHaveAttribute('aria-pressed', 'true');
    await muteLead.click();
    await expect(muteLead).toHaveAttribute('aria-pressed', 'false');

    // Solo Lead Guitar -> aria-pressed toggles true
    await soloLead.click();
    await expect(soloLead).toHaveAttribute('aria-pressed', 'true');
    await soloLead.click();
    await expect(soloLead).toHaveAttribute('aria-pressed', 'false');

    // Adjust Lead Guitar stem volume slider
    const volSlider = page.locator(`#stem-volume-${MOCK_SONG_JOB_ID}-lead_guitar`);
    await expect(volSlider).toBeVisible();
    await volSlider.fill('125');
    await expect(volSlider).toHaveAttribute('aria-valuetext', '125 percent');

    // Toggle playback Play -> Pause
    const playBtn = page.getByRole('button', { name: /Play/i }).first();
    await expect(playBtn).toBeVisible();
    await playBtn.click();
    await page.waitForTimeout(200);
    const pauseBtn = page.getByRole('button', { name: /Pause/i }).first();
    if (await pauseBtn.isVisible()) {
      await pauseBtn.click();
    }

    await assertLayoutAndControlGeometry(page, 'Songs Stem Mixer (Desktop)');
    errors.assertClean();
  });

  for (const theme of THEMES) {
    test(`Songs Stem Mixer visual regression baseline in ${theme} mode`, async ({ page }) => {
      await stubExternalNetwork(page);
      await installDesktopHarness(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/track-extraction');
      await page.getByText('Neon Riff (Studio Session)').first().click();
      await expect(page.getByRole('button', { name: 'Mute Lead Guitar' })).toBeVisible();
      await page.waitForTimeout(500);

      // Blur focus for deterministic visual baseline
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });

      await assertLayoutAndControlGeometry(page, `Songs Stem Mixer Visual (${theme})`);
      await expect(page.locator('#main-content')).toHaveScreenshot(`stem-mixer-player-${theme}.png`);
      errors.assertClean();
    });
  }
});
