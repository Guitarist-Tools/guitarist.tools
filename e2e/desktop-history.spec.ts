import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

function browserKeyHandled(
  page: Page,
  key: 'BrowserBack' | 'BrowserForward',
  options?: { repeat?: boolean },
) {
  return page.evaluate(
    ({ key, repeat }) => {
      const event = new KeyboardEvent('keydown', { key, repeat, cancelable: true, bubbles: true });
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { key, repeat: options?.repeat ?? false },
  );
}

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
});

for (const platform of ['MacIntel', 'Win32']) {
  test(`${platform} shortcuts follow WebView history without adding navigation buttons`, async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await installDesktopHarness(page);
    await page.addInitScript(platform => {
      Object.defineProperty(navigator, 'platform', { value: platform });
    }, platform);
    const mac = platform === 'MacIntel';
    const back = mac ? 'Meta+[' : 'Alt+ArrowLeft';
    const forward = mac ? 'Meta+]' : 'Alt+ArrowRight';
    await gotoAppRoute(page, '#/tools?tool=tuner');
    const buttons = page.locator('aside, header').getByRole('button', { name: /^(Back|Forward)$/ });
    await expect(buttons).toHaveCount(0);

    // At initial history index 0, pressing Back stays inside the SPA.
    await page.keyboard.press(back);
    await expect(page).toHaveURL(/#\/tools\?tool=tuner$/);

    await page.keyboard.press('?');
    const help = page.getByRole('dialog');
    await expect(help).toContainText('Back / Forward');
    await expect(help.getByText(mac ? '⌘[' : 'Alt+←', { exact: true })).toBeVisible();
    await expect(help.getByText(mac ? '⌘]' : 'Alt+→', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(help).toBeHidden();

    const primary = page.getByRole('navigation', { name: 'Primary', exact: true });
    await primary.getByRole('link', { name: 'Settings' }).click();
    await primary.getByRole('link', { name: 'Tabs' }).click();
    await expect(page).toHaveURL(/#\/tabs$/);

    // Repeated Back keydown is consumed without jumping past one entry.
    expect(await browserKeyHandled(page, 'BrowserBack', { repeat: true })).toBe(true);
    await expect(page).toHaveURL(/#\/tabs$/);

    await page.keyboard.press(back);
    await expect(page).toHaveURL(/#\/settings$/);
    await page.keyboard.press(back);
    await expect(page).toHaveURL(/#\/tools\?tool=tuner$/);
    await page.keyboard.press(forward);
    await expect(page).toHaveURL(/#\/settings$/);
    await page.keyboard.press(forward);
    await expect(page).toHaveURL(/#\/tabs$/);

    if (mac) {
      // Non-US macOS keyboards can also use Cmd+ArrowLeft / Cmd+ArrowRight.
      await page.keyboard.press('Meta+ArrowLeft');
      await expect(page).toHaveURL(/#\/settings$/);
      await page.keyboard.press('Meta+ArrowRight');
      await expect(page).toHaveURL(/#\/tabs$/);
    } else {
      // On Windows/Linux, Alt+ArrowLeft on a focused arrow-key widget (SegmentedControl)
      // navigates Back instead of letting the widget consume the key and mutate its value.
      await page.keyboard.press(back);
      await expect(page).toHaveURL(/#\/settings$/);
      const segmentedRadio = page.locator('button[role="radio"][aria-checked="true"]').first();
      await segmentedRadio.focus();
      const radioNameBefore = await segmentedRadio.textContent();
      await page.keyboard.press('Alt+ArrowLeft');
      await expect(page).toHaveURL(/#\/tools\?tool=tuner$/);
      await page.keyboard.press('Alt+ArrowRight');
      await expect(page).toHaveURL(/#\/settings$/);
      await expect(page.locator('button[role="radio"][aria-checked="true"]').first()).toHaveText(
        radioNameBefore ?? '',
      );
      await page.keyboard.press(forward);
      await expect(page).toHaveURL(/#\/tabs$/);
    }

    await page.goBack();
    await expect(page).toHaveURL(/#\/settings$/);
    await primary.getByRole('link', { name: 'Exercises' }).click();
    await expect(page).toHaveURL(/#\/exercises$/);
    await page.keyboard.press(forward);
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await page.keyboard.press(back);
    await expect(page).toHaveURL(/#\/settings$/);
    await page.setViewportSize({ width: 420, height: 640 });
    await expect(buttons).toHaveCount(0);
    await page.keyboard.press(forward);
    await expect(page).toHaveURL(/#\/exercises$/);
    errors.assertClean();
  });
}

test('Win32 Alt+Arrows work on Songs library and yield to StemMixer when a song is open', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await installDesktopHarness(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32' });
  });
  await gotoAppRoute(page, '#/settings');
  const primary = page.getByRole('navigation', { name: 'Primary', exact: true });
  await primary.getByRole('link', { name: 'Songs' }).click();
  await expect(page).toHaveURL(/#\/track-extraction$/);

  // On Songs Library (no song open), StemMixer is unmounted so Alt+ArrowLeft navigates back.
  await expect(page.getByText('Neon Riff (Studio Session)')).toBeVisible();
  await page.keyboard.press('?');
  const libraryHelp = page.getByRole('dialog');
  await expect(libraryHelp).toContainText('Back / Forward');
  await page.keyboard.press('Escape');
  await expect(libraryHelp).toBeHidden();

  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page).toHaveURL(/#\/settings$/);
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page).toHaveURL(/#\/track-extraction$/);

  // Open a song -> StemMixer registers 'mixer' scope and owns Alt+ArrowLeft / Alt+ArrowRight.
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.keyboard.press('?');
  const mixerHelp = page.getByRole('dialog');
  await expect(mixerHelp).not.toContainText('Back / Forward');
  await expect(mixerHelp.getByText('Alt+←', { exact: true })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(mixerHelp).toBeHidden();

  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page).toHaveURL(/#\/track-extraction\?song=job-e2e-neon-riff$/);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  errors.assertClean();
});

test('desktop navigation preserves unsaved edits, text inputs and modal shortcuts', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: 'New Tab', exact: true }).first().click();
  const title = page.getByRole('textbox', { name: 'Tab title' });
  await title.fill('Unsaved title');
  expect(await browserKeyHandled(page, 'BrowserBack')).toBe(false);
  await title.blur();
  expect(await browserKeyHandled(page, 'BrowserBack')).toBe(true);
  const guard = page.getByRole('dialog', { name: 'Unsaved tab changes' });
  await expect(guard).toBeVisible();
  expect(await browserKeyHandled(page, 'BrowserBack')).toBe(false);
  await guard.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(title).toHaveValue('Unsaved title');
  expect(await browserKeyHandled(page, 'BrowserBack')).toBe(true);
  await expect(guard).toBeVisible();
  // The first close event can arrive after Back has reopened the same dialog.
  await guard.dispatchEvent('close', { bubbles: false, cancelable: false });
  await guard.getByRole('button', { name: 'Save & Leave' }).click();
  await expect(page).toHaveURL(/#\/tabs$/);
  await expect(guard).toBeHidden();
  expect(await browserKeyHandled(page, 'BrowserForward')).toBe(true);
  await expect(title).toHaveValue('Unsaved title');
  errors.assertClean();
});

test('browser and mobile Tauri leave history keys to the host', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/');
  expect(await browserKeyHandled(page, 'BrowserBack')).toBe(false);
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog')).not.toContainText('Back / Forward');
  await page.keyboard.press('Escape');

  await installDesktopHarness(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android' }));
  await page.reload();
  await expect(page.getByRole('main')).toBeVisible();
  expect(await browserKeyHandled(page, 'BrowserBack')).toBe(false);
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog')).not.toContainText('Back / Forward');
  await page.keyboard.press('Escape');
  errors.assertClean();
});
