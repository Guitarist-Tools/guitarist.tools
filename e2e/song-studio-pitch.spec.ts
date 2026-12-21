import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installDesktopHarness, MOCK_TRACKS_API_URL } from './desktop-harness';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
} from './helpers';

test.describe('Song Studio pitch transpose (#191)', () => {
  test('desktop: transposes by semitones without changing speed, persists per song, and passes geometry & a11y checks', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page, { extraJobCount: 1 });
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');
    await page.getByRole('button', { name: 'Open', exact: true }).first().click();
    await expect(page).toHaveURL(/#\/track-extraction\?song=job-e2e-neon-riff$/);

    const pitchGroup = page.getByRole('group', { name: 'Song pitch transpose' });
    const lowerBtn = page.getByRole('button', { name: 'Lower pitch by 1 semitone' });
    const raiseBtn = page.getByRole('button', { name: 'Raise pitch by 1 semitone' });
    const resetPitchBtn = page.getByRole('button', { name: 'Reset song pitch to 0 semitones' });
    const pitchReadout = pitchGroup.locator('output');
    const speedInput = page.getByRole('textbox', { name: 'Playback speed percentage' });

    await expect(pitchGroup).toBeVisible();
    await expect(pitchReadout).toHaveText('0 st');
    await expect(resetPitchBtn).toBeDisabled();
    await expect(speedInput).toHaveValue('100');

    // Step down 2 semitones (D Standard) while keeping speed at 100%
    await lowerBtn.click();
    await lowerBtn.click();
    await expect(pitchReadout).toHaveText('-2 st');
    await expect(pitchReadout).toHaveAttribute('data-modified', 'true');
    await expect(resetPitchBtn).toBeEnabled();
    await expect(speedInput).toHaveValue('100');

    // Keyboard shortcut Alt+ArrowUp raises pitch by 1 semitone
    await page.keyboard.press('Alt+ArrowUp');
    await expect(pitchReadout).toHaveText('-1 st');
    await expect(speedInput).toHaveValue('100');

    // Switch to second song and verify its pitch defaults independently to 0 st
    await page.getByRole('button', { name: 'Back to Songs' }).click();
    await page.getByRole('button', { name: 'Open', exact: true }).nth(1).click();
    await expect(pitchReadout).toHaveText('0 st');
    await raiseBtn.click();
    await raiseBtn.click();
    await expect(pitchReadout).toHaveText('+2 st');

    // Return to first song and confirm its -1 st choice was remembered
    await page.getByRole('button', { name: 'Back to Songs' }).click();
    await page.getByRole('button', { name: 'Open', exact: true }).first().click();
    await expect(pitchReadout).toHaveText('-1 st');

    // Verify clean desktop layout geometry and zero WCAG 2.1 AA violations
    await assertLayoutAndControlGeometry(page, 'desktop song pitch transpose');
    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axeResults.violations).toEqual([]);

    // Reset pitch returns to 0 st
    await resetPitchBtn.click();
    await expect(pitchReadout).toHaveText('0 st');
    await expect(resetPitchBtn).toBeDisabled();
    errors.assertClean();
  });

  test('mobile portrait & landscape: adjusts pitch inside Speed & Pitch sheet with touch targets and zero overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await page.addInitScript(
      ({ apiUrl }) => {
        Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
        const internals = (
          window as unknown as {
            __TAURI_INTERNALS__: {
              invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
            };
          }
        ).__TAURI_INTERNALS__;
        const origInvoke = internals.invoke;
        internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === 'get_device_sync_status') {
            return {
              isPaired: true,
              pairedDeviceName: 'Studio MacBook Pro',
              autoSyncRecordings: true,
              syncedTracksApiUrl: apiUrl,
              syncedSongsCount: 1,
            };
          }
          if (cmd === 'mobile_rec_list') return [];
          return origInvoke(cmd, args);
        };
      },
      { apiUrl: MOCK_TRACKS_API_URL },
    );

    await gotoAppRoute(page, '#/track-extraction?song=job-e2e-neon-riff');

    // Dock pill shows both speed and pitch cleanly at defaults
    const speedPitchPill = page.getByRole('button', { name: /100%.*0 st.*speed and pitch/i });
    await expect(speedPitchPill).toBeVisible();
    const pillBox = await speedPitchPill.boundingBox();
    expect(pillBox).not.toBeNull();
    expect(pillBox!.height).toBeGreaterThanOrEqual(44);
    expect(pillBox!.x + pillBox!.width).toBeLessThanOrEqual(393);

    // Open Speed & Pitch sheet and pick -2 preset then step down to -3 st
    await speedPitchPill.click();
    await expect(page.getByRole('heading', { name: 'Speed & Pitch' })).toBeVisible();

    const minusTwoPreset = page.getByRole('button', { name: '-2', exact: true });
    await expect(minusTwoPreset).toBeVisible();
    const presetBox = await minusTwoPreset.boundingBox();
    expect(presetBox!.width).toBeGreaterThanOrEqual(44);
    expect(presetBox!.height).toBeGreaterThanOrEqual(44);
    await minusTwoPreset.click();
    await expect(minusTwoPreset).toHaveAttribute('aria-pressed', 'true');

    const lowerBtn = page.getByRole('button', { name: 'Lower pitch by 1 semitone' });
    await lowerBtn.click();
    await expect(page.getByRole('group', { name: 'Song pitch transpose' }).locator('output')).toHaveText('-3 st');

    // Run axe-core inside open sheet
    const sheetAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(sheetAxe.violations).toEqual([]);

    // Close sheet and verify updated dock pill & subtitle reflect -3 st
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('button', { name: /100%.*-3 st.*speed and pitch/i })).toBeVisible();
    await expect(page.getByText(/-3 st/).first()).toBeVisible();

    // Check landscape layout has zero horizontal overflow
    await page.setViewportSize({ width: 852, height: 393 });
    await expect(page.getByRole('button', { name: /100%.*-3 st.*speed and pitch/i })).toBeVisible();
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalOverflow).toBe(false);
    errors.assertClean();
  });
});
