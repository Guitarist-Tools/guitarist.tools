import { expect, test } from '@playwright/test';
import { getTauriInvocations, installDesktopHarness, MOCK_TRACKS_API_URL } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

const SAMPLE_TAKE = {
  id: 'take-audit-b4',
  title: 'Paranoid — Take 3',
  source: 'song_take',
  captureMode: 'rig_mix',
  createdAtIso: '1765500000',
  durationSec: 42.0,
  sampleRate: 48_000,
  songId: 'job-e2e-neon-riff',
  songTitle: 'Paranoid',
  songArtist: 'Black Sabbath',
  songStartSec: 0,
  playbackRate: 1,
  rigName: 'JCM800 Crunch',
  bpm: 164,
  starred: false,
  hasWet: true,
  hasDryDi: true,
  hasMix: true,
  wetPeaks: Array.from({ length: 48 }, (_, i) => Number((0.25 + 0.6 * Math.abs(Math.sin(i * 0.3))).toFixed(2))),
  mixPeaks: Array.from({ length: 48 }, (_, i) => Number((0.3 + 0.6 * Math.abs(Math.sin(i * 0.27 + 0.4))).toFixed(2))),
  markers: [{ id: 'm1', label: 'Solo', timeSec: 18.5 }],
  totalBytes: 12 * 1024 * 1024,
  droppedFrames: 0,
  clipped: false,
  syncedToDesktop: false,
  syncedAtIso: null,
  sourceDeviceName: 'Pixel 9 Pro',
};

