import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { de } from '../src/i18n/locales/de';
import { installDesktopHarness } from './desktop-harness';
import { assertLayoutAndControlGeometry, gotoAppRoute, stubExternalNetwork } from './helpers';

async function openSettings(page: Page) {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings');
  return page.getByRole('navigation', { name: 'Settings sections' });
}

async function expectSections(nav: Locator, names: string[]) {
  const buttons = nav.getByRole('button');
  await expect(buttons).toHaveCount(names.length);
  for (const [index, name] of names.entries()) {
    await expect(buttons.nth(index)).toHaveAccessibleName(name);
  }
}

async function expectJump(page: Page, name: string) {
  const heading = page.getByRole('heading', { level: 2, name, exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  const picker = page.locator('main nav button[aria-expanded]');
  if (await picker.isVisible()) {
    const bounds = await picker.boundingBox();
    expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(bounds!.y + bounds!.height);
  }
}

test('web index follows scrolling without moving focus and supports keyboard jumps', async ({ page }) => {
  const nav = await openSettings(page);
  const current = nav.locator('[aria-current="location"]');
  await expectSections(nav, ['General', 'Instrument', 'AI', 'Data']);
  await expect(current).toHaveAccessibleName('General');

  const instrument = nav.getByRole('button', { name: 'Instrument', exact: true });
  await instrument.focus();
  await page.keyboard.press('Enter');
  await expectJump(page, 'Instrument');
  await expect(current).toHaveAccessibleName('Instrument');
  await page.keyboard.press('Tab');
  const guitar = page.getByRole('radio', { name: 'Guitar', exact: true });
  await expect(guitar).toBeFocused();

  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect(current).toHaveAccessibleName('Data');
  await expect(nav).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(current).toHaveAccessibleName('General');
  await expect(guitar).toBeFocused();

  // The last two groups are both shorter than the viewport.
  await nav.getByRole('button', { name: 'AI', exact: true }).click();
  await expectJump(page, 'AI');
  await expect(current).toHaveAccessibleName('AI');
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect(current).toHaveAccessibleName('Data');
});

test('scrollspy keeps Data highlighted at bottom with ?previewUpdate=99.0.0 and dynamic banner arrival', async ({
  page,
}) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings', 'previewUpdate=99.0.0');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  const current = nav.locator('[aria-current="location"]');

  await expect(page.locator('[data-update-banner="true"]')).toContainText('v99.0.0');
  await expect(current).toHaveAccessibleName('General');

  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect(current).toHaveAccessibleName('Data');

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(current).toHaveAccessibleName('General');

  // Now simulate the update banner arriving dynamically while on Settings.
  await page.unroute(/google-analytics\.com|googletagmanager\.com|api\.github\.com\/repos\/Guitarist-Tools/i);
  await page.route(
    /google-analytics\.com|googletagmanager\.com|api\.github\.com\/repos\/Guitarist-Tools/i,
    async (route) => {
      const url = route.request().url();
      if (url.includes('api.github.com')) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            tag_name: 'v99.0.0',
            html_url: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v99.0.0',
            draft: false,
            prerelease: false,
          }),
        });
        return;
      }
      await route.fulfill({ status: 204, body: '' });
    },
  );

  await gotoAppRoute(page, '#/settings');
  await expect(page.locator('[data-update-banner="true"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Check now', exact: true }).click();
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect(page.locator('[data-update-banner="true"]')).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect(current).toHaveAccessibleName('Data');
});

test('desktop app includes Audio, Sync and MCP in the section order', async ({ page }) => {
  await installDesktopHarness(page);
  const nav = await openSettings(page);
  await expectSections(nav, ['General', 'Instrument', 'Audio', 'Sync', 'AI', 'MCP', 'Data']);
  await nav.getByRole('button', { name: 'Audio', exact: true }).click();
  await expectJump(page, 'Audio');
  await expect(page.getByRole('heading', { name: 'Audio interface', exact: true })).toBeInViewport();
});

