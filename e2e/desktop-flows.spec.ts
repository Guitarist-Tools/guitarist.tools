import { expect, test } from '@playwright/test';
import {
  emitTauriEvent,
  getTauriInvocations,
  installDesktopHarness,
  setDesktopAudioDevicesMock,
  type DesktopAudioDevicesMockConfig,
} from './desktop-harness';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
} from './helpers';

test.describe('Desktop App End-to-End Functional & Tauri IPC Contract Suite', () => {
  test('paired devices remain visible after the PIN expires and the server stops', async ({ page }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await gotoAppRoute(page, '#/settings');
    const sync = page.locator('#settings-sync-cards');
    await sync.getByRole('button', { name: 'Start pairing' }).click();
    const pin = sync.getByText('6-digit PIN');
    await expect(pin).toBeVisible();
    await emitTauriEvent(page, 'sync:status-updated', { event: 'paired', clientName: 'Studio phone' });
    await expect(pin).toBeHidden();
    await expect(sync.getByText('Studio phone', { exact: true })).toBeVisible();
    await expect(sync.getByText('Ready to sync at studio.local:49500')).toBeVisible();
    await sync.getByRole('button', { name: 'Stop server' }).click();
    await expect(sync.getByText('Sync server paused')).toBeVisible();
    await sync.getByRole('button', { name: 'Unpair all devices' }).click();
    await expect(sync.getByText('Studio phone', { exact: true })).toBeHidden();
    expect((await getTauriInvocations(page)).some((call) => call.cmd === 'forget_paired_clients')).toBe(true);
  });

  test('Desktop Settings: Audio Interface, Portable Storage, and Local AI Models hydrate via Tauri IPC', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.waitForTimeout(250);

    // Verify Desktop-only cards rendered with data from Rust IPC commands
    await expect(page.getByRole('heading', { name: 'Data folder', exact: true })).toBeVisible();
    await expect(page.locator('input[value="/Users/test/GuitaristTools"]').first()).toBeVisible();
    await expect(page.getByText('HT-Demucs 6-Stem').first()).toBeVisible();

    // Switch audio input device and verify persistence via write_desktop_document('audio-prefs')
    const inputSelect = page.locator('select').filter({ hasText: 'Focusrite Scarlett 2i2' }).first();
    await expect(inputSelect).toBeVisible();
    await expect(inputSelect.locator('option').first()).toContainText('Fractal Audio AM4');
    await inputSelect.selectOption('Focusrite Scarlett 2i2');
    await page.waitForTimeout(150);

    const calls = await getTauriInvocations(page);
    const cmds = calls.map((c) => c.cmd);
    expect(cmds).toContain('list_audio_devices');
    expect(cmds).toContain('get_desktop_storage_info');
    expect(cmds).toContain('list_local_models');
    expect(
      calls.some(
        (c) =>
          c.cmd === 'write_desktop_document' &&
          (c.args as Record<string, unknown> | undefined)?.docKey === 'audio-prefs',
      ),
    ).toBe(true);

    // Every Desktop Settings select box (including wrapped Language select) stays compact
    await assertLayoutAndControlGeometry(page, 'Desktop Settings (all desktop cards)');
    errors.assertClean();
  });

  test('Desktop Rig Builder Live Input Panel: starts native CoreAudio DSP, opens audio drawer, and stops cleanly', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    await page.waitForTimeout(200);

    // Open collapsible native Audio routing drawer & verify single-line selects
    const audioDrawerBtn = page.getByRole('button', { name: /^Audio$/i }).first();
    await expect(audioDrawerBtn).toBeVisible();
    await audioDrawerBtn.click();
    await page.waitForTimeout(150);
    await assertLayoutAndControlGeometry(page, 'Desktop Rig Builder (Audio Drawer open)');

    // Start live monitoring via accessible switch -> invokes live_rig_start + displays 4.2 ms latency
    const liveSwitch = page.getByRole('switch').first();
    await expect(liveSwitch).toBeVisible();
    await expect(liveSwitch).not.toBeChecked();
    await liveSwitch.click();
    await expect(liveSwitch).toBeChecked();
    await expect(page.getByText('4.2 ms')).toBeVisible();

    const callsAfterStart = await getTauriInvocations(page);
    expect(callsAfterStart.map((c) => c.cmd)).toContain('live_rig_start');

    // Stop live monitoring -> invokes live_rig_stop
    await liveSwitch.click();
    await expect(liveSwitch).not.toBeChecked();
    await page.waitForTimeout(150);
    const callsAfterStop = await getTauriInvocations(page);
    expect(callsAfterStop.map((c) => c.cmd)).toContain('live_rig_stop');

    errors.assertClean();
  });

  test('Rig Builder Audio Settings syncs live output from iRig USB to iPhone Speakers on iOS route change and app resume', async ({
    page,
  }) => {
    const irigCatalog: DesktopAudioDevicesMockConfig = {
      driverBackend: 'CoreAudio (iOS)',
      inputs: [
        {
          name: 'iRig USB',
          displayName: 'iRig USB',
          backend: 'CoreAudio (iOS)',
          direction: 'duplex',
          channels: 1,
          isDefault: true,
          isAudioInterface: true,
          isFractal: false,
        },
      ],
      outputs: [
        {
          name: 'iRig USB',
          displayName: 'iRig USB',
          backend: 'CoreAudio (iOS)',
          direction: 'duplex',
          channels: 2,
          isDefault: true,
          isAudioInterface: true,
          isFractal: false,
        },
      ],
      recommendedInput: 'iRig USB',
      recommendedOutput: 'iRig USB',
    };
    const speakerCatalog: DesktopAudioDevicesMockConfig = {
      driverBackend: 'CoreAudio (iOS)',
      inputs: irigCatalog.inputs,
      outputs: [
        {
          name: 'iPhone Speakers',
          displayName: 'iPhone Speakers',
          backend: 'CoreAudio (iOS)',
          direction: 'output',
          channels: 2,
          isDefault: true,
          isAudioInterface: false,
          isFractal: false,
        },
        {
          name: 'iRig USB',
          displayName: 'iRig USB',
          backend: 'CoreAudio (iOS)',
          direction: 'duplex',
          channels: 2,
          isDefault: false,
          isAudioInterface: true,
          isFractal: false,
        },
      ],
      recommendedInput: 'iRig USB',
      recommendedOutput: 'iPhone Speakers',
    };

    await stubExternalNetwork(page);
    await installDesktopHarness(page, { audioDevices: irigCatalog });
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    const audioDrawerBtn = page.getByRole('button', { name: /^Audio$/i }).first();
    await expect(audioDrawerBtn).toBeVisible();
    await audioDrawerBtn.click();

    const outDeviceSelect = page.getByRole('combobox', { name: 'Out Device', exact: true });
    await expect(outDeviceSelect).toBeVisible();
    await expect(outDeviceSelect).toHaveValue('iRig USB');

    // Explicitly pick iRig USB as output (persists to localStorage)
    await outDeviceSelect.selectOption('iRig USB');
    await expect(outDeviceSelect).toHaveValue('iRig USB');

    // 1. OS switches audio output route to iPhone Speakers via native AVAudioSessionRouteChangeNotification
    await setDesktopAudioDevicesMock(page, speakerCatalog);
    await emitTauriEvent(page, 'audio:route-changed', {
      reason: 'override',
      activeInput: 'iRig USB',
      activeOutput: 'iPhone Speakers',
      outputIsHeadphones: false,
      catalog: speakerCatalog,
    });
    await expect(outDeviceSelect).toHaveValue('iPhone Speakers');

    // 2. Switch back to iRig, then simulate returning from iPhone Settings (foreground visibilitychange + focus)
    await outDeviceSelect.selectOption('iRig USB');
    await expect(outDeviceSelect).toHaveValue('iRig USB');
    await setDesktopAudioDevicesMock(page, speakerCatalog);
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect(outDeviceSelect).toHaveValue('iPhone Speakers');

    errors.assertClean();
  });

  test('Desktop Exercises NativeCoreAudioSync: enumerates interfaces, handles live Tauri events, and stops on route leave', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/exercises');
    await page.getByRole('button', { name: 'Gallop & Rhythm Sync', exact: true }).click();

    // Desktop Gallop & Rhythm Sync renders NativeCoreAudioSync using global Rig Builder audio routing
    await expect(page.getByRole('heading', { name: 'Gallop', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled();
    await assertLayoutAndControlGeometry(page, 'Desktop Exercises (NativeCoreAudioSync)');

    // Simulate a live Rust audio frame event into the webview
    await emitTauriEvent(page, 'rhythm:frame', {
      rms: 0.18,
      peak: 0.34,
      gateOpen: true,
      channelPeaks: [0.34, 0.04, 0.02, 0.01],
    });
    await page.waitForTimeout(100);

    const calls = await getTauriInvocations(page);
    expect(calls.map((c) => c.cmd)).toContain('list_audio_devices');
    const stops = async () => (await getTauriInvocations(page)).filter((c) => c.cmd === 'stop_audio_engine').length;
    const before = await stops();
    const picker = page.getByRole('button', { name: 'Change exercise' });
    await picker.click();
    await expect(page.getByRole('dialog').getByRole('searchbox')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await stops()).toBe(before);
    await picker.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Bend Intonation' }).click();
    await expect(page.locator('h1')).toHaveText('Bend Intonation');
    await expect.poll(stops).toBe(before + 1);

    errors.assertClean();
  });

  test('Desktop Tab Builder persists explicit saves to disk via write_desktop_document("tab-library")', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    await page.getByRole('textbox', { name: 'Tab title' }).fill('Desktop Disk Tab');
    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('7');
    await page.getByRole('button', { name: /^Save$/i }).click();
    await page.waitForTimeout(200);

    const calls = await getTauriInvocations(page);
    expect(
      calls.some(
        (c) =>
          c.cmd === 'write_desktop_document' &&
          (c.args as Record<string, unknown> | undefined)?.docKey === 'tab-library',
      ),
    ).toBe(true);

    errors.assertClean();
  });

  test('Desktop Settings & AI Jam: enables experimental AI Jam, selects 4-bit GPTQ model, and persists across reload', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.waitForTimeout(200);

    // Enable AI Jam Mode (Experimental)
    const jamSwitch = page.getByRole('switch', { name: 'AI Jam', exact: true });
    await expect(jamSwitch).toBeVisible();
    await expect(jamSwitch).not.toBeChecked();
    await jamSwitch.click();
    await expect(jamSwitch).toBeChecked();

    // Model variant picker is tucked inside the Advanced Config expander + all 5 variants appear in Local Models
    const advancedSummary = page.locator('summary', { hasText: /Advanced Config/i });
    await expect(advancedSummary).toBeVisible();
    await advancedSummary.click();
    const modelSelect = page.getByLabel(/^AI Jam model$/i);
    await expect(modelSelect).toBeVisible();
    await expect(modelSelect.locator('option')).toHaveCount(5);
    await expect(page.getByText('Magenta RealTime 3 — 8-bit Compact (8 Codebooks)').first()).toBeVisible();
    await expect(page.getByText('Magenta RealTime 3 — 4-bit Fast (GPTQ)').first()).toBeVisible();
    await expect(page.getByText('Magenta RealTime 3 — 8-bit Studio').first()).toBeVisible();

    // Select 8-bit Compact (8 Codebooks), verify geometry, then select 4-bit Fast (GPTQ)
    await modelSelect.selectOption('magenta_mrt3_q8_cb8');
    await expect(modelSelect).toHaveValue('magenta_mrt3_q8_cb8');
    await modelSelect.selectOption('magenta_mrt3_q4');
    await assertLayoutAndControlGeometry(page, 'Desktop Settings (AI Jam Experimental enabled)');

    // Wait for debounced practice persistence then reload and confirm persistence
    await page.waitForTimeout(350);
    await page.reload();
    await expect(page.getByRole('switch', { name: 'AI Jam', exact: true })).toBeChecked();
    await page.locator('summary', { hasText: /Advanced Config/i }).click();
    await expect(page.getByLabel(/^AI Jam model$/i)).toHaveValue('magenta_mrt3_q4');

    // Navigate to AI Jam Studio and verify selected 4-bit model carries over cleanly inside Advanced expander
    await gotoAppRoute(page, '#/jam');
    await page.waitForTimeout(200);
    await page.locator('summary', { hasText: /Choose a different AI model/i }).click();
    await expect(page.getByLabel(/AI Jam Model/i)).toHaveValue('magenta_mrt3_q4');
    await expect(page.getByLabel(/AI Jam Model/i).locator('option')).toHaveCount(5);
    await assertLayoutAndControlGeometry(page, 'Desktop AI Jam Setup Card');
    errors.assertClean();
  });

  test('Desktop Songs Studio pushes ?song= URL on open so browser Back returns cleanly to library', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');
    const openBtn = page.getByRole('button', { name: 'Open', exact: true }).first();
    await expect(openBtn).toBeVisible();
    await openBtn.click();

    await expect(page).toHaveURL(/#\/track-extraction\?song=job-e2e-neon-riff$/);
    await expect(page.getByRole('button', { name: 'Back to Songs', exact: true })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/#\/track-extraction$/);
    await expect(page.getByRole('button', { name: 'Open', exact: true }).first()).toBeVisible();

    errors.assertClean();
  });

  test('Desktop Settings data folder switch with migrateExisting=false reloads target practice.json without clobbering it', async ({
    page,
  }) => {
    const folderAPractice = JSON.stringify({
      version: 2,
      customWorkouts: [
        {
          id: 'routine-folder-a',
          name: 'Old Folder Routine',
          blocks: [],
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      activeTodayWorkoutId: 'routine-folder-a',
    });
    const folderBPractice = JSON.stringify({
      version: 2,
      customWorkouts: [
        {
          id: 'routine-folder-b',
          name: 'Target Folder Routine',
          blocks: [],
          updatedAt: '2026-12-10T10:00:00.000Z',
        },
      ],
      activeTodayWorkoutId: 'routine-folder-b',
    });

    await stubExternalNetwork(page);
    await installDesktopHarness(page, {
      initialDocsByDir: {
        '/Users/test/GuitaristTools': { practice: folderAPractice },
        '/Users/test/StudioBackup': { practice: folderBPractice },
      },
    });
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    // Confirm initial folder A routine is hydrated first
    await gotoAppRoute(page, '#/workouts');
    await expect(page.getByRole('textbox', { name: 'Routine name' })).toHaveValue(
      'Old Folder Routine',
    );

    // Switch data folder with migrateExisting = false
    await gotoAppRoute(page, '#/settings');
    const pathInput = page.getByLabel(/Folder path/i);
    await expect(pathInput).toBeVisible();
    await pathInput.fill('/Users/test/StudioBackup');
    const copyCheckbox = page.getByRole('checkbox', { name: /Copy JSON files/i });
    await expect(copyCheckbox).toBeChecked();
    await copyCheckbox.uncheck();

    await page.getByRole('button', { name: 'Set folder', exact: true }).click();
    await expect(page.getByText('Now using /Users/test/StudioBackup.')).toBeVisible();

    // Verify target folder's practice.json was hydrated and NOT clobbered
    const calls = await getTauriInvocations(page);
    const switchIdx = calls.findIndex((c) => c.cmd === 'set_desktop_data_dir');
    expect(switchIdx).toBeGreaterThanOrEqual(0);
    const writesAfterSwitch = calls
      .slice(switchIdx + 1)
      .filter(
        (c) =>
          c.cmd === 'write_desktop_document' &&
          (c.args as Record<string, unknown> | undefined)?.docKey === 'practice',
      );
    expect(writesAfterSwitch).toHaveLength(0);

    await gotoAppRoute(page, '#/workouts');
    await expect(page.getByRole('textbox', { name: 'Routine name' })).toHaveValue(
      'Target Folder Routine',
    );

    errors.assertClean();
  });

  test('Desktop corrupt practice.json shows recovery banner, blocks LAN sync push, and recovers via reset', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page, {
      corruptDocKeys: ['practice'],
    });
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    const recoveryAlert = page.getByRole('alert').filter({
      hasText: 'Saved practice data could not be read. Autosave is paused.',
    });
    await expect(recoveryAlert.first()).toBeVisible();

    // Attempting to start pairing while autosave is paused must not overwrite corrupt practice.json
    const sync = page.locator('#settings-sync-cards');
    await sync.getByRole('button', { name: 'Start pairing' }).click();
    const callsBeforeReset = await getTauriInvocations(page);
    expect(
      callsBeforeReset.some(
        (c) =>
          c.cmd === 'write_desktop_document' &&
          (c.args as Record<string, unknown> | undefined)?.docKey === 'practice',
      ),
    ).toBe(false);

    // Resetting all data clears the recovery banner and unlocks disk persistence
    await page.getByRole('button', { name: 'Reset everything', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Reset everything', exact: true }).click();

    await expect(recoveryAlert).toHaveCount(0);
    await expect
      .poll(async () =>
        (await getTauriInvocations(page)).some(
          (c) =>
            c.cmd === 'write_desktop_document' &&
            (c.args as Record<string, unknown> | undefined)?.docKey === 'practice',
        ),
      )
      .toBe(true);

    errors.assertClean();
  });

  test('Desktop Songs Studio paginates past 25 songs and renders all mocked songs', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page, { extraJobCount: 30 });
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');
    await expect(page.getByText('Neon Riff (Studio Session)').first()).toBeVisible();
    await expect(page.getByText('Paginated Song 30').first()).toBeVisible();

    errors.assertClean();
  });
});
