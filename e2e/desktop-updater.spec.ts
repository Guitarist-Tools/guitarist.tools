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
  test('full desktop flow: banner actions, Remind Me Later snooze, progress bar, Restart Now, and unsaved-work guard', async ({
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

    // Trigger manual check so we don't wait for the 2.5s startup timer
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

    // Download & Update streams deterministic <progress> bar and transitions to Update ready
    await banner.getByRole('button', { name: /Download & Update/i }).click();
    const progressEl = banner.locator('progress');
    await expect(progressEl).toBeVisible();
    await expect(banner).toHaveAttribute('data-update-phase', /downloading|installing/);

    // Wait for install completion -> Restart Now + Later
    await expect(banner).toHaveAttribute('data-update-phase', 'ready', { timeout: 10_000 });
    await expect(banner.getByRole('button', { name: /Restart Now/i })).toBeVisible();
    await expect(banner.getByRole('button', { name: /Later/i })).toBeVisible();
    await assertBannerZeroOverflowAndA11y(page, 'Desktop updater ready (dark 1280px)');

    // Navigate to Tab Builder, create an unsaved change, and assert Restart Now is guarded
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await page.getByRole('textbox', { name: 'Tab title' }).fill('Unsaved Update Guard Riff');

    await banner.getByRole('button', { name: /Restart Now/i }).click();
    const guardDialog = page.locator('dialog[open]').first();
    await expect(guardDialog).toBeVisible();

    // Must NOT have invoked relaunch while unsaved-changes dialog is awaiting confirmation
    const callsBeforeConfirm = await getTauriInvocations(page);
    expect(callsBeforeConfirm.some((c) => c.cmd === 'relaunch_desktop_app')).toBe(false);

    await guardDialog.getByRole('button', { name: /Discard/i }).first().click();

    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some((c) => c.cmd === 'relaunch_desktop_app');
      })
      .toBe(true);

    errors.assertClean();
  });

  test('error recovery: displays role="alert", supports Download manually fallback and Retry', async ({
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
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some((c) => c.cmd === 'open_release_url');
      })
      .toBe(true);

    // Clear simulated failure and click Retry -> transitions cleanly to ready
    await setDesktopUpdaterMock(page, { failInstall: null });
    await banner.getByRole('button', { name: /Retry/i }).click();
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

    // Turning off App Updates switch hides the idle banner
    const updatesSwitch = page.getByRole('switch', { name: /App updates/i });
    await expect(updatesSwitch).toBeChecked();
    await updatesSwitch.click();
    await expect(updatesSwitch).not.toBeChecked();
    await expect(banner).toHaveCount(0);

    // Re-enabling and checking from Settings allows triggering Download & Update directly inside Settings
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

    errors.assertClean();
  });
});
