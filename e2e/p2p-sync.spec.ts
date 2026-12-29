import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installDesktopHarness, getTauriInvocations } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

test.describe('All-device P2P LAN Sync', () => {
  test('Desktop pairs with multiple LAN peers via Wi-Fi discovery + pairing link, syncs tabs in Tab Library, and hosts cleanly', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);
    await installDesktopHarness(page);

    await page.addInitScript(() => {
      type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
      const ipc = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } }).__TAURI_INTERNALS__;
      const origInvoke = ipc.invoke;
      ipc.invoke = async (cmd, args) => {
        if (cmd === 'discover_lan_peers') {
          await origInvoke(cmd, args);
          return [
            {
              deviceId: 'laptop-b-id',
              deviceName: 'Travel Laptop',
              host: '192.168.1.25:47832',
              pairingActive: true,
              version: '2.49.0',
              alreadyPaired: false,
            },
          ];
        }
        return origInvoke(cmd, args);
      };
    });

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Sync', exact: true }).click();

    // 1. Desktop sees BOTH "Connect to a device" and "Share this device"
    await expect(page.getByRole('heading', { name: /Connect to a device/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Share this device/i })).toBeVisible();

    // 2. Host server shows QR, PIN, address, and copy buttons
    await page.getByRole('button', { name: /Start pairing/i }).click();
    await expect(page.getByRole('img', { name: /Pairing QR code/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Copy 6-digit PIN/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Copy device address/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Copy pairing link/i })).toBeVisible();

    // 3. Scan Wi-Fi discovers Travel Laptop -> Select pre-fills address -> Pair!
    const hostTextbox = page.getByRole('textbox', { name: 'Device address' });
    const pinTextbox = page.getByRole('textbox', { name: '6-digit PIN' });
    await page.getByRole('button', { name: /Scan Wi-Fi/i }).click();
    await expect(page.getByText('Travel Laptop')).toBeVisible();
    await page.getByRole('button', { name: /^Select$/i }).click();
    await expect(hostTextbox).toHaveValue('192.168.1.25:47832');
    await pinTextbox.fill('654321');
    await page.getByRole('button', { name: /Pair device/i }).click();

    await expect(page.getByText('Travel ThinkPad', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Sync now/i })).toBeVisible();

    // 4. Pair a SECOND device by pasting a gt-pair:// link into "Pair another device"
    await page.getByText(/Pair another device/i).click();
    await hostTextbox.fill('gt-pair://192.168.1.88:47832?pin=778899');
    await expect(hostTextbox).toHaveValue('192.168.1.88:47832');
    await expect(pinTextbox).toHaveValue('778899');
    await page.getByRole('button', { name: /Pair device/i }).click();

    await expect(page.getByRole('heading', { name: /Paired devices \(2\)/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Sync all/i }).first()).toBeVisible();

    // 5. Sync all syncs both peers cleanly
    await page.getByRole('button', { name: /Sync all/i }).first().click();
    await expect
      .poll(async () =>
        (await getTauriInvocations(page)).filter((c) => c.cmd === 'sync_progress_two_way').length,
      )
      .toBeGreaterThanOrEqual(2);

    // 6. Tab Library header exposes one-click Sync button on paired Desktop
    await gotoAppRoute(page, '#/tabs');
    const tabSyncBtn = page.getByRole('button', { name: /^Sync \(Paired\)$/i });
    await expect(tabSyncBtn).toBeVisible();
    await tabSyncBtn.click();
    await expect(page.getByRole('status').filter({ hasText: /Synced 2 devices/i }).first()).toBeVisible();

    // 7. WCAG 2.1 AA axe check on desktop Settings -> Sync in Dark and Light modes
    for (const theme of ['dark', 'light'] as const) {
      await initTheme(page, theme);
      await gotoAppRoute(page, '#/settings');
      await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Sync', exact: true }).click();
      await expect(page.getByRole('heading', { name: /Device sync/i })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const serious = results.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(serious, `axe violations in ${theme} mode`).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }

    errors.assertClean();
  });

  test('Mobile device can also host a pairing server (Mobile-to-Mobile / Desktop-to-Mobile) cleanly', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      userAgent: 'iPhone',
    });
    const page = await context.newPage();
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);
    await installDesktopHarness(page);

    await gotoAppRoute(page, '#/settings');
    await expect(page.getByRole('button', { name: /Scan QR code/i })).toBeVisible();

    // Mobile exposes "Share this device" disclosure so another phone or laptop can pair with it!
    await page.getByText(/Share this device/i).click();
    await page.getByRole('button', { name: /Start pairing/i }).click();
    await expect(page.getByRole('img', { name: /Pairing QR code/i })).toBeVisible();
    await expect(page.getByText('123 456')).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    expect(serious).toEqual([]);

    errors.assertClean();
    await context.close();
  });
});
