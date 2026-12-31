import { expect, test } from '@playwright/test';
import { getTauriInvocations, installDesktopHarness } from './desktop-harness';
import {
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
} from './helpers';

test.describe('Global Rig Persistence across Sessions & Reloads', () => {
  test('Desktop: remembers selected global rig across reloads on Rig Builder and Today, updates on preset switch, and stays off after bypass', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    const presetSelect = page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select');
    await expect(presetSelect).toBeVisible();

    // 1. Pick a non-default rig preset and enable Global Rig
    await presetSelect.selectOption('british-ac10');
    const globalSwitch = page.getByRole('switch', { name: /Use globally/i });
    await expect(globalSwitch).toHaveAttribute('aria-checked', 'false');
    await globalSwitch.click();
    await expect(globalSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: /^(Enabled|Disabled)$/i })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: /^Enabled$/i })).toBeVisible();
    await expect(page.getByText('4.2 ms')).toBeVisible();

    // Verify immediate disk write without waiting for debounce
    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some((c) => {
          if (c.cmd !== 'write_desktop_document' || c.args?.docKey !== 'practice') return false;
          const payload = JSON.parse(String(c.args.jsonContent ?? '{}')) as {
            globalRigEnabled?: boolean;
            activeRigId?: string;
          };
          return payload.globalRigEnabled === true && payload.activeRigId === 'british-ac10';
        });
      })
      .toBe(true);

    // 2. Reload directly on Rig Builder -> exact preset stays selected AND native live rig reactivates automatically
    await page.reload();
    await expect(page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select')).toHaveValue(
      'british-ac10',
    );
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: /^Enabled$/i })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('4.2 ms')).toBeVisible();
    await expect
      .poll(async () => (await getTauriInvocations(page)).some((c) => c.cmd === 'live_rig_start'))
      .toBe(true);

    // 3. Navigate to Today & reload -> Global Rig status bar restores British Crunch as Live
    await gotoAppRoute(page, '#/');
    const globalBar = page.getByRole('region', { name: 'Active global rig' });
    await expect(globalBar).toBeVisible();
    await expect(globalBar).toContainText('British Crunch (AC10 NAM)');
    await expect(globalBar).toContainText('4.2 ms');

    await page.reload();
    const globalBarAfterReload = page.getByRole('region', { name: 'Active global rig' });
    await expect(globalBarAfterReload).toBeVisible();
    await expect(globalBarAfterReload).toContainText('British Crunch (AC10 NAM)');
    await expect(globalBarAfterReload).toContainText('4.2 ms');
    await expect
      .poll(async () => (await getTauriInvocations(page)).some((c) => c.cmd === 'live_rig_start'))
      .toBe(true);

    // 4. Switch to another preset while global rig is enabled -> reload remembers the new preset
    await gotoAppRoute(page, '#/rig-builder');
    await page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select').selectOption('clean-deluxe');
    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some((c) => {
          if (c.cmd !== 'write_desktop_document' || c.args?.docKey !== 'practice') return false;
          const payload = JSON.parse(String(c.args.jsonContent ?? '{}')) as {
            globalRigEnabled?: boolean;
            activeRigId?: string;
          };
          return payload.globalRigEnabled === true && payload.activeRigId === 'clean-deluxe';
        });
      })
      .toBe(true);

    await page.reload();
    await expect(page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select')).toHaveValue(
      'clean-deluxe',
    );
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'true');
    await gotoAppRoute(page, '#/');
    await expect(page.getByRole('region', { name: 'Active global rig' })).toContainText(
      'Pure Clean (Deluxe NAM)',
    );

    // 5. Clicking Bypass in the Global Rig bar pauses live DSP while keeping the bar & globalRigEnabled
    const activeGlobalBar = page.getByRole('region', { name: 'Active global rig' });
    await activeGlobalBar.getByRole('button', { name: 'Bypass', exact: true }).click();
    await expect(activeGlobalBar).toBeVisible();
    await expect(activeGlobalBar.getByRole('button', { name: 'Bypassed', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some((c) => {
          if (c.cmd !== 'write_desktop_document' || c.args?.docKey !== 'practice') return false;
          const payload = JSON.parse(String(c.args.jsonContent ?? '{}')) as {
            globalRigEnabled?: boolean;
            globalRigBypassed?: boolean;
          };
          return payload.globalRigEnabled === true && payload.globalRigBypassed === true;
        });
      })
      .toBe(true);

    // 1-click resume from the banner without returning to Rig Builder
    await activeGlobalBar.getByRole('button', { name: 'Bypassed', exact: true }).click();
    await expect(activeGlobalBar.getByRole('button', { name: 'Bypass', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(activeGlobalBar).toContainText('4.2 ms');

    // 6. Clicking the close ("Stop using globally") button removes the global rig completely
    await activeGlobalBar.getByRole('button', { name: 'Stop using globally' }).click();
    await expect(page.getByRole('region', { name: 'Active global rig' })).toHaveCount(0);
    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some((c) => {
          if (c.cmd !== 'write_desktop_document' || c.args?.docKey !== 'practice') return false;
          const payload = JSON.parse(String(c.args.jsonContent ?? '{}')) as {
            globalRigEnabled?: boolean;
          };
          return payload.globalRigEnabled === false;
        });
      })
      .toBe(true);

    await page.reload();
    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some(
          (c) => c.cmd === 'read_desktop_document' && c.args?.docKey === 'practice',
        );
      })
      .toBe(true);
    await expect(page.getByRole('region', { name: 'Active global rig' })).toHaveCount(0);
    const startupCalls = await getTauriInvocations(page);
    expect(startupCalls.some((c) => c.cmd === 'live_rig_start')).toBe(false);

    await gotoAppRoute(page, '#/rig-builder');
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('switch', { name: /^Disabled$/i })).toHaveAttribute('aria-checked', 'false');

    errors.assertClean();
  });

  test('Desktop Songs Studio: picking a play-through rig persists across reloads until explicitly bypassed', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');
    const rigButton = page.getByRole('button', { name: /Bypass|Live rig|Play-through rig/i }).first();
    await expect(rigButton).toBeVisible();
    await rigButton.click();

    const pickerDialog = page.locator('dialog[open]').first();
    await expect(pickerDialog).toBeVisible();
    await pickerDialog.getByRole('button', { name: /^80s Heavy \(JCM800 NAM\)/i }).click();
    await expect(pickerDialog).toBeHidden();

    // Reload Songs Studio -> 80s Heavy stays active and live
    await page.reload();
    const globalBar = page.getByRole('region', { name: 'Active global rig' });
    await expect(globalBar).toBeVisible();
    await expect(globalBar).toContainText('80s Heavy (JCM800 NAM)');
    await expect(globalBar).toContainText('4.2 ms');
    await expect(page.getByRole('button', { name: /80s Heavy \(JCM800 NAM\)/i }).first()).toBeVisible();

    // Explicitly switch to Bypass inside the picker -> reload stays Bypass
    await page.getByRole('button', { name: /80s Heavy \(JCM800 NAM\)/i }).first().click();
    const reopenedDialog = page.locator('dialog[open]').first();
    await expect(reopenedDialog).toBeVisible();
    await reopenedDialog.getByRole('button', { name: /Bypass/i }).click();
    await expect(reopenedDialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'Active global rig' })).toHaveCount(0);

    await page.reload();
    await expect
      .poll(async () => {
        const calls = await getTauriInvocations(page);
        return calls.some(
          (c) => c.cmd === 'read_desktop_document' && c.args?.docKey === 'practice',
        );
      })
      .toBe(true);
    await expect(page.getByRole('region', { name: 'Active global rig' })).toHaveCount(0);
    expect((await getTauriInvocations(page)).some((c) => c.cmd === 'live_rig_start')).toBe(false);

    errors.assertClean();
  });

  test('Web: preserves global rig selection across reloads without flipping globalRigEnabled to false', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    const presetSelect = page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select');
    await presetSelect.selectOption('british-ac10');

    const globalSwitch = page.getByRole('switch', { name: /Use globally/i });
    await globalSwitch.click();
    await expect(globalSwitch).toHaveAttribute('aria-checked', 'true');

    // Immediate reload on Rig Builder preserves both selection and enabled state
    await page.reload();
    await expect(page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select')).toHaveValue(
      'british-ac10',
    );
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'true');

    // Navigate to Today & reload -> Global Rig bar remains visible with exact preset
    await gotoAppRoute(page, '#/');
    const bar = page.getByRole('region', { name: 'Active global rig' });
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('British Crunch (AC10 NAM)');
    await page.reload();
    await expect(page.getByRole('region', { name: 'Active global rig' })).toContainText(
      'British Crunch (AC10 NAM)',
    );

    // Switch rig preset while enabled -> reload remembers new preset
    await gotoAppRoute(page, '#/rig-builder');
    await page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select').selectOption('clean-deluxe');
    await page.reload();
    await expect(page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select')).toHaveValue(
      'clean-deluxe',
    );
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'true');

    // Explicitly turn off -> reload stays off
    await page.getByRole('switch', { name: /Use globally/i }).click();
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'false');
    await page.reload();
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'false');
    await gotoAppRoute(page, '#/');
    await expect(page.getByRole('region', { name: 'Active global rig' })).toHaveCount(0);

    errors.assertClean();
  });

  test('JSON backup export and import preserve globalRigEnabled and activeRigId across reloads', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    await page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select').selectOption('british-ac10');
    await page.getByRole('switch', { name: /Use globally/i }).click();
    await expect(page.getByRole('switch', { name: /Use globally/i })).toHaveAttribute('aria-checked', 'true');

    // Export JSON backup from Settings
    await gotoAppRoute(page, '#/settings');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export JSON/i }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream ?? []) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const backupText = Buffer.concat(chunks).toString('utf8');
    const parsed = JSON.parse(backupText) as {
      data?: { globalRigEnabled?: boolean; activeRigId?: string };
    };
    expect(parsed.data?.globalRigEnabled).toBe(true);
    expect(parsed.data?.activeRigId).toBe('british-ac10');

    // Explicitly remove global rig before importing the backup
    await page
      .getByRole('region', { name: 'Active global rig' })
      .getByRole('button', { name: 'Stop using globally' })
      .click();
    await expect(page.getByRole('region', { name: 'Active global rig' })).toHaveCount(0);

    // Import the exported JSON backup and confirm global rig + activeRigId restore across reload
    const fileInput = page.locator('input[type="file"][accept*="json"]').first();
    await fileInput.setInputFiles({
      name: 'global-rig-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backupText, 'utf8'),
    });
    const confirmDialog = page.locator('dialog[open]').first();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: /Import JSON/i }).click();
    await expect(confirmDialog).toBeHidden();

    await expect(page.getByRole('region', { name: 'Active global rig' })).toContainText(
      'British Crunch (AC10 NAM)',
    );
    await page.reload();
    await expect(page.getByRole('region', { name: 'Active global rig' })).toContainText(
      'British Crunch (AC10 NAM)',
    );

    errors.assertClean();
  });
});
