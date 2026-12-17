import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { getTauriInvocations, installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
});

test('web browser mode hides Desktop Interface Scale controls', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/settings');

  await expect(page.getByTestId('interface-scale-section')).toHaveCount(0);
  await expect(page.getByTestId('ui-scale-hud')).toHaveCount(0);
  errors.assertClean();
});

test('desktop Settings scale presets, stepper, Reset, and persistence survive reload', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/settings');

  const section = page.getByTestId('interface-scale-section');
  await expect(section).toBeVisible();
  await expect(page.getByTestId('ui-scale-value')).toHaveText('100%');

  const resetBtn = section.getByRole('button', { name: 'Reset', exact: true });
  await expect(resetBtn).toBeDisabled();

  // Select preset 115%
  await section.getByRole('button', { name: '115%' }).click();
  await expect(page.getByTestId('ui-scale-value')).toHaveText('115%');
  await expect(section.getByRole('button', { name: '115%' })).toHaveAttribute('aria-pressed', 'true');
  await expect(resetBtn).toBeEnabled();

  // Increment via stepper (+5% -> 120%)
  await section.getByRole('button', { name: 'Increase interface scale' }).click();
  await expect(page.getByTestId('ui-scale-value')).toHaveText('120%');

  await expect.poll(async () => {
    const calls = await getTauriInvocations(page);
    return calls.some((c) => c.cmd === 'set_ui_scale_prefs' && c.args?.uiScale === 1.2);
  }).toBe(true);

  // Reload and verify persisted scale restores cleanly
  await page.reload();
  await expect(page.getByTestId('ui-scale-value')).toHaveText('120%');

  // Reset returns to 100%
  await page.getByTestId('interface-scale-section').getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.getByTestId('ui-scale-value')).toHaveText('100%');
  await expect(page.getByTestId('interface-scale-section').getByRole('button', { name: 'Reset', exact: true })).toBeDisabled();

  errors.assertClean();
});

test('desktop global shortcuts, Ctrl+scrollwheel toggle, Command Palette, and Shortcuts Help work end-to-end', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/settings');

  // Global keyboard zoom in/out/reset shows HUD and updates scale
  await page.keyboard.press('Control+=');
  const hud = page.getByTestId('ui-scale-hud');
  await expect(hud).toBeVisible();
  await expect(hud).toContainText('105%');
  await expect(page.getByTestId('ui-scale-value')).toHaveText('105%');

  await page.keyboard.press('Control+-');
  await expect(page.getByTestId('ui-scale-value')).toHaveText('100%');

  // Ctrl + scrollwheel zooms in while enabled
  await page.evaluate(() => {
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, cancelable: true }));
  });
  await expect(page.getByTestId('ui-scale-value')).toHaveText('105%');
  await expect(hud).toContainText('105%');

  // Clicking Reset directly in the floating HUD returns to 100%
  await hud.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByTestId('ui-scale-value')).toHaveText('100%');

  // Disabling Ctrl/Cmd + scrollwheel in Settings prevents wheel zooming
  const wheelSwitch = page.getByTestId('interface-scale-section').getByRole('switch');
  await expect(wheelSwitch).toBeChecked();
  await wheelSwitch.click();
  await expect(wheelSwitch).not.toBeChecked();

  await page.waitForTimeout(80);
  await page.evaluate(() => {
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, cancelable: true }));
  });
  await expect(page.getByTestId('ui-scale-value')).toHaveText('100%');

  // Command Palette exposes desktop Zoom In command
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog').getByRole('combobox').fill('Zoom in interface');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ui-scale-value')).toHaveText('105%');

  // Reset via Ctrl+0
  await page.keyboard.press('Control+0');
  await expect(page.getByTestId('ui-scale-value')).toHaveText('100%');

  // Shortcut Help dialog lists desktop UI scaling shortcuts
  await page.getByRole('button', { name: /Keyboard shortcuts/i }).first().click();
  await expect(page.getByText('Scale interface up / down')).toBeVisible();
  await expect(page.getByText('Scale interface with scrollwheel')).toBeVisible();

  errors.assertClean();
});

for (const theme of ['dark', 'light'] as const) {
  test(`Desktop Interface Scale settings and HUD pass axe-core WCAG 2.1 AA (${theme} mode)`, async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await installDesktopHarness(page);
    await initTheme(page, theme);
    await gotoAppRoute(page, '#/settings');

    await expect(page.getByTestId('interface-scale-section')).toBeVisible();
    await page.keyboard.press('Control+=');
    await expect(page.getByTestId('ui-scale-hud')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const severe = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    expect(severe).toEqual([]);
    errors.assertClean();
  });
}

test('150% UI scale keeps UiScaleHud strictly above fixed bottom mobile navigation (AUD-012)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 853, height: 547 });
  await installDesktopHarness(page);
  await initTheme(page, 'dark');
  const errors = attachErrorWatchers(page);

  await gotoAppRoute(page, '#/');
  await page.keyboard.press('Control+=');

  const hud = page.getByTestId('ui-scale-hud');
  const mobileNav = page.locator('nav[data-mobile-nav="true"]');
  await expect(hud).toBeVisible();
  await expect(mobileNav).toBeVisible();

  const [hudBox, navBox] = await Promise.all([hud.boundingBox(), mobileNav.boundingBox()]);
  expect(hudBox).not.toBeNull();
  expect(navBox).not.toBeNull();
  expect(hudBox!.y + hudBox!.height).toBeLessThanOrEqual(navBox!.y);

  errors.assertClean();
});