test('the legacy Gemini link stays on AI tab import when desktop model details load', async ({ page }) => {
  await installDesktopHarness(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings#gemini');
  await expect(page.getByText('HT-Demucs 6-Stem', { exact: true })).toBeVisible();
  await expect(page.locator('main nav [aria-current]')).toHaveAccessibleName('AI');
  await expect(page.getByRole('heading', { name: 'AI tab import' })).toBeFocused();
  for (const name of ['OpenAI API key', 'Gemini API key']) {
    await expect(page.getByRole('form', { name }).locator('input[type=password]')).toBeInViewport({ ratio: 1 });
  }
});

test('desktop scan consent is opt-in per provider and clears with the key', async ({ page }) => {
  await installDesktopHarness(page);
  await openSettings(page);
  const openai = page.getByRole('form', { name: 'OpenAI API key' });
  const gemini = page.getByRole('form', { name: 'Gemini API key' });
  const scanBox = (form: ReturnType<typeof page.getByRole>) =>
    form.getByRole('checkbox', { name: /Read tuning automatically/i });
  for (const form of [openai, gemini]) {
    const field = form.locator('input[type=password]');
    await expect(scanBox(form)).toHaveCount(0);
    await expect(form.getByRole('checkbox', { name: /Remember on this device/i })).not.toBeChecked();
    await field.fill('mock-session-only');
    await form.getByRole('button', { name: 'Use for this session' }).click();
    await expect(field).toHaveValue('');
    await expect(scanBox(form)).not.toBeChecked();
  }
  await scanBox(openai).check();
  await expect(scanBox(gemini)).not.toBeChecked();
  await openai.getByRole('button', { name: 'Clear OpenAI API key' }).click();
  await expect(scanBox(openai)).toHaveCount(0);
  await expect(scanBox(gemini)).toBeVisible();
  await openai.locator('input[type=password]').fill('mock-replacement');
  await openai.getByRole('button', { name: 'Use for this session' }).click();
  await expect(scanBox(openai)).not.toBeChecked();
});

test('desktop Remember on this device stores keys in OS credential store, stays out of backups, and forgets cleanly (#130)', async ({ page }) => {
  await installDesktopHarness(page);
  await openSettings(page);
  const openai = page.getByRole('form', { name: 'OpenAI API key' });
  const rememberBox = page.getByRole('checkbox', {
    name: 'Remember on this device (OS credential store) (OpenAI API key)',
    exact: true,
  });
  const geminiRememberBox = page.getByRole('checkbox', {
    name: 'Remember on this device (OS credential store) (Gemini API key)',
    exact: true,
  });
  await expect(rememberBox).toBeVisible();
  await expect(geminiRememberBox).toBeVisible();
  await expect(rememberBox).not.toBeChecked();

  await rememberBox.check();
  await openai.locator('input[type=password]').fill('sk-device-secret-130');
  await openai.getByRole('button', { name: 'Save on this device' }).click();

  await expect(openai).toContainText('Remembered on this device');
  await expect(openai.getByRole('button', { name: 'Forget OpenAI API key' })).toBeVisible();
  // Once configured with an empty draft, the checkbox stays checked & locked until a replacement key is entered.
  await expect(rememberBox).toBeChecked();
  await expect(rememberBox).toBeDisabled();

  const rememberedAxe = await new AxeBuilder({ page })
    .include('#settings-ai-cards')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(rememberedAxe.violations).toEqual([]);

  // Key must never leak into browser storage or desktop practice documents
  const persisted = await page.evaluate(() => {
    const docs = (window as unknown as { __GT_TEST_TAURI__: { getDocs: () => Record<string, string> } })
      .__GT_TEST_TAURI__.getDocs();
    return JSON.stringify([localStorage, sessionStorage, docs]);
  });
  expect(persisted).not.toContain('sk-device-secret-130');

  // Reloading simulates app restart: remembered key hydrates from OS credential store
  await page.reload();
  await expect(openai).toContainText('Remembered on this device');
  await expect(rememberBox).toBeChecked();
  await openai.getByRole('button', { name: 'Forget OpenAI API key' }).click();
  await expect(openai).toContainText('Not set');

  await page.reload();
  await expect(openai).toContainText('Not set');
});

test('desktop explains session-only fallback when OS credential store is unavailable (#130)', async ({ page }) => {
  await installDesktopHarness(page, { tabAiKeyStoreAvailable: false });
  await openSettings(page);
  const gemini = page.getByRole('form', { name: 'Gemini API key' });
  const rememberBox = gemini.getByRole('checkbox', { name: /Remember on this device/i });
  await expect(rememberBox).toBeDisabled();
  const describedBy = await rememberBox.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  const hint = page.locator(`#${describedBy}`);
  await expect(hint).toHaveAttribute('role', 'status');
  await expect(hint).toContainText(
    'OS credential store is unavailable. Keys will last only for this session.',
  );

  const unavailableAxe = await new AxeBuilder({ page })
    .include('#settings-ai-cards')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(unavailableAxe.violations).toEqual([]);
});

test('web offers Gemini for the current page session only', async ({ page }) => {
  await openSettings(page);
  await expect(page.getByRole('form', { name: 'OpenAI API key' })).toHaveCount(0);
  const form = page.getByRole('form', { name: 'Gemini API key' });
  await expect(form.getByRole('checkbox', { name: /Remember on this device/i })).toHaveCount(0);
  const field = form.locator('input[type=password]');
  await field.fill('web-key-for-test');
  await field.press('Enter');
  await expect(form.getByRole('checkbox', { name: /Read tuning automatically/i })).toBeVisible();
  await expect(field).toHaveValue('');
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(stored).not.toContain('web-key-for-test');
  await page.reload();
  await expect(form).toContainText('Not set');
  await expect(form.getByRole('checkbox', { name: /Read tuning automatically/i })).toHaveCount(0);
});

test('backup errors and destructive actions explain what happens to saved chord sequences', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gt_language', 'de'));
  await openSettings(page);
  const file = page.locator('#settings-data-cards input[type="file"]');
  await expect(file).toHaveAttribute('aria-label', de['settings.backup.importBtn']);
  const upload = (text: string) => file.setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text),
  });
  await upload('{');
  await expect(page.getByRole('alert')).toContainText(de['settings.backup.invalidJson']);
  await upload(JSON.stringify({ app: 'guitarist.tools', schemaVersion: 2, data: {} }));
  const modal = page.getByRole('dialog');
  await expect(modal).toContainText(de['settings.backup.confirm']);
  await expect(modal).toContainText('Akkordfolgen (0)');
  await expect(modal).not.toContainText(de['settings.backup.confirmTabs']);
  await modal.getByRole('button', { name: de['common.cancel'] }).click();
  await page.getByRole('button', { name: de['settings.reset.allBtn'] }).click();
  await expect(modal).toContainText(de['settings.reset.allModalBody']);
});

