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
});
