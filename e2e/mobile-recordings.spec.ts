import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { getTauriInvocations, installDesktopHarness, MOCK_TRACKS_API_URL } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

const SAMPLE_TAKE = {
  id: 'take-e2e-1',
  title: 'Paranoid — Take 3',
  source: 'song_take',
  captureMode: 'rig_mix',
  createdAtIso: '1765500000',
  durationSec: 78.0,
  sampleRate: 48_000,
  songId: 'job-e2e-neon-riff',
  songTitle: 'Paranoid',
  songArtist: 'Black Sabbath',
  songStartSec: 0,
  playbackRate: 1,
  rigName: 'JCM800 Crunch',
  bpm: 164,
  starred: true,
  hasWet: true,
  hasDryDi: true,
  hasMix: true,
  wetPeaks: Array.from({ length: 64 }, (_, i) => Number((0.25 + 0.65 * Math.abs(Math.sin(i * 0.37))).toFixed(2))),
  mixPeaks: Array.from({ length: 64 }, (_, i) => Number((0.3 + 0.65 * Math.abs(Math.sin(i * 0.33 + 0.5))).toFixed(2))),
  markers: [{ id: 'm1', label: 'Solo', timeSec: 36.2 }],
  totalBytes: 22 * 1024 * 1024,
  droppedFrames: 0,
  clipped: false,
  syncedToDesktop: false,
  syncedAtIso: null,
  sourceDeviceName: 'iPhone 16 Pro',
};

