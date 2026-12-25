import { expect, test } from '@playwright/test';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  chooseSavedRoutine,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
} from './helpers';

test.describe('Core End-to-End User Workflows', () => {
  test('Settings: Update Banner preview, disable auto-checks persists across reload, and i18n switching keeps clean select heights', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'light');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings', 'previewUpdate=9.9.9');

    // Top update banner should be visible with v9.9.9
    const banner = page.locator('[role="status"]').filter({ hasText: 'v9.9.9' }).first();
    await expect(banner).toBeVisible();

    // Disable automatic checks via accessible switch
    const updatesSwitch = page.getByRole('switch', { name: /App Updates/i });
    await expect(updatesSwitch).toBeChecked();
    await updatesSwitch.click();
    await expect(updatesSwitch).not.toBeChecked();

    // Top update banner disappears immediately and remains disabled after reload
    await expect(page.locator('button', { hasText: /Reload to update/i })).toHaveCount(0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#main-content').waitFor({ state: 'visible' });
    await expect(page.getByRole('switch', { name: /App Updates/i })).not.toBeChecked();
    await expect(page.locator('button', { hasText: /Reload to update/i })).toHaveCount(0);

    // Switch through multiple scripts (Spanish, Japanese, Bulgarian, back to English)
    const langSelect = page.locator('select').first();
    for (const code of ['es', 'ja', 'bg', 'en']) {
      await langSelect.selectOption(code);
      await page.waitForTimeout(150);
      await assertLayoutAndControlGeometry(page, `Settings (locale=${code})`);
    }

    errors.assertClean();
  });

  test('Command Palette (Cmd/Ctrl+K) navigates cleanly and closes on Escape', async ({ page }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/');
    await page.keyboard.press('ControlOrMeta+k');

    const searchInput = page.locator('dialog input, [role="dialog"] input').first();
    await expect(searchInput).toBeVisible();
    await searchInput.fill('Rig Builder');
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/#\/rig-builder/);
    await expect(page.locator('h1').first()).toContainText(/Rig Builder/i);

    // Re-open and verify Escape closes cleanly
    await page.keyboard.press('ControlOrMeta+k');
    await expect(searchInput).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(searchInput).toBeHidden();

    errors.assertClean();
  });

  test('Routine Builder creates and persists a custom routine across reloads', async ({ page }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/workouts');
    await page.getByRole('button', { name: 'New Routine', exact: true }).first().click();
    await page.getByRole('textbox', { name: 'Routine name' }).fill('E2E Shred Warmup');

    await assertLayoutAndControlGeometry(page, 'Builder (after editing)');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#main-content').waitFor({ state: 'visible' });
    await page.locator('h1').first().waitFor({ state: 'visible' });
    await chooseSavedRoutine(page, 'E2E Shred Warmup');
    await assertLayoutAndControlGeometry(page, 'Builder (after reload)');

    errors.assertClean();
  });

  test('Builder and Today distinguish a sharp key from the pinned natural', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/workouts');
    const name = page.getByRole('textbox', { name: 'Routine name' });
    await name.fill('F major');
    await page.getByRole('button', { name: 'New Routine', exact: true }).click();
    await name.fill('F♯ major');
    await chooseSavedRoutine(page, 'F major');

    await page.getByRole('button', { name: /Routines/ }).click();
    const region = page.getByRole('region', { name: 'Saved Routines' });
    await region.getByRole('button', { name: 'Pin F major', exact: true }).click();
    const search = region.getByRole('searchbox');
    await search.fill('F# major');
    await expect(region.getByRole('listitem')).toHaveCount(1);
    await expect(region.locator('mark').first()).toHaveText('F♯');
    await search.press('Enter');
    await expect(name).toHaveValue('F♯ major');

    await gotoAppRoute(page, '#/');
    await page.getByRole('searchbox', { name: 'Search routines, exercises or songs' }).fill('F# major');
    await expect(page.getByRole('button', { name: /Edit.*F♯ major/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Edit.*F major/ })).toHaveCount(0);
    errors.assertClean();
  });

  test('JSON Backup export produces valid snapshot preserving checkForUpdates', async ({ page }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    const updatesSwitch = page.getByRole('switch', { name: /App Updates/i });
    await updatesSwitch.click();
    await expect(updatesSwitch).not.toBeChecked();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export JSON/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^guitarist-tools-backup-\d{4}-\d{2}-\d{2}\.json$/);

    const stream = await download.createReadStream();
    expect(stream).not.toBeNull();
    const chunks: Buffer[] = [];
    if (stream) {
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }
    }
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      data?: { checkForUpdates?: boolean };
    };
    expect(parsed.data?.checkForUpdates).toBe(false);

    errors.assertClean();
  });

  test('Rig Builder switches presets without runtime errors or select box distortion', async ({ page }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    const presetSelect = page.locator('main select').first();
    if (await presetSelect.isVisible()) {
      const optionCount = await presetSelect.locator('option').count();
      expect(optionCount).toBeGreaterThan(1);
      await presetSelect.selectOption({ index: 1 });
      await page.waitForTimeout(150);
    }
    await assertLayoutAndControlGeometry(page, 'Rig Builder (after preset switch)');

    errors.assertClean();
  });

  test('Routine Builder Block Editor preserves secondary tracks when saving a multi-track tab to Tab Library (AUD-034)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    // 1. Create a 2-track tab in Tab Builder
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    const titleInput = page.getByRole('textbox', { name: 'Tab title' });
    await expect(titleInput).toBeVisible();
    await titleInput.fill('Multi-Track E2E Riff');
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('5');

    // Add second track and enter a note on it
    await page.getByRole('button', { name: /Add Track/i }).click();
    await page.getByRole('button', { name: /^Bar 1, step 1, string A,/ }).click();
    await page.keyboard.press('7');

    // Persist tab edits to library
    const saveTabBtn = page.getByRole('button', { name: /^Save$/i }).first();
    if ((await saveTabBtn.isVisible()) && (await saveTabBtn.isEnabled())) {
      await saveTabBtn.click();
    }
    await page.waitForTimeout(350);

    // 2. Seed a legacy routine with a Timer block before reload (so pagehide doesn't overwrite it),
    // open Routine Builder, load the multi-track tab, edit & Save to Library
    await page.addInitScript(() => {
      if (sessionStorage.getItem('__seeded_legacy_timer')) return;
      sessionStorage.setItem('__seeded_legacy_timer', '1');
      const raw = localStorage.getItem('guitarist_tools_v2_data');
      const parsed = raw ? JSON.parse(raw) : { version: 2, customWorkouts: [] };
      const existing = Array.isArray(parsed.customWorkouts) ? parsed.customWorkouts : [];
      const legacyRoutine = {
        id: 'legacy-timer-routine',
        name: 'Legacy Timer Routine',
        blocks: [{
          id: 'blk-legacy-timer',
          exerciseId: 'ex-legacy-timer',
          title: 'Legacy Timer Drill',
          category: 'rhythm',
          mode: 'timer',
          durationMin: 10,
          defaultBpm: 120,
          subdivision: 2,
          beatsPerBar: 4,
          cues: [],
          widget: { type: 'timer' },
        }],
        updatedAt: new Date().toISOString(),
      };
      parsed.customWorkouts = [legacyRoutine, ...existing.filter((w: { id: string }) => w.id !== legacyRoutine.id)];
      localStorage.setItem('guitarist_tools_v2_data', JSON.stringify(parsed));
    });
    await page.reload();
    await gotoAppRoute(page, '#/workouts?id=legacy-timer-routine');
    const configureBtn = page.getByRole('button', { name: /^Configure\b/ }).first();
    await expect(configureBtn).toBeVisible();
    await configureBtn.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const loadSelect = dialog.getByRole('combobox', { name: /Load saved tab/i });
    await expect(loadSelect).toBeVisible();
    const targetOption = await loadSelect.locator('option', { hasText: 'Multi-Track E2E Riff' }).getAttribute('value');
    expect(targetOption).toBeTruthy();
    await loadSelect.selectOption(targetOption!);

    // Edit active track inside modal and click Save to Library
    await dialog.getByRole('button', { name: /^Bar 1, step 2, string D,/ }).click();
    await page.keyboard.press('9');
    await dialog.getByRole('button', { name: /Save to Library/i }).click();
    await dialog.getByRole('button', { name: /^Save$/i }).click();
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(350);

    // 3. Re-open the tab in Tab Library and verify BOTH tracks survived intact
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: 'Open & Edit' }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await expect(page.getByRole('button', { name: /Guitar 1/i }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Guitar 2/i }).first()).toBeVisible();

    errors.assertClean();
  });
});
