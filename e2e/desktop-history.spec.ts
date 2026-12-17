import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

function browserKeyHandled(page: Page, key: 'BrowserBack' | 'BrowserForward') {
  return page.evaluate(key => {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true });
    document.activeElement!.dispatchEvent(event);
    return event.defaultPrevented;
  }, key);
}

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
});

for (const platform of ['MacIntel', 'Win32']) {
  test(`${platform} shortcuts follow WebView history without adding navigation buttons`, async ({ page }) => {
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
    await page.keyboard.press('?');
    const help = page.getByRole('dialog');
    await expect(help).toContainText('Back / Forward');
    await expect(help.getByText(mac ? '⌘[' : 'Alt+←', { exact: true })).toBeVisible();
    await expect(help.getByText(mac ? '⌘]' : 'Alt+→', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    const primary = page.getByRole('navigation', { name: 'Primary', exact: true });
    await primary.getByRole('link', { name: 'Settings' }).click();
    await primary.getByRole('link', { name: 'Tabs' }).click();
    await expect(page).toHaveURL(/#\/tabs$/);
    await page.keyboard.press(back);
    await expect(page).toHaveURL(/#\/settings$/);
    await page.keyboard.press(back);
    await expect(page).toHaveURL(/#\/tools\?tool=tuner$/);
    await page.keyboard.press(forward);
    await expect(page).toHaveURL(/#\/settings$/);
    await page.keyboard.press(forward);
    await expect(page).toHaveURL(/#\/tabs$/);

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
  });
}

test('desktop navigation preserves unsaved edits, text inputs and modal shortcuts', async ({ page }) => {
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
  await guard.getByRole('button', { name: 'Save & Leave' }).click();
  await expect(page).toHaveURL(/#\/tabs$/);
  await expect(guard).toBeHidden();
  expect(await browserKeyHandled(page, 'BrowserForward')).toBe(true);
  await expect(title).toHaveValue('Unsaved title');
});

test('browser and mobile Tauri leave history keys to the host', async ({ page }) => {
  await gotoAppRoute(page, '#/');
  expect(await browserKeyHandled(page, 'BrowserBack')).toBe(false);
  await installDesktopHarness(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android' }));
  await page.reload();
  await expect(page.getByRole('main')).toBeVisible();
  expect(await browserKeyHandled(page, 'BrowserBack')).toBe(false);
});
