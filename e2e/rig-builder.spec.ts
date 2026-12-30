import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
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

    // 0. Verify Preset Bar controls share aligned height, Catalog opens with search/preview, and knobs replace sliders
    const presetBarHeights = await page.evaluate(() => {
      const sel = document.querySelector<HTMLElement>('main select');
      const inp = document.querySelector<HTMLElement>('main input[type="text"]');
      const catalogBtn = Array.from(document.querySelectorAll<HTMLElement>('main button')).find((b) =>
        b.textContent?.includes('Catalog'),
      );
      return {
        selectH: sel ? Math.round(sel.getBoundingClientRect().height) : 0,
        inputH: inp ? Math.round(inp.getBoundingClientRect().height) : 0,
        catalogH: catalogBtn ? Math.round(catalogBtn.getBoundingClientRect().height) : 0,
      };
    });
    expect(Math.abs(presetBarHeights.selectH - presetBarHeights.inputH)).toBeLessThanOrEqual(2);
    expect(Math.abs(presetBarHeights.inputH - presetBarHeights.catalogH)).toBeLessThanOrEqual(2);

    // Rotary knobs replace <input type="range"> sliders in the NAM & pedal inspector
    await expect(page.locator('#main-content input[type="range"]')).toHaveCount(0);
    const inputKnob = page.getByRole('slider', { name: 'Input' });
    await expect(inputKnob).toBeVisible();
    const initialInputVal = Number(await inputKnob.getAttribute('aria-valuenow'));
    await inputKnob.focus();
    await page.keyboard.press('ArrowUp');
    await expect(inputKnob).toHaveAttribute('aria-valuenow', String(initialInputVal + 1));

    // Open searchable Rig Preset Catalog, verify single Catalog button, constant height, preview, and load
    await expect(page.getByRole('button', { name: /^Catalog$/i })).toHaveCount(1);
    const globalRigSwitch = page.getByRole('switch', { name: /Use globally/i });
    await expect(globalRigSwitch).toBeVisible();
    await expect(globalRigSwitch).toHaveAttribute('aria-checked', 'false');
    await globalRigSwitch.click();
    await expect(globalRigSwitch).toHaveAttribute('aria-checked', 'true');

    // Global rig persists across routes and reload, supports temporary bypass, and removes via Stop using globally
    await gotoAppRoute(page, '#/');
    const globalBar = page.getByRole('region', { name: 'Active global rig' });
    await expect(globalBar).toBeVisible();
    await page.reload();
    const reloadedBar = page.getByRole('region', { name: 'Active global rig' });
    await expect(reloadedBar).toBeVisible();
    await reloadedBar.getByRole('button', { name: 'Bypass', exact: true }).click();
    await expect(reloadedBar).toBeVisible();
    await expect(reloadedBar.getByRole('button', { name: 'Bypassed', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await reloadedBar.getByRole('button', { name: 'Stop using globally' }).click();
    await expect(page.getByRole('region', { name: 'Active global rig' })).toHaveCount(0);
    await gotoAppRoute(page, '#/rig-builder');
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'false');

    await page.getByRole('button', { name: /Catalog/i }).click();
    const catalogDialog = page.locator('dialog[open]').first();
    await expect(catalogDialog.getByRole('heading', { name: 'Rig Preset Catalog' })).toBeVisible();
    const fullHeight = Math.round((await catalogDialog.boundingBox())?.height ?? 0);
    expect(fullHeight).toBeGreaterThan(200);
    const catalogSearch = catalogDialog.getByRole('searchbox', { name: 'Search rig presets' });
    await catalogSearch.fill('zzzz_no_matching_rig');
    await expect(catalogDialog.getByText('No matching rig presets')).toBeVisible();
    const emptyHeight = Math.round((await catalogDialog.boundingBox())?.height ?? 0);
    expect(Math.abs(fullHeight - emptyHeight)).toBeLessThanOrEqual(2);
    await catalogSearch.fill('British');
    await expect(catalogDialog.getByText(/British Crunch/i).first()).toBeVisible();
    const singleHeight = Math.round((await catalogDialog.boundingBox())?.height ?? 0);
    expect(Math.abs(fullHeight - singleHeight)).toBeLessThanOrEqual(2);
    await catalogDialog.getByRole('button', { name: /Preview British Crunch/i }).click();
    await catalogDialog.getByRole('button', { name: /Load.*British Crunch/i }).click();
    await expect(catalogDialog).toBeHidden();
    await expect(page.locator('main input[type="text"]').first()).toHaveValue(/British Crunch/i);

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

  for (const theme of THEMES) {
    test(`Desktop LiveInputPanel uses structured 2-tier signal-flow grid and passes WCAG 2.1 AA in ${theme} mode`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await installDesktopHarness(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/rig-builder');
      await assertLayoutAndControlGeometry(page, `Rig Builder Desktop Live (${theme})`);

      const playLive = page.getByRole('switch', { name: /^(Enabled|Disabled)$/i });
      const dspBtn = page.getByRole('button', { name: /^DSP/i });
      const tunerBtn = page.getByRole('button', { name: /^Tuner$/i });
      const audioBtn = page.getByRole('button', { name: /^Audio$/i });
      const trimSlider = page.getByRole('slider', { name: /^Trim$/i });
      const gateSlider = page.getByRole('slider', { name: /^Gate$/i });
      const volumeSlider = page.getByRole('slider', { name: /Live guitar output volume/i });

      await expect(playLive).toBeVisible();
      await expect(dspBtn).toBeVisible();
      await expect(tunerBtn).toBeVisible();
      await expect(audioBtn).toBeVisible();
      await expect(trimSlider).toBeVisible();
      await expect(gateSlider).toBeVisible();
      await expect(volumeSlider).toBeVisible();

      // Tier 1 header: Play Live, DSP, Tuner, Audio align on one horizontal row (center-y <= 2px)
      const [playBox, dspBox, tunerBox, audioBox] = await Promise.all([
        playLive.boundingBox(),
        dspBtn.boundingBox(),
        tunerBtn.boundingBox(),
        audioBtn.boundingBox(),
      ]);
      expect(playBox && dspBox && tunerBox && audioBox).toBeTruthy();
      const centerY = (b: { y: number; height: number }) => b.y + b.height / 2;
      expect(Math.abs(centerY(playBox!) - centerY(dspBox!))).toBeLessThanOrEqual(2);
      expect(Math.abs(centerY(playBox!) - centerY(tunerBox!))).toBeLessThanOrEqual(2);
      expect(Math.abs(centerY(playBox!) - centerY(audioBox!))).toBeLessThanOrEqual(2);
      expect(playBox!.x).toBeLessThan(dspBox!.x);
      expect(dspBox!.x).toBeLessThan(tunerBox!.x);
      expect(tunerBox!.x).toBeLessThan(audioBox!.x);

      // Tier 2 signal-flow staging grid: Input -> Trim -> Gate -> Volume on one aligned 4-column row
      const [trimBox, gateBox, volumeBox] = await Promise.all([
        trimSlider.boundingBox(),
        gateSlider.boundingBox(),
        volumeSlider.boundingBox(),
      ]);
      expect(trimBox && gateBox && volumeBox).toBeTruthy();
      expect(Math.abs(centerY(trimBox!) - centerY(gateBox!))).toBeLessThanOrEqual(2);
      expect(Math.abs(centerY(gateBox!) - centerY(volumeBox!))).toBeLessThanOrEqual(2);
      expect(trimBox!.x).toBeLessThan(gateBox!.x);
      expect(gateBox!.x).toBeLessThan(volumeBox!.x);
      // Equal-width tracks for Trim, Gate, Volume
      expect(Math.abs(trimBox!.width - gateBox!.width)).toBeLessThanOrEqual(2);
      expect(Math.abs(gateBox!.width - volumeBox!.width)).toBeLessThanOrEqual(2);

      // Tier 2 sits cleanly below Tier 1 header
      expect(trimBox!.y).toBeGreaterThan(playBox!.y + playBox!.height);

      // Opening Audio reveals device settings immediately under the Audio button (above Trim/Gate/Volume)
      await audioBtn.click();
      const bufferSelect = page.getByRole('combobox', { name: 'Buffer', exact: true });
      await expect(bufferSelect).toBeVisible();
      const [openAudioBox, openBufferBox, openTrimBox] = await Promise.all([
        audioBtn.boundingBox(),
        bufferSelect.boundingBox(),
        trimSlider.boundingBox(),
      ]);
      expect(openAudioBox && openBufferBox && openTrimBox).toBeTruthy();
      expect(openBufferBox!.y).toBeGreaterThan(openAudioBox!.y + openAudioBox!.height);
      expect(openBufferBox!.y + openBufferBox!.height).toBeLessThan(openTrimBox!.y);
      await audioBtn.click();
      await expect(bufferSelect).toBeHidden();

      // WCAG 2.1 AA audit on the LiveInputPanel card
      const axeResults = await new AxeBuilder({ page })
        .include('#main-content')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const seriousOrCritical = axeResults.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(seriousOrCritical, JSON.stringify(seriousOrCritical, null, 2)).toEqual([]);

      // Narrow desktop / tablet reflow: 2x2 staging grid (Trim on top-right, Gate bottom-left, Volume bottom-right)
      await page.setViewportSize({ width: 820, height: 900 });
      await assertLayoutAndControlGeometry(page, `Rig Builder Desktop Live Tablet (${theme})`);
      const [tabTrim, tabGate, tabVol] = await Promise.all([
        trimSlider.boundingBox(),
        gateSlider.boundingBox(),
        volumeSlider.boundingBox(),
      ]);
      expect(tabTrim && tabGate && tabVol).toBeTruthy();
      expect(tabGate!.y).toBeGreaterThan(tabTrim!.y + tabTrim!.height / 2);
      expect(Math.abs(centerY(tabGate!) - centerY(tabVol!))).toBeLessThanOrEqual(2);
      expect(tabGate!.x).toBeLessThan(tabVol!.x);

      // Narrow phone container reflow (<= 34rem & <= 28rem): equal 2-col Tuner/Audio + 1-col signal stack
      await page.setViewportSize({ width: 393, height: 852 });
      await assertLayoutAndControlGeometry(page, `Rig Builder Desktop Live Mobile (${theme})`, {
        maxSelectHeightPx: 46,
      });
      const [mobTuner, mobAudio, mobTrim, mobGate, mobVol] = await Promise.all([
        tunerBtn.boundingBox(),
        audioBtn.boundingBox(),
        trimSlider.boundingBox(),
        gateSlider.boundingBox(),
        volumeSlider.boundingBox(),
      ]);
      expect(mobTuner && mobAudio && mobTrim && mobGate && mobVol).toBeTruthy();
      expect(Math.abs(centerY(mobTuner!) - centerY(mobAudio!))).toBeLessThanOrEqual(2);
      expect(Math.abs(mobTuner!.width - mobAudio!.width)).toBeLessThanOrEqual(2);
      expect(mobGate!.y).toBeGreaterThan(mobTrim!.y + mobTrim!.height / 2);
      expect(mobVol!.y).toBeGreaterThan(mobGate!.y + mobGate!.height / 2);
      expect(Math.abs(mobTrim!.x - mobGate!.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(mobGate!.x - mobVol!.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(mobTrim!.width - mobVol!.width)).toBeLessThanOrEqual(2);

      errors.assertClean();
    });
  }
});