test.describe('Compact Settings picker', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  for (const section of ['AI', 'Data']) {
    test(`tapping the ${section} heading reveals its controls and updates the picker`, async ({ page }) => {
      const nav = await openSettings(page);
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      const heading = page.getByRole('heading', { level: 2, name: section, exact: true });
      const toggle = heading.getByRole('button');
      await toggle.tap();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(heading).not.toBeFocused();
      await expect(heading).toBeInViewport({ ratio: 1 });
      const picker = nav.locator('button[aria-expanded]');
      const pickerBounds = await picker.boundingBox();
      expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(pickerBounds!.y + pickerBounds!.height);
      await expect(picker).toHaveAccessibleName(new RegExp(section));
      const control = section === 'Data'
        ? page.getByRole('button', { name: 'Export JSON' })
        : page.getByRole('heading', { name: 'AI tab import' });
      await expect(control).toBeInViewport();
      await toggle.tap();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });
  }

  test('image import links to the visible key field in the expanded AI section', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: 'Tab library actions' }).tap();
    await page.getByText('Import Tab', { exact: true }).first().tap();
    const modal = page.getByRole('dialog');
    await modal.locator('input[type=file]').setInputFiles({
      name: 'scan.png', mimeType: 'image/png', buffer: Buffer.from('scan'),
    });
    await modal.getByRole('button', { name: 'Import and edit' }).tap();
    await expect(modal.getByRole('alert')).toContainText('Set an API key in Settings for scans and images.');
    const link = modal.getByRole('link', { name: /AI tab import/ });
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await link.tap();
    await expect(page.locator('#settings-ai button')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('heading', { name: 'AI tab import' })).toBeFocused();
    await expect(page.getByRole('form', { name: 'Gemini API key' }).locator('input[type=password]')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('main nav button[aria-expanded]')).toHaveAccessibleName(/AI/);
  });

  test('Escape returns focus and a touch jump reveals backup actions', async ({ page }) => {
    const nav = await openSettings(page);
    const picker = nav.locator('button[aria-expanded]');
    const backup = page.getByRole('button', { name: 'Export JSON' });
    await expect(backup).toBeHidden();
    await expect(picker).toHaveAccessibleName(/General/);
    await picker.tap();
    await expect(picker).toHaveAttribute('aria-expanded', 'true');
    await nav.getByRole('button', { name: 'Data', exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(picker).toHaveAttribute('aria-expanded', 'false');
    await expect(picker).toBeFocused();

    await picker.tap();
    await nav.getByRole('button', { name: 'Data', exact: true }).tap();
    await expectJump(page, 'Data');
    await expect(picker).toHaveAttribute('aria-expanded', 'false');
    await expect(picker).toHaveAccessibleName(/Data/);
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(backup).toBeInViewport();
    await expect(page.getByRole('button', { name: 'AI', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await assertLayoutAndControlGeometry(page, 'Mobile Settings data', { maxSelectHeightPx: 50 });
  });

  test('native phone in landscape can reach Sync below the sticky picker', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await installDesktopHarness(page);
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' }));
    const nav = await openSettings(page);
    const picker = nav.locator('button[aria-expanded]');
    await picker.tap();
    await nav.getByRole('button', { name: 'Sync', exact: true }).tap();
    await expectJump(page, 'Sync');
    await expect(picker).toHaveAccessibleName(/Sync/);
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('heading', { name: 'Device sync', exact: true })).toBeInViewport();
  });

  test('translated native settings fit a narrow phone with enlarged text', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await installDesktopHarness(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' });
      localStorage.setItem('gt_language', 'de');
    });
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/settings');
    await page.addStyleTag({ content: 'html { font-size: 200% }' });
    const nav = page.getByRole('navigation', { name: de['settings.sections.label'] });
    const picker = nav.locator('button[aria-expanded]');
    for (const id of ['audio', 'sync', 'ai', 'data'] as const) {
      const name = de[`settings.sections.${id}`];
      await picker.tap();
      await nav.getByRole('button', { name, exact: true }).tap();
      await expectJump(page, name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    }
  });

  test('notched portrait and landscape settings avoid dead safe-top gap under PageHeader while clearing notch when stuck', async ({
    page,
  }) => {
    const nav = await openSettings(page);
    await page.addStyleTag({
      content: ':root { --android-safe-top: 59px; --android-safe-bottom: 34px; }',
    });

    const header = page.locator('main header').first();
    const picker = nav.locator('button[aria-expanded]');
    await expect(header).toBeVisible();
    await expect(picker).toBeVisible();

    const portraitGap = await page.evaluate(() => {
      const h = document.querySelector('main header')!.getBoundingClientRect();
      const p = document.querySelector('main nav button[aria-expanded]')!.getBoundingClientRect();
      const n = document.querySelector('main nav')!;
      return {
        gap: p.top - h.bottom,
        navPaddingTop: Number.parseFloat(getComputedStyle(n).paddingTop),
      };
    });
    expect(portraitGap.navPaddingTop).toBeLessThanOrEqual(8);
    expect(portraitGap.gap).toBeGreaterThanOrEqual(0);
    expect(portraitGap.gap).toBeLessThanOrEqual(24);

    // Jumping to Data sticks the picker below the 59px notch and keeps the Data heading unobstructed.
    await picker.tap();
    await nav.getByRole('button', { name: 'Data', exact: true }).tap();
    await expectJump(page, 'Data');
    const stuckTop = await nav.evaluate((el) => el.getBoundingClientRect().top);
    expect(stuckTop).toBeGreaterThanOrEqual(58);

    // Landscape with safe-top inset uses capped --landscape-safe-top (20px) and adds zero dead gap at scrollY=0.
    await page.setViewportSize({ width: 852, height: 393 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const landscapeGap = await page.evaluate(() => {
      const h = document.querySelector('main header')!.getBoundingClientRect();
      const p = document.querySelector('main nav button[aria-expanded]')!.getBoundingClientRect();
      const n = document.querySelector('main nav')!;
      return {
        gap: p.top - h.bottom,
        navPaddingTop: Number.parseFloat(getComputedStyle(n).paddingTop),
      };
    });
    expect(landscapeGap.navPaddingTop).toBeLessThanOrEqual(8);
    expect(landscapeGap.gap).toBeGreaterThanOrEqual(0);
    expect(landscapeGap.gap).toBeLessThanOrEqual(24);

    await picker.tap();
    await nav.getByRole('button', { name: 'Data', exact: true }).tap();
    await expectJump(page, 'Data');
    const landscapeStuckTop = await nav.evaluate((el) => el.getBoundingClientRect().top);
    expect(landscapeStuckTop).toBeGreaterThanOrEqual(19);
    expect(landscapeStuckTop).toBeLessThanOrEqual(26);
  });
});
