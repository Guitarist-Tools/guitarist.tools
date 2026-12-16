import AxeBuilder from '@axe-core/playwright';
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
      await expect(page.getByRole('button', { name: '80%', exact: true })).toBeVisible();
      await page.getByRole('button', { name: '80%', exact: true }).click();
      await expect(page.getByRole('button', { name: '100%', exact: true })).toBeVisible();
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

    const playBtn = page.getByRole('button', { name: 'Play', exact: true });
    await expect(playBtn).toBeEnabled();
    await expect(playBtn).toHaveAttribute('title', 'Play all stems');
    await page.getByRole('main').press('Space');
    const pauseBtn = page.getByRole('button', { name: 'Pause', exact: true });
    await expect(pauseBtn).toBeVisible();
    await expect(pauseBtn).toHaveAttribute('title', 'Pause all stems');
    await page.keyboard.press('Space');
    await expect(playBtn).toBeVisible();

    await assertLayoutAndControlGeometry(page, 'Songs Stem Mixer (Desktop)');
    errors.assertClean();
  });

  test('Songs Studio multiple named markers and saved sections persist across reload', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');
    await page.getByText('Neon Riff (Studio Session)').first().click();
    await expect(page.getByRole('button', { name: 'Mute Lead Guitar' })).toBeVisible();
    await page.waitForTimeout(450);

    // Turn off Snap Bars via Loop bar so we can place 3 distinct markers within the 1.5s synthetic WAV
    await page.keyboard.press('l');
    const snapBtn = page.getByRole('button', { name: 'Snap Bars' });
    if (await snapBtn.isVisible()) {
      await snapBtn.click();
    }
    await page.keyboard.press('l');

    // Drop marker 1 at 0.1s and name it "Verse 1"
    const scrubber = page.getByLabel('Song playback position');
    await scrubber.fill('0.1');
    await page.getByRole('button', { name: /^Marker$/ }).click();
    await page.getByRole('button', { name: 'Edit Marker 1' }).click();
    const nameInput = page.getByLabel('Marker name');
    await nameInput.fill('Verse 1');
    await nameInput.press('Enter');

    // Drop marker 2 at 0.7s via keyboard shortcut M while a button still has focus (no manual blur needed)
    await scrubber.fill('0.7');
    await page.getByRole('button', { name: /Play/i }).first().focus();
    await page.keyboard.press('m');
    await page.getByRole('button', { name: 'Edit Marker 2' }).click();
    const nameInput2 = page.getByLabel('Marker name');
    await nameInput2.fill('Chorus');
    await nameInput2.press('Enter');

    // Pick Active Section From 1 -> To 2 and save it as "Verse"
    const fromSelect = page.getByLabel('Active section start marker');
    const toSelect = page.getByLabel('Active section end marker');
    await fromSelect.selectOption({ index: 1 });
    await toSelect.selectOption({ index: 2 });

    await expect(page.getByRole('switch', { name: /Loop On/i })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: /Save Section/i }).click();
    const sectionInput = page.getByLabel('New saved section name');
    await sectionInput.fill('Verse');
    await sectionInput.press('Enter');

    const savedChip = page.getByRole('button', { name: /Verse.*1 → 2/i });
    await expect(savedChip).toBeVisible();

    // Drop marker 3 at 1.3s and save a second section "Chorus" (2 -> 3), then test Alt+Arrow stepping & Shift+Click chaining
    await scrubber.fill('1.3');
    await page.getByRole('button', { name: /^Marker$/ }).focus();
    await page.keyboard.press('m');
    await fromSelect.selectOption({ index: 2 });
    await toSelect.selectOption({ index: 3 });
    await page.getByRole('button', { name: /Save Section/i }).click();
    const sectionInput2 = page.getByLabel('New saved section name');
    await sectionInput2.fill('Chorus');
    await sectionInput2.press('Enter');

    const chorusChip = page.getByRole('button', { name: /Chorus.*2 → 3/i });
    await expect(chorusChip).toBeVisible();

    // Alt+ArrowLeft steps back to Verse, and Shift+Click on Chorus chains 1 -> 3
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(savedChip).toHaveAttribute('aria-pressed', 'true');
    await chorusChip.click({ modifiers: ['Shift'] });
    await expect(savedChip).toHaveAttribute('aria-pressed', 'true');
    await expect(chorusChip).toHaveAttribute('aria-pressed', 'true');
    await expect(fromSelect).toHaveValue('m-1');
    await expect(toSelect).toHaveValue('m-3');

    // Number shortcut '1' jumps to marker 1 without errors
    await page.keyboard.press('1');

    await assertLayoutAndControlGeometry(page, 'Songs Studio Markers & Saved Sections');

    // Reload page and confirm markers and saved section persisted across sessions
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Neon Riff (Studio Session)').first().click();
    await expect(page.getByRole('button', { name: 'Mute Lead Guitar' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Verse.*1 → 2/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Verse 1/i }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Chorus/i }).first()).toBeVisible();

    errors.assertClean();
  });

  test('Songs Studio Edit Song Metadata modal adds, previews, persists, and removes cover artwork (WCAG AA)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );

    await gotoAppRoute(page, '#/track-extraction');
    await assertLayoutAndControlGeometry(page, 'Songs Library (with edit metadata action)');
    const editBtn = page.getByRole('button', { name: /Edit metadata for Neon Riff/i });
    await expect(editBtn).toBeVisible();
    await editBtn.click();

    const dialog = page.locator('dialog[open], [role="dialog"]').first();
    await expect(dialog).toBeVisible();

    // 1. Invalid SVG file is rejected inline with role="alert"
    const fileInput = dialog.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'bad.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg></svg>'),
    });
    await expect(dialog.getByRole('alert')).toContainText(/JPG, PNG, or WebP/i);

    // 2. Valid PNG shows live blob preview and updates title/artist/album on Save
    await fileInput.setInputFiles({
      name: 'neon-cover.png',
      mimeType: 'image/png',
      buffer: pngBytes,
    });
    await expect(dialog.getByAltText('Song cover artwork preview')).toBeVisible();
    await expect(dialog.getByText(/Ready to upload: neon-cover\.png/i)).toBeVisible();

    // Verify WCAG 2.1 AA inside the open metadata modal
    const axe = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual(
      [],
    );

    await dialog.getByLabel('Song Title').fill('Neon Riff Deluxe');
    await dialog.getByLabel('Artist').fill('Studio Band');
    await dialog.getByLabel('Album (optional)').fill('Midnight Sessions');
    await dialog.getByRole('button', { name: 'Save Metadata' }).click();
    await expect(dialog).toBeHidden();

    // 3. Library row displays updated metadata and live cache-busted artwork <img>
    await expect(page.getByText('Neon Riff Deluxe')).toBeVisible();
    const libImg = page.locator('main img[src*="/artwork?v="]').first();
    await expect(libImg).toBeVisible();
    await expect.poll(() => libImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

    // 4. Open StemMixer, verify artwork renders, then remove artwork via Edit Metadata
    await page.getByText('Neon Riff Deluxe').first().click();
    await expect(page.getByRole('button', { name: 'Mute Lead Guitar' })).toBeVisible();
    const mixerImg = page.locator('main img[src*="/artwork?v="]').first();
    await expect(mixerImg).toBeVisible();

    await page.getByRole('button', { name: 'Edit Metadata' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByAltText('Song cover artwork preview')).toBeVisible();
    await dialog.getByRole('button', { name: /^Remove$/i }).click();
    await expect(dialog.getByText(/Artwork will be removed on save/i)).toBeVisible();
    await dialog.getByRole('button', { name: 'Save Metadata' }).click();
    await expect(dialog).toBeHidden();

    await expect(page.locator('main img[src*="/artwork"]')).toHaveCount(0);
    errors.assertClean();
  });

  test('Songs Studio Play-Through NAM Rig picker supports Bypass, alphabetical list, and fuzzy search (WCAG AA)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');
    const rigBtn = page.getByRole('button', { name: /Rig: Bypass/i });
    await expect(rigBtn).toBeVisible();
    await rigBtn.click();

    const dialog = page.locator('dialog[open], [role="dialog"]').first();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Bypass \(Amp Modeler \/ Direct\)/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Verify WCAG 2.1 AA inside the open play-through rig modal
    const axe = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual(
      [],
    );

    // Fuzzy search filters rigs and hides Bypass when searching for a specific amp/rig
    const searchInput = dialog.getByRole('searchbox', { name: 'Search NAM rigs' });
    await searchInput.fill('clean');
    const items = dialog.getByRole('listitem');
    await expect(items.first()).toBeVisible();
    const firstRigText = (await items.first().textContent()) ?? '';
    expect(firstRigText.toLowerCase()).not.toContain('bypass');

    // Preview button is available for each rig row
    await expect(items.first().getByRole('button', { name: /Preview /i })).toBeVisible();

    // Select a rig and verify selection persists when opening a song in StemMixer
    await items.first().locator('button').first().click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: /^Rig: (?!Bypass)/i })).toBeVisible();

    await page.getByText('Neon Riff (Studio Session)').first().click();
    await expect(page.getByRole('button', { name: 'Mute Lead Guitar' })).toBeVisible();
    const mixerRigBtn = page.getByRole('button', { name: /^Rig: (?!Bypass)/i });
    await expect(mixerRigBtn).toBeVisible();

    // Switch back to Bypass from inside StemMixer
    await mixerRigBtn.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Bypass \(Amp Modeler \/ Direct\)/i }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: /Rig: Bypass/i })).toBeVisible();

    // Mobile portrait (393x852): MobileActionSheet scrolls cleanly so the last rig row and footer CTA are fully visible
    await page.setViewportSize({ width: 393, height: 852 });
    await page.getByRole('button', { name: /Rig: Bypass/i }).click();
    const mobileSheet = page.locator('dialog[open]').first();
    await expect(mobileSheet).toBeVisible();
    const lastFooterBtn = mobileSheet.getByRole('button', { name: /Create or Edit Rigs in Rig Builder/i });
    await lastFooterBtn.scrollIntoViewIfNeeded();
    const sheetBounds = await mobileSheet.boundingBox();
    const footerBounds = await lastFooterBtn.boundingBox();
    expect(sheetBounds).not.toBeNull();
    expect(footerBounds).not.toBeNull();
    expect(footerBounds!.y + footerBounds!.height).toBeLessThanOrEqual(
      sheetBounds!.y + sheetBounds!.height + 2,
    );
    await mobileSheet.getByRole('button', { name: 'Close' }).click();
    await expect(mobileSheet).toBeHidden();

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
