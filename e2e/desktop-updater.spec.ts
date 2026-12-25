import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  getTauriInvocations,
  installDesktopHarness,
  setDesktopUpdaterMock,
} from './desktop-harness';
import {
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

async function assertBannerZeroOverflowAndA11y(page: Page, contextLabel: string): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    overflow.scrollWidth,
    `${contextLabel}: horizontal overflow (${overflow.scrollWidth} > ${overflow.clientWidth})`,
  ).toBeLessThanOrEqual(overflow.clientWidth + 1);

  const axe = await new AxeBuilder({ page })
    .include('[data-update-banner="true"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    axe.violations,
    `${contextLabel}: axe violations:\n${JSON.stringify(axe.violations, null, 2)}`,
  ).toEqual([]);
}

test.describe('Desktop Tauri In-App Updater (Issue #69)', () => {
  test('full desktop flow: banner, Remind Me Later, focus preservation, Keep Editing cancel, and Save & Leave disk flush before relaunch', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    await installDesktopHarness(page, {
      updater: {
        canAutoUpdate: true,
        updateAvailable: true,
        version: '99.1.0',
        totalBytes: 40_000_000,
        chunkDelayMs: 90,
      },
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('button', { name: /Check now/i }).click();

    const banner = page.locator('[data-update-banner="true"]');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('v99.1.0');
    await expect(banner.getByRole('button', { name: /Download & Update/i })).toBeVisible();
    await expect(banner.getByRole('button', { name: /Remind Me Later/i })).toBeVisible();

    await assertBannerZeroOverflowAndA11y(page, 'Desktop updater available (dark 1280px)');

    // Remind Me Later snoozes the banner and persists across reload
    await banner.getByRole('button', { name: /Remind Me Later/i }).click();
    await expect(banner).toHaveCount(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#main-content').waitFor({ state: 'visible' });
    await expect(banner).toHaveCount(0);

    // Settings Check Now clears snooze and re-reveals the banner
    await page.getByRole('button', { name: /Check now/i }).click();
    await expect(banner).toBeVisible();

    // Activate Download & Update via keyboard and verify focus stays inside the banner across phases
    const downloadBtn = banner.getByRole('button', { name: /Download & Update/i });
    await downloadBtn.focus();
    await page.keyboard.press('Enter');
    const progressEl = banner.locator('progress');
    await expect(progressEl).toBeVisible();
    await expect(banner).toHaveAttribute('data-update-phase', /downloading|installing/);

    // Wait for install completion -> focus moves directly to Restart Now
    await expect(banner).toHaveAttribute('data-update-phase', 'ready', { timeout: 10_000 });
    const restartBtn = banner.getByRole('button', { name: /Restart Now/i });
    await expect(restartBtn).toBeVisible();
    await expect(restartBtn).toBeFocused();
    await expect(banner.getByRole('button', { name: /Later/i })).toBeVisible();
    await assertBannerZeroOverflowAndA11y(page, 'Desktop updater ready (dark 1280px)');

    // Navigate to Tab Builder, create an unsaved edit, and test Keep Editing cancel first
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    const tabTitleInput = page.getByRole('textbox', { name: 'Tab title' });
    await tabTitleInput.fill('Unsaved Update Guard Riff');

    await restartBtn.click();
    const guardDialog = page.locator('dialog[open]').first();
    await expect(guardDialog).toBeVisible();

    // Cancel via Keep Editing -> dialog closes, unsaved title stays intact, no relaunch invoked
    await guardDialog.getByRole('button', { name: /Keep Editing|Stay/i }).first().click();
    await expect(guardDialog).toHaveCount(0);
    await expect(tabTitleInput).toHaveValue('Unsaved Update Guard Riff');
    expect(
      (await getTauriInvocations(page)).some((c) => c.cmd === 'relaunch_desktop_app'),
    ).toBe(false);

    // Click Restart Now again and choose Save & Leave -> tab-library flushes to disk BEFORE relaunch
    await restartBtn.click();
    await expect(guardDialog).toBeVisible();
    await guardDialog.getByRole('button', { name: /Save/i }).first().click();

    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some((c) => c.cmd === 'relaunch_desktop_app');
      })
      .toBe(true);

    const finalCalls = await getTauriInvocations(page);
    const relaunchIdx = finalCalls.findIndex((c) => c.cmd === 'relaunch_desktop_app');
    const lastTabWriteIdx = finalCalls.reduce(
      (acc, c, idx) =>
        c.cmd === 'write_desktop_document' &&
        (c.args as Record<string, unknown> | undefined)?.docKey === 'tab-library'
          ? idx
          : acc,
      -1,
    );
    expect(lastTabWriteIdx).toBeGreaterThanOrEqual(0);
    expect(lastTabWriteIdx).toBeLessThan(relaunchIdx);

    errors.assertClean();
  });

  test('error recovery: install failure -> Download manually & Retry, plus relaunch failure retries relaunch directly', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'light');
    await installDesktopHarness(page, {
      updater: {
        canAutoUpdate: true,
        updateAvailable: true,
        version: '99.2.0',
        failInstall: 'Network connection reset during package verification',
        failRelaunch: 'Installer elevation was canceled',
        chunkDelayMs: 30,
      },
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('button', { name: /Check now/i }).click();

    const banner = page.locator('[data-update-banner="true"]');
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: /Download & Update/i }).click();

    await expect(banner).toHaveAttribute('data-update-phase', 'error', { timeout: 10_000 });
    const alertBox = banner.getByRole('alert');
    await expect(alertBox).toBeVisible();
    await expect(alertBox).toContainText('Network connection reset');
    await assertBannerZeroOverflowAndA11y(page, 'Desktop updater error (light 1280px)');

    // Download manually falls back to opening the official GitHub release URL
    await banner.getByRole('button', { name: /Download manually/i }).click();
    await expect
      .poll(async () => (await getTauriInvocations(page)).some((c) => c.cmd === 'open_release_url'))
      .toBe(true);

    // Clear install error and click Retry -> transitions to ready
    await setDesktopUpdaterMock(page, { failInstall: null });
    await banner.getByRole('button', { name: /Retry/i }).click();
    await expect(banner).toHaveAttribute('data-update-phase', 'ready', { timeout: 10_000 });

    // Relaunch fails (e.g. Windows UAC canceled) -> Retry invokes relaunch_desktop_app without re-downloading
    const installCountBeforeRelaunch = (await getTauriInvocations(page)).filter(
      (c) => c.cmd === 'install_desktop_update',
    ).length;
    await banner.getByRole('button', { name: /Restart Now/i }).click();
    await expect(banner).toHaveAttribute('data-update-phase', 'error', { timeout: 10_000 });
    await expect(banner.getByRole('alert')).toContainText('Installer elevation was canceled');

    await setDesktopUpdaterMock(page, { failRelaunch: null });
    await banner.getByRole('button', { name: /Retry/i }).click();
    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.filter((c) => c.cmd === 'relaunch_desktop_app').length;
      })
      .toBe(2);
    const installCountAfterRetry = (await getTauriInvocations(page)).filter(
      (c) => c.cmd === 'install_desktop_update',
    ).length;
    expect(installCountAfterRetry).toBe(installCountBeforeRelaunch);

    errors.assertClean();
  });

  test('renders indeterminate <progress> cleanly when Content-Length is unknown', async ({ page }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    await installDesktopHarness(page, {
      updater: {
        canAutoUpdate: true,
        updateAvailable: true,
        version: '99.2.5',
        totalBytes: null,
        chunkDelayMs: 140,
      },
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('button', { name: /Check now/i }).click();

    const banner = page.locator('[data-update-banner="true"]');
    await banner.getByRole('button', { name: /Download & Update/i }).click();

    const progress = banner.locator('progress');
    await expect(progress).toBeVisible();
    const valueAttr = await progress.getAttribute('value');
    expect(valueAttr).toBeNull();

    await expect(banner).toHaveAttribute('data-update-phase', 'ready', { timeout: 10_000 });
    errors.assertClean();
  });

  test('non-updatable desktop packages (portable ZIP / Linux .deb) fall back cleanly to GitHub Releases download', async ({
    page,
  }) => {
    await page.route(
      /google-analytics\.com|googletagmanager\.com|api\.github\.com\/repos\/Guitarist-Tools/i,
      async (route) => {
        if (route.request().url().includes('api.github.com')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              tag_name: 'v99.3.0',
              html_url: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v99.3.0',
              draft: false,
              prerelease: false,
            }),
          });
          return;
        }
        await route.fulfill({ status: 204, body: '' });
      },
    );
    await initTheme(page, 'dark');
    await installDesktopHarness(page, {
      updater: {
        canAutoUpdate: false,
        unavailableReason: 'portable',
        updateAvailable: false,
      },
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('button', { name: /Check now/i }).click();

    const banner = page.locator('[data-update-banner="true"]');
    await expect(banner).toBeVisible();
    await expect(banner.getByRole('button', { name: /Download v99\.3\.0/i })).toBeVisible();
    await expect(banner.getByRole('button', { name: /Download & Update/i })).toHaveCount(0);

    await banner.getByRole('button', { name: /Download v99\.3\.0/i }).click();
    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some(
          (c) =>
            c.cmd === 'open_release_url' &&
            c.args?.url === 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v99.3.0',
        );
      })
      .toBe(true);

    errors.assertClean();
  });

  for (const theme of ['dark', 'light'] as readonly ThemeMode[]) {
    test(`narrow desktop viewport (420x640, ${theme}) renders banner cleanly with zero overflow and zero WCAG AA violations`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 420, height: 640 });
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      await installDesktopHarness(page, {
        updater: {
          canAutoUpdate: true,
          updateAvailable: true,
          version: '99.4.0',
          chunkDelayMs: 40,
        },
      });
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/settings');
      await page.getByRole('button', { name: /Check now/i }).click();

      const banner = page.locator('[data-update-banner="true"]');
      await expect(banner).toBeVisible();
      await assertBannerZeroOverflowAndA11y(page, `Narrow desktop available (${theme} 420x640)`);

      await banner.getByRole('button', { name: /Download & Update/i }).click();
      await expect(banner).toHaveAttribute('data-update-phase', 'ready', { timeout: 10_000 });
      await assertBannerZeroOverflowAndA11y(page, `Narrow desktop ready (${theme} 420x640)`);

      errors.assertClean();
    });
  }

  for (const locale of ['de', 'fr'] as const) {
    test(`280px effective width (420px @ 150% zoom) in locale=${locale} has zero horizontal overflow`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 280, height: 640 });
      await stubExternalNetwork(page);
      await initTheme(page, 'dark');
      await installDesktopHarness(page, {
        updater: {
          canAutoUpdate: true,
          updateAvailable: true,
          version: '99.4.5',
          chunkDelayMs: 25,
        },
      });
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/settings');
      const langSelect = page.locator('select').first();
      await langSelect.selectOption(locale);
      await page.waitForTimeout(150);

      await page.locator('section').filter({ hasText: /v2\./ }).first().getByRole('button').first().click();
      const banner = page.locator('[data-update-banner="true"]');
      await expect(banner).toBeVisible();

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(
        overflow.scrollWidth,
        `280px ${locale}: overflow ${overflow.scrollWidth} > ${overflow.clientWidth}`,
      ).toBeLessThanOrEqual(overflow.clientWidth + 1);

      errors.assertClean();
    });
  }

  for (const themePreset of ['studio', 'walnut', 'manuscript'] as const) {
    test(`theme preset "${themePreset}" passes axe-core WCAG 2.1 AA across available and ready states`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await page.addInitScript((preset: string) => {
        window.localStorage.setItem('color-scheme', preset);
      }, themePreset);
      await installDesktopHarness(page, {
        updater: {
          canAutoUpdate: true,
          updateAvailable: true,
          version: '99.4.9',
          chunkDelayMs: 25,
        },
      });
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/settings');
      await page.getByRole('button', { name: /Check now/i }).click();

      const banner = page.locator('[data-update-banner="true"]');
      await expect(banner).toBeVisible();
      await assertBannerZeroOverflowAndA11y(page, `Theme ${themePreset} available`);

      await banner.getByRole('button', { name: /Download & Update/i }).click();
      await expect(banner).toHaveAttribute('data-update-phase', 'ready', { timeout: 10_000 });
      await assertBannerZeroOverflowAndA11y(page, `Theme ${themePreset} ready`);

      errors.assertClean();
    });
  }

  test('Settings toggle disables/re-enables automatic notifications and triggers in-app update from Settings card', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    await installDesktopHarness(page, {
      updater: {
        canAutoUpdate: true,
        updateAvailable: true,
        version: '99.5.0',
        chunkDelayMs: 25,
      },
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('button', { name: /Check now/i }).click();

    const banner = page.locator('[data-update-banner="true"]');
    await expect(banner).toBeVisible();

    const updatesSwitch = page.getByRole('switch', { name: /App updates/i });
    await expect(updatesSwitch).toBeChecked();
    await updatesSwitch.click();
    await expect(updatesSwitch).not.toBeChecked();
    await expect(banner).toHaveCount(0);

    await updatesSwitch.click();
    await expect(updatesSwitch).toBeChecked();
    await page.getByRole('button', { name: /Check now/i }).click();

    const settingsSection = page.locator('section').filter({ hasText: /App updates/i }).first();
    await expect(
      settingsSection.getByRole('button', { name: /Download & Update/i }),
    ).toBeVisible();
    await settingsSection.getByRole('button', { name: /Download & Update/i }).click();

    await expect(
      settingsSection.getByRole('button', { name: /Restart Now/i }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      settingsSection.getByRole('button', { name: /Check now/i }),
    ).toBeDisabled();

    errors.assertClean();
  });

  test('release channel toggle switches to Beta, persists across reload, detects prerelease, and passes WCAG AA', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    await installDesktopHarness(page, {
      updater: {
        canAutoUpdate: true,
        updateAvailable: false,
        version: null,
        betaVersion: '99.1.0-beta.1',
      },
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    const stableRadio = page.getByRole('radio', { name: /^Stable$/i });
    const betaRadio = page.getByRole('radio', { name: /^Beta$/i });
    await expect(stableRadio).toHaveAttribute('aria-checked', 'true');
    await expect(betaRadio).toHaveAttribute('aria-checked', 'false');

    await betaRadio.click();
    await expect(betaRadio).toHaveAttribute('aria-checked', 'true');

    const banner = page.locator('[data-update-banner="true"]');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('v99.1.0-beta.1');
    await assertBannerZeroOverflowAndA11y(page, 'Desktop updater beta channel (dark 1280px)');

    const calls = await getTauriInvocations(page);
    expect(
      calls.some(
        (c) =>
          c.cmd === 'check_desktop_update' &&
          (c.args as Record<string, unknown> | undefined)?.channel === 'beta',
      ),
    ).toBe(true);

    // Channel selection persists locally across reload.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#main-content').waitFor({ state: 'visible' });
    await expect(page.getByRole('radio', { name: /^Beta$/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    const cardAxe = await new AxeBuilder({ page })
      .include('section')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      cardAxe.violations.filter((v) =>
        v.nodes.some((n) => n.html.includes('radiogroup') || n.html.includes('channel')),
      ),
    ).toEqual([]);

    errors.assertClean();
  });
});
