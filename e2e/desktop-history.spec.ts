import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

function historyControls(page: Page) {
  return {
    back: page.getByRole('button', { name: 'Back', exact: true }),
    forward: page.getByRole('button', { name: 'Forward', exact: true }),
    primary: page.getByRole('navigation', { name: 'Primary', exact: true }),
  };
}

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
});

for (const platform of ['MacIntel', 'Win32']) {
  test(`${platform} moves through the actual WebView history and drops the forward branch on a new link`, async ({ page }) => {
    await installDesktopHarness(page);
    await page.addInitScript(platform => {
      Object.defineProperty(navigator, 'platform', { value: platform });
      // Exercise the fallback used by older WebViews too.
      if (platform === 'Win32') Object.defineProperty(window, 'navigation', { value: undefined });
    }, platform);
    await gotoAppRoute(page, '#/tools?tool=tuner');
    const { back, forward, primary } = historyControls(page);
    await expect(back).toBeDisabled();
    await expect(forward).toBeDisabled();
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog')).toContainText('Back / Forward');
    await page.keyboard.press('Escape');
    await primary.getByRole('link', { name: 'Settings' }).click();
    await expect(back).toBeEnabled();
    await primary.getByRole('link', { name: 'Tabs' }).click();
    await expect(page).toHaveURL(/#\/tabs$/);
    await page.keyboard.press(platform === 'MacIntel' ? 'Meta+[' : 'Alt+ArrowLeft');
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(forward).toBeEnabled();
    await back.click();
    await expect(page).toHaveURL(/#\/tools\?tool=tuner$/);
    await expect(back).toBeDisabled();
    await forward.click();
    await expect(page).toHaveURL(/#\/settings$/);
    await page.keyboard.press(platform === 'MacIntel' ? 'Meta+]' : 'Alt+ArrowRight');
    await expect(page).toHaveURL(/#\/tabs$/);
    await expect(forward).toBeDisabled();

    await page.goBack();
    await expect(forward).toBeEnabled();
    await primary.getByRole('link', { name: 'Exercises' }).click();
    await expect(page).toHaveURL(/#\/exercises$/);
    await expect(forward).toBeDisabled();
  });
}

test('desktop navigation preserves unsaved edits, text inputs and modal shortcuts', async ({ page }) => {
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/tabs');
  const { back, forward } = historyControls(page);
  await page.getByRole('button', { name: 'New Tab', exact: true }).first().click();
  const title = page.getByRole('textbox', { name: 'Tab title' });
  await title.fill('Unsaved title');
  const browserKey = (key: string) => page.evaluate(key => document.activeElement!.dispatchEvent(
    new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true }),
  ), key);
  expect(await browserKey('BrowserBack')).toBe(true);
  await back.click();
  const guard = page.getByRole('dialog', { name: 'Unsaved tab changes' });
  await expect(guard).toBeVisible();
  expect(await browserKey('BrowserBack')).toBe(true);
  await guard.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(title).toHaveValue('Unsaved title');
  await expect(back).toBeEnabled();
  await expect(forward).toBeDisabled();
  await back.focus();
  expect(await browserKey('BrowserBack')).toBe(false);
  await guard.getByRole('button', { name: 'Save & Leave' }).click();
  await expect(page).toHaveURL(/#\/tabs$/);
  await expect(forward).toBeEnabled();
  expect(await browserKey('BrowserForward')).toBe(false);
  await expect(title).toHaveValue('Unsaved title');
});

test('narrow desktop and collapsed sidebar keep both controls reachable', async ({ page }) => {
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/');
  const { back, forward, primary } = historyControls(page);
  await primary.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await back.click();
  await expect(page).toHaveURL(/#\/$/);
  await page.setViewportSize({ width: 420, height: 640 });
  await forward.click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(back).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(420);
});

test('browser and mobile Tauri keep their existing navigation', async ({ page }) => {
  await gotoAppRoute(page, '#/');
  await expect(historyControls(page).forward).toHaveCount(0);
  await installDesktopHarness(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android' }));
  await page.reload();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(historyControls(page).forward).toHaveCount(0);
});
