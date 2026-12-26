import { expect, test } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
} from './helpers';

test.describe('Song Studio exact numeric level inputs & resets (#131)', () => {
  test('types exact percentages, stays steady mid-typing, commits on Enter/blur, syncs sliders, and resets levels & mix', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');
    await page.getByRole('button', { name: 'Open', exact: true }).first().click();
    await expect(page).toHaveURL(/#\/track-extraction\?song=job-e2e-neon-riff$/);

    // 1. Speed percentage input (50-125%), mid-typing stability, slider sync, Enter/blur/Escape, reset
    const speedSlider = page.getByRole('slider', { name: 'Speed' });
    const speedInput = page.getByRole('textbox', { name: 'Playback speed percentage' });
    const speedReset = page.getByRole('button', { name: 'Reset song speed to 100 percent' });
    await expect(speedInput).toBeVisible();
    await expect(speedInput).toHaveValue('100');
    await expect(speedSlider).toHaveValue('100');
    await expect(speedReset).toBeDisabled();

    // Typing digits does not jump the slider before commit
    await speedInput.click();
    await speedInput.fill('8');
    await expect(speedSlider).toHaveValue('100');
    await speedInput.fill('85');
    await expect(speedSlider).toHaveValue('100');
    await speedInput.press('Enter');
    await expect(speedInput).toHaveValue('85');
    await expect(speedSlider).toHaveValue('85');
    await expect(speedReset).toBeEnabled();

    // Blur commits clamped out-of-range value
    await speedInput.click();
    await speedInput.fill('200');
    await speedInput.blur();
    await expect(speedInput).toHaveValue('125');
    await expect(speedSlider).toHaveValue('125');

    // Escape cancels editing without changing value
    await speedInput.click();
    await speedInput.fill('60');
    await speedInput.press('Escape');
    await expect(speedInput).toHaveValue('125');
    await expect(speedSlider).toHaveValue('125');

    // Slider change syncs back to numeric input
    await speedSlider.fill('92');
    await expect(speedInput).toHaveValue('92');

    // Clicking visible reset returns speed to 100%
    await speedReset.click();
    await expect(speedInput).toHaveValue('100');
    await expect(speedSlider).toHaveValue('100');
    await expect(speedReset).toBeDisabled();

    // 2. Song volume percentage input (0-150%) + visible reset button
    const songVolSlider = page.getByRole('slider', { name: 'Song Vol' });
    const songVolInput = page.getByRole('textbox', { name: 'Song volume percentage' });
    const songVolReset = page.getByRole('button', { name: 'Reset song volume to 100%' });
    await expect(songVolInput).toHaveValue('100');
    await expect(songVolReset).toBeDisabled();

    await songVolInput.click();
    await songVolInput.fill('80');
    await songVolInput.blur();
    await expect(songVolInput).toHaveValue('80');
    await expect(songVolSlider).toHaveValue('80');
    await expect(songVolReset).toBeEnabled();

    // 3. Stem volume percentage input (0-150%) + mute/solo + per-stem reset + Reset mix
    const bassSlider = page.getByRole('slider', { name: 'Bass volume' });
    const bassInput = page.getByRole('textbox', { name: 'Bass volume percentage' });
    const bassReset = page.getByRole('button', {
      name: 'Reset Bass to 100%, unmuted, not soloed',
    });
    const bassMute = page.getByRole('button', { name: 'Mute Bass' });
    const resetMixBtn = page.getByRole('button', { name: 'Reset mix', exact: true });

    await expect(bassInput).toHaveValue('100');
    await expect(bassReset).toBeDisabled();
    await expect(resetMixBtn).toBeEnabled(); // Song volume is at 80%

    await bassInput.click();
    await bassInput.fill('9');
    await expect(bassSlider).toHaveValue('100');
    await bassInput.fill('90');
    await bassInput.press('Enter');
    await expect(bassInput).toHaveValue('90');
    await expect(bassSlider).toHaveValue('90');
    await expect(bassReset).toBeEnabled();

    await bassMute.click();
    await expect(bassMute).toHaveAttribute('aria-pressed', 'true');

    // Per-stem reset restores 100%, unmuted, not soloed
    await bassReset.click();
    await expect(bassInput).toHaveValue('100');
    await expect(bassSlider).toHaveValue('100');
    await expect(bassMute).toHaveAttribute('aria-pressed', 'false');
    await expect(bassReset).toBeDisabled();

    // Modify bass again + solo, then click Reset mix -> resets all stems + song volume
    await bassInput.click();
    await bassInput.fill('72');
    await bassInput.press('Enter');
    const bassSolo = page.getByRole('button', { name: 'Solo Bass' });
    await bassSolo.click();
    await expect(bassSolo).toHaveAttribute('aria-pressed', 'true');

    await resetMixBtn.click();
    await expect(bassInput).toHaveValue('100');
    await expect(bassSlider).toHaveValue('100');
    await expect(bassSolo).toHaveAttribute('aria-pressed', 'false');
    await expect(songVolInput).toHaveValue('100');
    await expect(songVolSlider).toHaveValue('100');
    await expect(songVolReset).toBeDisabled();
    await expect(resetMixBtn).toBeDisabled();

    // 4. Metronome volume (0-200%) & sound reset
    const metVolInput = page.getByRole('textbox', { name: 'Metronome volume percentage' });
    await expect(metVolInput).toBeVisible();
    const metVolReset = page.getByRole('button', { name: 'Reset metronome volume to default' });
    const metSound = page.getByRole('radiogroup', { name: 'Metronome sound' });
    const metSoundReset = page.getByRole('button', { name: 'Reset metronome sound to default' });

    await expect(metVolInput).toHaveValue('100');
    await expect(metVolReset).toBeDisabled();
    await expect(metSoundReset).toBeDisabled();

    await metVolInput.click();
    await metVolInput.fill('145');
    await metVolInput.press('Enter');
    await expect(metVolInput).toHaveValue('145');
    await expect(metVolReset).toBeEnabled();

    await metVolInput.click();
    await metVolInput.fill('300');
    await metVolInput.press('Enter');
    await expect(metVolInput).toHaveValue('200');

    await expect(metSound.getByRole('radio')).toHaveText(['Wood', 'Click', 'Bell', 'Clave']);
    await metSound.getByRole('radio', { name: 'Clave' }).click();
    const tone = page.getByRole('radiogroup', { name: 'Clave tone' });
    await tone.getByRole('radio', { name: 'Low' }).click();
    await expect(metSoundReset).toBeEnabled();

    await metVolReset.click();
    await expect(metVolInput).toHaveValue('100');
    await expect(metVolReset).toBeDisabled();

    await metSoundReset.click();
    await expect(metSound.getByRole('radio', { name: 'Wood' })).toBeChecked();
    await expect(tone).toHaveCount(0);
    await expect(metSoundReset).toBeDisabled();

    await assertLayoutAndControlGeometry(page, 'Song Studio exact levels (desktop dark)');
    errors.assertClean();
  });

  test('mobile portrait disclosures fit Song Vol, Stems, and Metronome with usable slider widths and zero clipping', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
    });
    const page = await context.newPage();
    try {
      await stubExternalNetwork(page);
      await installDesktopHarness(page);
      await initTheme(page, 'light');
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/track-extraction?song=job-e2e-neon-riff');

      // Speed control on primary mobile surface
      const speedInput = page.getByRole('textbox', { name: 'Playback speed percentage' });
      await expect(speedInput).toBeVisible();
      await speedInput.click();
      await speedInput.fill('75');
      await speedInput.press('Enter');
      await expect(speedInput).toHaveValue('75');

      // Expand "Stems & Mix" disclosure and verify Song Vol + Stem sliders & inputs fit cleanly
      await page.locator('summary', { hasText: /Stems & Mix/i }).click();
      const songVolInput = page.getByRole('textbox', { name: 'Song volume percentage' });
      const bassInput = page.getByRole('textbox', { name: 'Bass volume percentage' });
      const songVolSlider = page.getByRole('slider', { name: 'Song Vol' });
      const bassSlider = page.getByRole('slider', { name: 'Bass volume' });
      await expect(songVolInput).toBeVisible();
      await expect(bassInput).toBeVisible();

      const songSliderBox = await songVolSlider.boundingBox();
      const bassSliderBox = await bassSlider.boundingBox();
      expect(songSliderBox?.width ?? 0).toBeGreaterThan(48);
      expect(bassSliderBox?.width ?? 0).toBeGreaterThan(48);

      await songVolInput.click();
      await songVolInput.fill('85');
      await songVolInput.press('Enter');
      await expect(songVolInput).toHaveValue('85');

      await bassInput.click();
      await bassInput.fill('90');
      await bassInput.press('Enter');
      await expect(bassInput).toHaveValue('90');
      await page.getByRole('button', { name: 'Reset mix', exact: true }).click();
      await expect(songVolInput).toHaveValue('100');
      await expect(bassInput).toHaveValue('100');

      // Expand "Metronome" disclosure and verify volume input & sound reset
      await page.locator('summary', { hasText: /Metronome/i }).click();
      const metVolInput = page.getByRole('textbox', { name: 'Metronome volume percentage' });
      await expect(metVolInput).toBeVisible();
      await metVolInput.click();
      await metVolInput.fill('130');
      await metVolInput.press('Enter');
      await expect(metVolInput).toHaveValue('130');
      await page.getByRole('button', { name: 'Reset metronome volume to default' }).click();
      await expect(metVolInput).toHaveValue('100');
      await page.getByRole('radiogroup', { name: 'Metronome sound' }).getByRole('radio', { name: 'Clave' }).tap();
      const meinl = page.getByRole('radiogroup', { name: 'Clave tone' }).getByRole('radio', { name: 'Meinl' });
      await meinl.tap();
      await expect(meinl).toBeChecked();

      const clippingSummary = await page.evaluate(() => {
        const docOverflow =
          document.documentElement.scrollWidth > document.documentElement.clientWidth;
        const clippedDisclosures = Array.from(document.querySelectorAll('details[open]'))
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => `${el.scrollWidth}>${el.clientWidth}`);
        return { docOverflow, clippedDisclosures };
      });
      expect(clippingSummary).toEqual({ docOverflow: false, clippedDisclosures: [] });

      await assertLayoutAndControlGeometry(
        page,
        'Song Studio exact levels (mobile portrait light, disclosures expanded)',
        { maxSelectHeightPx: 48 },
      );
      errors.assertClean();
    } finally {
      await context.close();
    }
  });
});