test.describe('Mobile Recording Studio UX & Controls', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, colorScheme: 'dark' });

  test('Rig Builder places Record button next to Audition buttons and hides bottom dock when idle', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
    });

    await gotoAppRoute(page, '#/rig-builder');
    const chordBtn = page.getByRole('button', { name: /Audition Chord/i });
    const riffBtn = page.getByRole('button', { name: /Audition Riff/i });
    const recBtn = page.getByRole('button', { name: /^Record$/i });

    await expect(chordBtn).toBeVisible();
    await expect(riffBtn).toBeVisible();
    await expect(recBtn).toBeVisible();

    const chordBox = await chordBtn.boundingBox();
    const riffBox = await riffBtn.boundingBox();
    const recBox = await recBtn.boundingBox();
    expect(chordBox).not.toBeNull();
    expect(riffBox).not.toBeNull();
    expect(recBox).not.toBeNull();
    expect(Math.abs((recBox?.height ?? 0) - (riffBox?.height ?? 0))).toBeLessThanOrEqual(4);

    // Idle bottom recording dock must NOT appear in Rig Builder.
    await expect(page.locator('[aria-label="Live Rig Jam Recording"]')).toHaveCount(0);
    await expect(page.locator('[aria-label="Mobile Rig Jam Recorder"]')).toHaveCount(0);
  });

  test('Recordings library renders crisp pill auto-sync switch and interactive crop/scrub/share/export', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);

    await page.addInitScript(
      ({ sampleTake, apiUrl }) => {
        Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
        const internals = (
          window as unknown as {
            __TAURI_INTERNALS__: {
              invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
            };
          }
        ).__TAURI_INTERNALS__;
        const origInvoke = internals.invoke;
        let autoSync = true;
        internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === 'get_device_sync_status') {
            return {
              isPaired: true,
              pairedDeviceName: 'Studio MacBook Pro',
              autoSyncRecordings: autoSync,
              syncedTracksApiUrl: apiUrl,
              syncedSongsCount: 1,
            };
          }
          if (cmd === 'set_auto_sync_recordings') {
            autoSync = Boolean(args?.enabled);
            return {
              isPaired: true,
              pairedDeviceName: 'Studio MacBook Pro',
              autoSyncRecordings: autoSync,
              syncedTracksApiUrl: apiUrl,
              syncedSongsCount: 1,
            };
          }
          if (cmd === 'mobile_rec_list') {
            return [sampleTake];
          }
          return origInvoke(cmd, args);
        };
      },
      { sampleTake: SAMPLE_TAKE, apiUrl: MOCK_TRACKS_API_URL },
    );

    await gotoAppRoute(page, '#/track-extraction?view=recordings');

    // 1. Auto-sync switch track must be a crisp pill (wider than tall, ~46x26), never a stretched 44x44 square.
    const switchRow = page.getByRole('switch', { name: /Auto-sync new takes on Wi-Fi/i });
    await expect(switchRow).toBeVisible();
    const trackBox = await switchRow.locator('span[aria-hidden="true"]').first().boundingBox();
    expect(trackBox).not.toBeNull();
    expect(trackBox!.width).toBeGreaterThanOrEqual(42);
    expect(trackBox!.width).toBeLessThanOrEqual(52);
    expect(trackBox!.height).toBeGreaterThanOrEqual(22);
    expect(trackBox!.height).toBeLessThanOrEqual(30);

    // 2. Open Take Review sheet and verify interactive waveform scrubbing + draggable crop handles.
    await page.getByText('Paranoid — Take 3').first().click();
    const timeline = page.getByRole('slider', { name: 'Recording timeline' });
    await expect(timeline).toBeVisible();

    const timelineBox = await timeline.boundingBox();
    expect(timelineBox).not.toBeNull();

    // Tap waveform at 25% (clear of the Solo marker at 46%) to seek timeline.
    await page.mouse.click(
      timelineBox!.x + timelineBox!.width * 0.25,
      timelineBox!.y + timelineBox!.height * 0.5,
    );
    const seekedVal = Number(await timeline.getAttribute('aria-valuenow'));
    expect(seekedVal).toBeGreaterThan(14);
    expect(seekedVal).toBeLessThan(26);

    // Drag start and end crop handles directly on the waveform.
    const startHandle = page.locator('[data-crop-handle="start"]');
    const endHandle = page.locator('[data-crop-handle="end"]');
    const startBox = await startHandle.boundingBox();
    const endBox = await endHandle.boundingBox();
    expect(startBox).not.toBeNull();
    expect(endBox).not.toBeNull();

    await page.mouse.move(startBox!.x + startBox!.width / 2, startBox!.y + startBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(timelineBox!.x + timelineBox!.width * 0.2, startBox!.y + startBox!.height / 2, {
      steps: 6,
    });
    await page.mouse.up();

    await page.mouse.move(endBox!.x + endBox!.width / 2, endBox!.y + endBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(timelineBox!.x + timelineBox!.width * 0.82, endBox!.y + endBox!.height / 2, {
      steps: 6,
    });
    await page.mouse.up();

    const trimStartVal = Number(await startHandle.getAttribute('aria-valuenow'));
    const trimEndVal = Number(await endHandle.getAttribute('aria-valuenow'));
    expect(trimStartVal).toBeGreaterThan(10);
    expect(trimEndVal).toBeLessThan(70);
    await expect(page.getByRole('button', { name: /Apply Trim/i })).toBeVisible();

    // Ensure Trim start clamps at trimEnd - 0.5 rather than pushing trimEnd forward.
    await startHandle.focus();
    await page.keyboard.press('End');
    expect(Number(await endHandle.getAttribute('aria-valuenow'))).toBeCloseTo(trimEndVal, 1);

    // Verify WCAG 2.1 AA / zero nested-interactive violations on the opened Take Review dialog.
    const axeResults = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(axeResults.violations).toEqual([]);

    // 3. Share and Export WAV both invoke their dedicated native Tauri IPC commands.
    await page.getByRole('button', { name: /Share/i }).click();
    await expect
      .poll(async () => (await getTauriInvocations(page)).some((c) => c.cmd === 'mobile_rec_share'))
      .toBe(true);

    await page.getByRole('button', { name: /Export WAV/i }).click();
    await expect
      .poll(async () => (await getTauriInvocations(page)).some((c) => c.cmd === 'mobile_rec_export'))
      .toBe(true);
  });

  test('Mobile Songs Studio pushes ?song= history on open so Back returns to Songs list', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await page.addInitScript(
      ({ apiUrl }) => {
        Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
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
          return origInvoke(cmd, args);
        };
      },
      { apiUrl: MOCK_TRACKS_API_URL },
    );

    await gotoAppRoute(page, '#/track-extraction');
    const songRow = page.getByRole('button', { name: /Neon Riff/i }).first();
    await expect(songRow).toBeVisible();
    await songRow.click();

    await expect(page).toHaveURL(/#\/track-extraction\?song=job-e2e-neon-riff$/);
    await expect(page.getByRole('button', { name: 'Back to Songs', exact: true })).toBeVisible();

    const metronome = page.getByRole('button', { name: 'Metronome Off', exact: true });
    await metronome.click();
    const panel = page.getByRole('dialog', { name: /Metronome/ });
    const normal = panel.getByRole('combobox', { name: 'Normal', exact: true });
    const accent = panel.getByRole('combobox', { name: 'Accent', exact: true });
    await normal.selectOption('cowbell');
    await accent.selectOption('clave-low');
    await expect(normal).toHaveValue('cowbell');
    await expect(accent).toHaveValue('clave-low');
    await page.keyboard.press('Escape');
    await metronome.click();
    await expect(normal).toHaveValue('cowbell');
    await expect(accent).toHaveValue('clave-low');
    await page.keyboard.press('Escape');

    await page.goBack();
    await expect(page).toHaveURL(/#\/track-extraction$/);
    await expect(songRow).toBeVisible();
  });
});
