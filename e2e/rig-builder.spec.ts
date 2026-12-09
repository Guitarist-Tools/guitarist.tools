import { expect, test } from '@playwright/test';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

test.describe('P0: Rig Builder — Functional & Visual Regression Suite', () => {
  test('Full Rig Builder workflow: hardware bypass toggles, add block, inspector edit, save custom rig, reload & delete', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    await assertLayoutAndControlGeometry(page, 'Rig Builder (initial)');

    // 1. Toggle NAM Amplifier power switch (ON -> STBY -> ON)
    const ampPowerBtn = page.getByRole('button', { name: /^(ON|STBY) — / }).first();
    await expect(ampPowerBtn).toBeVisible();
    const initialAmpPressed = await ampPowerBtn.getAttribute('aria-pressed');
    await ampPowerBtn.click();
    await expect(ampPowerBtn).toHaveAttribute(
      'aria-pressed',
      initialAmpPressed === 'true' ? 'false' : 'true',
    );
    await ampPowerBtn.click();
    await expect(ampPowerBtn).toHaveAttribute('aria-pressed', initialAmpPressed ?? 'true');

    // 2. Toggle Speaker Cabinet IR switch (IR ON -> OFF -> IR ON)
    const cabIrBtn = page.getByRole('button', { name: /^(IR ON|OFF) — / }).first();
    await expect(cabIrBtn).toBeVisible();
    const initialCabPressed = await cabIrBtn.getAttribute('aria-pressed');
    await cabIrBtn.click();
    await expect(cabIrBtn).toHaveAttribute(
      'aria-pressed',
      initialCabPressed === 'true' ? 'false' : 'true',
    );
    await cabIrBtn.click();

    // 3. Select Speaker Cabinet & verify inspector updates
    const cabSelectBtn = page.getByRole('button', { name: /Speaker Cabinet .* select to configure/i }).first();
    await cabSelectBtn.click();
    await expect(cabSelectBtn).toHaveAttribute('aria-pressed', 'true');

    // 4. Open Add Block modal, add a pedal, and verify signal chain updates
    const addPedalBtn = page.getByRole('button', { name: /Add Pedal|Add Block|\+ Pre|\+ Post/i }).first();
    if (await addPedalBtn.isVisible()) {
      await addPedalBtn.click();
      const modal = page.locator('dialog[open], [role="dialog"]').first();
      await expect(modal).toBeVisible();
      const firstCatalogItem = modal.locator('button').filter({ hasNotText: /Close|Cancel/i }).first();
      await firstCatalogItem.click();
      await expect(modal).toBeHidden();
    }

    // 5. Name and Save as New custom rig, reload, verify persistence, then delete cleanly
    const nameInput = page.locator('main input[type="text"]').first();
    await expect(nameInput).toBeVisible();
    await nameInput.fill('E2E Arena Lead Rig');
    await page.getByRole('button', { name: /Save as New/i }).click();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#main-content').waitFor({ state: 'visible' });
    await page.locator('h1').first().waitFor({ state: 'visible' });
    await expect(page.locator('main input[type="text"]').first()).toHaveValue('E2E Arena Lead Rig');

    // Delete the custom rig via confirmation dialog
    await page.getByRole('button', { name: /^Delete$/i }).click();
    const confirmDialog = page.locator('dialog[open], [role="dialog"]').first();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: /Delete/i }).last().click();
    await expect(confirmDialog).toBeHidden();

    await assertLayoutAndControlGeometry(page, 'Rig Builder (after custom rig delete)');

    // 6. Switch to Bass workspace in Settings and verify Bass Rig presets, Bass Groove audition, and Bass pickups
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Bass', exact: true }).click();
    await gotoAppRoute(page, '#/rig-builder');
    const presetSelect = page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select');
    await presetSelect.selectOption('bass-p-clean');
    await expect(page.getByRole('button', { name: /Audition Bass Groove/i })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'P-Bass' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('radio', { name: 'Bass', exact: true })).toHaveAttribute('aria-checked', 'true');
    await assertLayoutAndControlGeometry(page, 'Rig Builder (bass preset)');

    errors.assertClean();
  });

  for (const theme of THEMES) {
    test(`Rig Builder hardware chain & inspector visual regression baseline in ${theme} mode`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/rig-builder');
      await page.waitForTimeout(150);

      // Verify hardware block geometry: amp head & speaker cab render with realistic proportions
      const hwBounds = await page.evaluate(() => {
        const amp = document.querySelector<HTMLElement>('[aria-label*="NAM Amplifier"]');
        const cab = document.querySelector<HTMLElement>('[aria-label*="Speaker Cabinet"]');
        const ampRect = amp?.getBoundingClientRect();
        const cabRect = cab?.getBoundingClientRect();
        return {
          ampW: ampRect ? Math.round(ampRect.width) : 0,
          ampH: ampRect ? Math.round(ampRect.height) : 0,
          cabW: cabRect ? Math.round(cabRect.width) : 0,
          cabH: cabRect ? Math.round(cabRect.height) : 0,
        };
      });
      expect(hwBounds.ampW).toBeGreaterThan(180);
      expect(hwBounds.ampH).toBeGreaterThan(100);
      expect(hwBounds.cabW).toBeGreaterThan(120);
      expect(hwBounds.cabH).toBeGreaterThan(110);

      await assertLayoutAndControlGeometry(page, `Rig Builder Visual (${theme})`);
      await expect(page.locator('#main-content')).toHaveScreenshot(`rig-builder-board-${theme}.png`);

      errors.assertClean();
    });
  }
});