test.describe('Batch 4 Core, Logic & Mobile Regression Suite', () => {
  test('AUD-012: Android safe-area inset variables clear headers & mobile nav in portrait and landscape', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    const injectInsets = async () => {
      await page.evaluate(() => {
        const s = document.documentElement.style;
        s.setProperty('--android-safe-top', '48px');
        s.setProperty('--android-safe-bottom', '34px');
        s.setProperty('--android-safe-left', '24px');
        s.setProperty('--android-safe-right', '24px');
      });
    };

    // 1. Portrait 393x852 across #/ and #/track-extraction
    await page.setViewportSize({ width: 393, height: 852 });
    for (const hash of ['#/', '#/track-extraction']) {
      await gotoAppRoute(page, hash);
      await injectInsets();
      await page.waitForTimeout(80);

      const portraitMetrics = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('nav[aria-label="Mobile"]');
        const header = document.querySelector<HTMLElement>('header');
        const main = document.querySelector<HTMLElement>('#main-content');
        const headerStyle = header ? window.getComputedStyle(header) : null;
        const navStyle = nav ? window.getComputedStyle(nav) : null;
        const mainStyle = main ? window.getComputedStyle(main) : null;
        const firstNavItem = nav?.querySelector<HTMLElement>('a, button');
        const firstHeaderItem = header?.querySelector<HTMLElement>('a, button, span');
        return {
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          headerPadTop: headerStyle ? parseFloat(headerStyle.paddingTop) : 0,
          headerChildTop: firstHeaderItem ? Math.round(firstHeaderItem.getBoundingClientRect().top) : 0,
          navPadBottom: navStyle ? parseFloat(navStyle.paddingBottom) : 0,
          navChildBottom: firstNavItem ? Math.round(firstNavItem.getBoundingClientRect().bottom) : 0,
          mainPadBottom: mainStyle ? parseFloat(mainStyle.paddingBottom) : 0,
          viewportHeight: window.innerHeight,
        };
      });

      expect(portraitMetrics.overflow, `${hash} portrait horizontal overflow`).toBe(false);
      expect(portraitMetrics.headerPadTop, `${hash} portrait header padding-top`).toBeGreaterThanOrEqual(48);
      expect(portraitMetrics.headerChildTop, `${hash} portrait header content clears 48px`).toBeGreaterThanOrEqual(48);
      expect(portraitMetrics.navPadBottom, `${hash} portrait bottom nav padding-bottom`).toBeGreaterThanOrEqual(34);
      expect(
        portraitMetrics.navChildBottom,
        `${hash} portrait bottom nav controls clear 34px bottom inset`,
      ).toBeLessThanOrEqual(portraitMetrics.viewportHeight - 34);
      expect(portraitMetrics.mainPadBottom, `${hash} portrait main bottom clearance`).toBeGreaterThanOrEqual(80);
    }

    // 2. Landscape 852x393 across #/ and #/track-extraction
    await page.setViewportSize({ width: 852, height: 393 });
    for (const hash of ['#/', '#/track-extraction']) {
      await gotoAppRoute(page, hash);
      await injectInsets();
      await page.waitForTimeout(80);

      const landscapeMetrics = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('nav[aria-label="Mobile"]');
        const navStyle = nav ? window.getComputedStyle(nav) : null;
        const main = document.querySelector<HTMLElement>('#main-content');
        const mainStyle = main ? window.getComputedStyle(main) : null;
        return {
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          navPadBottom: navStyle ? parseFloat(navStyle.paddingBottom) : 0,
          navPadLeft: navStyle ? parseFloat(navStyle.paddingLeft) : 0,
          mainPadBottom: mainStyle ? parseFloat(mainStyle.paddingBottom) : 0,
        };
      });

      expect(landscapeMetrics.overflow, `${hash} landscape horizontal overflow`).toBe(false);
      expect(landscapeMetrics.navPadBottom, `${hash} landscape nav bottom safe padding`).toBeGreaterThanOrEqual(34);
      expect(landscapeMetrics.navPadLeft, `${hash} landscape nav left safe padding`).toBeGreaterThanOrEqual(24);
      expect(landscapeMetrics.mainPadBottom, `${hash} landscape main bottom safe padding`).toBeGreaterThanOrEqual(34);
    }

    errors.assertClean();
  });

  test('AUD-012: QrPairScannerSheet handles mocked active camera and denied camera fallback + manual pair', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    const errors = attachErrorWatchers(page);

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Mobile',
        configurable: true,
      });

      // Mock MediaDevices returning live canvas stream on 1st call, PermissionDenied on 2nd call
      let callCount = 0;
      const win = window as unknown as { __qrMockCalls?: number };
      win.__qrMockCalls = 0;

      HTMLVideoElement.prototype.play = async function () {
        return undefined;
      };

      const mediaDevicesMock = {
        getUserMedia: async () => {
          callCount += 1;
          win.__qrMockCalls = callCount;
          if (callCount === 1) {
            const c = document.createElement('canvas');
            c.width = 16;
            c.height = 16;
            const ctx = c.getContext('2d');
            ctx?.fillRect(0, 0, 16, 16);
            return c.captureStream ? c.captureStream(1) : new MediaStream();
          }
          throw new DOMException('Permission denied', 'NotAllowedError');
        },
      };
      Object.defineProperty(navigator, 'mediaDevices', {
        value: mediaDevicesMock,
        configurable: true,
      });

      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;
      const origInvoke = internals.invoke;
      internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'pair_with_desktop') {
          await origInvoke(cmd, args);
          return {
            serverRunning: false,
            serverHost: null,
            serverPort: null,
            pairingPin: null,
            pairingUri: null,
            deviceName: 'Pixel 9',
            pairedClients: [],
            pairedHost: String(args?.hostPort ?? ''),
            pairedDeviceName: 'Studio Desktop',
            isPaired: true,
            lastSyncIso: null,
            syncedTracksApiUrl: 'http://127.0.0.1:49999/api',
            syncedSongCount: 0,
            autoSyncRecordings: true,
          };
        }
        return origInvoke(cmd, args);
      };
    });

    await gotoAppRoute(page, '#/settings');
    const scanBtn = page.getByRole('button', { name: /Scan QR code/i });
    await expect(scanBtn).toBeVisible();

    // 1. Active camera stream path
    await scanBtn.click();
    const scannerDialog = page.locator('dialog[open]').first();
    await expect(scannerDialog).toBeVisible();
    await expect(scannerDialog.getByLabel('QR scanner preview')).toBeVisible();
    await expect(scannerDialog.getByText(/Point the camera at the QR code/i)).toBeVisible();
    await scannerDialog.getByRole('button', { name: /^Cancel$/i }).click();
    await expect(scannerDialog).toBeHidden();

    // 2. Denied camera fallback path
    await scanBtn.click();
    await expect(scannerDialog).toBeVisible();
    await expect(scannerDialog.getByText(/Camera unavailable/i)).toBeVisible();
    await expect(scannerDialog.getByRole('button', { name: /Scan a photo/i })).toBeVisible();
    await scannerDialog.getByRole('button', { name: /^Cancel$/i }).click();

    // 3. Manual pairing entry succeeds cleanly
    await page.getByText(/Enter address manually/i).click();
    await page.getByLabel(/Computer address/i).fill('192.168.1.42:47832');
    await page.getByLabel(/6-digit PIN/i).fill('123456');
    await page.getByRole('button', { name: /Pair with computer/i }).click();

    await expect
      .poll(async () =>
        (await getTauriInvocations(page)).some(
          (c) =>
            c.cmd === 'pair_with_desktop' &&
            c.args?.hostPort === '192.168.1.42:47832' &&
            c.args?.pin === '123456',
        ),
      )
      .toBe(true);

    errors.assertClean();
  });

  test('AUD-014: Tab Builder Smart Transpose +1 in G major steps F#4 -> G4 monotonically without +12 jump', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    // Enter fret 2 on high e string (F#4, MIDI 66)
    const highECell = page.getByRole('button', { name: /^Bar 1, step 1, string e,/ });
    await highECell.click();
    await page.keyboard.press('2');
    await expect(highECell).toContainText('2');

    // Open Tools popover -> set Key to G major -> In Key (G) -> +1
    await page.getByRole('button', { name: /^Tools$/i }).click();
    const toolsDialog = page.getByRole('dialog').last();
    await expect(toolsDialog).toBeVisible();
    await toolsDialog.locator('label', { hasText: 'Key' }).locator('select').selectOption('G');
    await toolsDialog.getByRole('button', { name: /In Key \(G\)/i }).click();
    await toolsDialog.getByRole('button', { name: '+1', exact: true }).click();
    await page.keyboard.press('Escape');

    // Must land on fret 3 (G4, MIDI 67), NOT fret 15 (+13 semitone octave bug)
    await expect(highECell).toContainText('3');
    expect((await highECell.textContent())?.trim()).toBe('3');

    errors.assertClean();
  });

  test('AUD-013: Mobile Tauri Rig Builder Save As New, Save, Reload & Delete work without desktop preset IPC', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    const errors = attachErrorWatchers(page);

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
        configurable: true,
      });
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;
      const origInvoke = internals.invoke;
      internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd.startsWith('rig_') && cmd.endsWith('_user_preset') || cmd === 'rig_list_user_presets') {
          throw new Error(`Mobile Tauri must not invoke desktop preset command ${cmd}`);
        }
        return origInvoke(cmd, args);
      };
    });

    await gotoAppRoute(page, '#/rig-builder');
    await page.getByRole('button', { name: 'Preset actions' }).click();
    const sheet = page.locator('dialog[open]').last();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: /^Rename/i }).click();
    await expect(sheet).toBeHidden();

    const nameInput = page.getByRole('textbox', { name: 'Rig name' });
    await expect(nameInput).toBeVisible();
    await nameInput.fill('Mobile Audit Rig');
    await page.locator('main').getByRole('button', { name: 'Save As New', exact: true }).click();

    // Verify user preset is selected and can be overwritten via Save Rig
    const presetSelect = page.getByRole('combobox', { name: 'Saved Rig Presets' });
    await expect(presetSelect.locator('option:checked')).toContainText('Mobile Audit Rig');

    await page.getByRole('button', { name: 'Preset actions' }).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Save Rig', exact: true }).click();
    await expect(sheet).toBeHidden();

    // Reload and confirm mobile rig survived inside PracticeData
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#main-content').waitFor({ state: 'visible' });
    await expect(page.getByRole('combobox', { name: 'Saved Rig Presets' }).locator('option:checked')).toContainText(
      'Mobile Audit Rig',
    );

    // Delete cleanly
    await page.getByRole('button', { name: 'Preset actions' }).click();
    await sheet.getByRole('button', { name: 'Delete', exact: true }).click();
    const confirmDialog = page.locator('dialog[open]').last();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Delete Rig', exact: true }).click();
    await expect(confirmDialog).toBeHidden();

    const rigCalls = (await getTauriInvocations(page)).filter((c) => c.cmd.includes('user_preset'));
    expect(rigCalls).toEqual([]);

    errors.assertClean();
  });

  test('AUD-015: Mobile Recordings pauses preview on .miniWaveBtn, commits title on close, and exports/shares', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    const errors = attachErrorWatchers(page);

    await page.addInitScript(
      ({ sampleTake, apiUrl }) => {
        Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
        const audioState = { playCount: 0, pauseCount: 0 };
        (window as unknown as { __audioSpy: typeof audioState }).__audioSpy = audioState;

        HTMLMediaElement.prototype.play = async function () {
          audioState.playCount += 1;
          return undefined;
        };
        const origPause = HTMLMediaElement.prototype.pause;
        HTMLMediaElement.prototype.pause = function () {
          audioState.pauseCount += 1;
          return origPause.call(this);
        };

        let storedTake = { ...sampleTake };
        const internals = (
          window as unknown as {
            __TAURI_INTERNALS__: {
              invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
            };
          }
        ).__TAURI_INTERNALS__;
        const origInvoke = internals.invoke;
        internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === 'get_device_sync_status') {
            return {
              isPaired: true,
              pairedDeviceName: 'Studio MacBook Pro',
              autoSyncRecordings: true,
              syncedTracksApiUrl: apiUrl,
              syncedSongsCount: 1,
            };
          }
          if (cmd === 'mobile_rec_list') {
            return [storedTake];
          }
          if (cmd === 'mobile_rec_update') {
            await origInvoke(cmd, args);
            const patch = (args?.patch ?? {}) as { id?: string; title?: string; starred?: boolean };
            storedTake = {
              ...storedTake,
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
            };
            return storedTake;
          }
          return origInvoke(cmd, args);
        };
      },
      { sampleTake: SAMPLE_TAKE, apiUrl: MOCK_TRACKS_API_URL },
    );

    await gotoAppRoute(page, '#/track-extraction?view=recordings');

    // Start inline list preview playback first
    await page.getByRole('button', { name: 'Play Paranoid — Take 3' }).click();
    await expect
      .poll(async () => page.evaluate(() => (window as unknown as { __audioSpy: { playCount: number } }).__audioSpy.playCount))
      .toBe(1);

    // Clicking .miniWaveBtn pauses inline preview BEFORE opening MobileTakesSheet
    await page.getByRole('button', { name: 'Inspect Paranoid — Take 3' }).click();
    await expect
      .poll(async () => page.evaluate(() => (window as unknown as { __audioSpy: { pauseCount: number } }).__audioSpy.pauseCount))
      .toBeGreaterThanOrEqual(1);

    const sheet = page.locator('dialog[open]').first();
    await expect(sheet).toBeVisible();
    const titleInput = sheet.getByRole('textbox', { name: 'Take title' });
    await titleInput.fill('Paranoid — Tighter Bridge');

    // Close directly via Close button (without Enter) -> title edit must still commit and stay closed
    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(sheet).toBeHidden();

    await expect
      .poll(async () =>
        (await getTauriInvocations(page)).some(
          (c) =>
            c.cmd === 'mobile_rec_update' &&
            (c.args?.patch as { title?: string } | undefined)?.title === 'Paranoid — Tighter Bridge',
        ),
      )
      .toBe(true);
    await expect(page.getByText('Paranoid — Tighter Bridge').first()).toBeVisible();
    await expect(sheet).toBeHidden();

    // Re-open and trigger Export WAV & Share cleanly
    await page.getByRole('button', { name: 'Inspect Paranoid — Tighter Bridge' }).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: /Export WAV/i }).click();
    await sheet.getByRole('button', { name: /Share/i }).click();

    await expect
      .poll(async () => (await getTauriInvocations(page)).some((c) => c.cmd === 'mobile_rec_export'))
      .toBe(true);
    await expect
      .poll(async () => (await getTauriInvocations(page)).some((c) => c.cmd === 'mobile_rec_share'))
      .toBe(true);

    errors.assertClean();
  });

  test('AUD-015: Settings Backup Export JSON downloads valid backup via deferred blob helper cleanly', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/^guitarist-tools-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const stream = await download.createReadStream();
    expect(stream).not.toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      app?: string;
      schemaVersion?: number;
    };
    expect(payload.app).toBe('guitarist.tools');
    expect(payload.schemaVersion).toBeGreaterThanOrEqual(2);

    errors.assertClean();
  });
});
