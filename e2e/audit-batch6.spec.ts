import { expect, test, type Locator } from '@playwright/test';
import { de } from '../src/i18n/locales/de';
import { getTauriInvocations, installDesktopHarness, MOCK_TRACKS_API_URL } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

const SAMPLE_TAKE = {
  id: 'take-b6-e2e-1',
  title: 'Gallop Audit Take',
  source: 'song_take',
  captureMode: 'rig_mix',
  createdAtIso: '1765500000',
  durationSec: 42.0,
  sampleRate: 48_000,
  songId: 'job-e2e-neon-riff',
  songTitle: 'Neon Riff',
  songArtist: 'Audit Band',
  songStartSec: 0,
  playbackRate: 1,
  rigName: 'Twin Clean Full Rig',
  bpm: 120,
  starred: false,
  hasWet: true,
  hasDryDi: true,
  hasMix: true,
  wetPeaks: Array.from({ length: 48 }, (_, i) => Number((0.25 + 0.6 * Math.abs(Math.sin(i * 0.4))).toFixed(2))),
  mixPeaks: Array.from({ length: 48 }, (_, i) => Number((0.3 + 0.6 * Math.abs(Math.sin(i * 0.35))).toFixed(2))),
  markers: [],
  totalBytes: 8 * 1024 * 1024,
  droppedFrames: 0,
  clipped: false,
  syncedToDesktop: false,
  syncedAtIso: null,
  sourceDeviceName: 'iPhone 16 Pro',
};

async function expectTouchTargetSize(locator: Locator, label: string, minPx = 43.5): Promise<void> {
  await expect(locator, `${label} should be visible`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label} bounding box`).not.toBeNull();
  expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(minPx);
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(minPx);
}

test.describe('Batch 6 Regression Audit (AUD-025..AUD-026)', () => {
  test('AUD-025 (mobile 393x852 hasTouch): loading states, takes confirmDelete reset, count-in persistence, aria-pressed, and LiveRigPicker navigation guard', async ({
    browser,
  }) => {
    const mobileCtx = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15',
    });

    try {
      const page = await mobileCtx.newPage();
      await stubExternalNetwork(page);
      await installDesktopHarness(page);
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);

      await page.addInitScript(
        ({ sampleTake, apiUrl }) => {
          const internals = (
            window as unknown as {
              __TAURI_INTERNALS__: {
                invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
              };
            }
          ).__TAURI_INTERNALS__;
          const origInvoke = internals.invoke;
          let recActive = false;
          const b6Invoked: string[] = [];
          (window as unknown as { __B6_CMDS__: string[] }).__B6_CMDS__ = b6Invoked;

          internals.invoke = async (cmd: string, args?: Record<string, unknown>) => {
            b6Invoked.push(cmd);
            if (cmd === 'get_device_sync_status') {
              await new Promise((r) => setTimeout(r, 600));
              return {
                isPaired: true,
                pairedDeviceName: 'Studio MacBook Pro',
                autoSyncRecordings: true,
                syncedTracksApiUrl: apiUrl,
                syncedSongsCount: 1,
              };
            }
            if (cmd === 'mobile_rec_list') {
              await new Promise((r) => setTimeout(r, 600));
              return [sampleTake];
            }
            if (cmd === 'mobile_rec_start') {
              recActive = true;
              return 'rec-session-b6';
            }
            if (cmd === 'mobile_rec_status') {
              return {
                active: recActive,
                elapsedSec: 2.5,
                sampleRate: 48_000,
                framesCaptured: 120_000,
                droppedFrames: 0,
                wetPeak: 0.4,
                dryPeak: 0.3,
                clipped: false,
                recentPeaks: [0.3, 0.4],
              };
            }
            if (cmd === 'mobile_rec_discard' || cmd === 'mobile_rec_stop') {
              recActive = false;
              return sampleTake;
            }
            return origInvoke(cmd, args);
          };
        },
        { sampleTake: SAMPLE_TAKE, apiUrl: MOCK_TRACKS_API_URL },
      );

      // 1. MobileSongsStudio shows role="status" loading card while initial sync status/jobs load
      await page.goto('/app.html#/track-extraction', { waitUntil: 'domcontentloaded' });
      const songsLoading = page.getByRole('status').filter({ hasText: 'Loading song library…' });
      await expect(songsLoading).toBeVisible();
      await expect(page.getByText('Neon Riff').first()).toBeVisible();

      // 2. MobileRecordingsLibrary shows role="status" loading card while recordings load, and resets confirmDelete on close/reopen
      await page.goto('/app.html#/track-extraction?view=recordings', { waitUntil: 'domcontentloaded' });
      const recsLoading = page.getByRole('status').filter({ hasText: 'Loading recordings…' });
      await expect(recsLoading).toBeVisible();
      await expect(page.getByText('Gallop Audit Take').first()).toBeVisible();

      await page.getByText('Gallop Audit Take').first().click();
      const deleteBtn = page.getByRole('button', { name: 'Delete', exact: true });
      await expect(deleteBtn).toBeVisible();
      await deleteBtn.click();
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible();

      await page.getByRole('button', { name: /Close/i }).first().click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);

      await page.getByText('Gallop Audit Take').first().click();
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: /Close/i }).first().click();

      // 3. MobileStemMixer Count-In persistence + aria-pressed across reload
      await page.goto('/app.html#/track-extraction', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /Neon Riff/i }).first().click();
      await expect(page).toHaveURL(/#\/track-extraction\?song=/);

      const clickDockBtn = page.getByRole('button', { name: /Click|Metronome/i }).first();
      await expect(clickDockBtn).toBeVisible();
      await clickDockBtn.click();

      const countInGroup = page.getByRole('group', { name: 'Count-in' });
      await expect(countInGroup).toBeVisible();
      const offBtn = countInGroup.getByRole('button', { name: 'Off', exact: true });
      const oneBarBtn = countInGroup.getByRole('button', { name: '1 bar', exact: true });
      const twoBarBtn = countInGroup.getByRole('button', { name: '2 bars', exact: true });

      await expect(oneBarBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(offBtn).toHaveAttribute('aria-pressed', 'false');
      await expect(twoBarBtn).toHaveAttribute('aria-pressed', 'false');

      await offBtn.click();
      await expect(offBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(oneBarBtn).toHaveAttribute('aria-pressed', 'false');
      await page.getByRole('button', { name: /Close/i }).first().click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const raw = window.sessionStorage.getItem('__gt_e2e_tauri_docs_v1');
            if (!raw) return null;
            const parsed = JSON.parse(raw) as Record<string, Record<string, string>>;
            const practiceRaw = Object.values(parsed)[0]?.practice;
            if (!practiceRaw) return null;
            const practice = JSON.parse(practiceRaw) as {
              trackStudio?: { countInEnabled?: boolean };
            };
            return practice.trackStudio?.countInEnabled ?? null;
          }),
        )
        .toBe(false);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /Click|Metronome/i }).first().click();
      const countInGroupReloaded = page.getByRole('group', { name: 'Count-in' });
      await expect(countInGroupReloaded.getByRole('button', { name: 'Off', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await countInGroupReloaded.getByRole('button', { name: '1 bar', exact: true }).click();
      await page.getByRole('button', { name: /Close/i }).first().click();

      // 4. LiveRigPicker routes "Create or Edit Rigs" through guardAction when recording is active
      await page.getByRole('button', { name: 'Record take' }).click();
      await page
        .getByRole('radiogroup', { name: /Count-in bars/i })
        .getByRole('radio', { name: 'Off', exact: true })
        .click();
      await page.getByRole('button', { name: /Start Recording/i }).click();
      await expect(page.getByRole('button', { name: 'Discard' })).toBeVisible();

      await page.getByRole('button', { name: /Play-through rig:|^Rig:/i }).first().click();
      const editRigsBtn = page.getByRole('button', { name: /Create or Edit Rigs/i });
      await expect(editRigsBtn).toBeVisible();
      await editRigsBtn.click();

      const guardDialog = page.getByRole('dialog').filter({ hasText: /Recording in progress/i });
      await expect(guardDialog).toBeVisible();
      expect(page.url()).toContain('track-extraction?song=');
      await guardDialog.getByRole('button', { name: /Keep Recording/i }).click();
      await page.getByRole('button', { name: 'Discard' }).click();
      await expect(page.getByRole('button', { name: 'Discard' })).toBeHidden();

      // Confirm IPC commands did not throw and runtime errors are clean
      const cmds = await page.evaluate(
        () => (window as unknown as { __B6_CMDS__: string[] }).__B6_CMDS__,
      );
      expect(cmds).toContain('mobile_rec_start');
      expect((await getTauriInvocations(page)).length).toBeGreaterThan(0);
      errors.assertClean();
    } finally {
      await mobileCtx.close();
    }
  });

  test('AUD-025 (coarse touch targets >= 44px): .metaInput, .jobDeleteBtn, .handle, and .markerPin meet 44px', async ({
    browser,
  }) => {
    const coarseDesktopCtx = await browser.newContext({
      viewport: { width: 1024, height: 768 },
      hasTouch: true,
      isMobile: true,
    });

    try {
      const page = await coarseDesktopCtx.newPage();
      await stubExternalNetwork(page);
      await installDesktopHarness(page);
      await initTheme(page, 'dark');
      const errors = attachErrorWatchers(page);

      const coarseActive = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
      expect(coarseActive).toBe(true);

      await gotoAppRoute(page, '#/track-extraction');

      // 1. TrackLibraryView .deleteBtn >= 44x44 on coarse pointers
      const libraryDeleteBtn = page.locator('[class*="deleteBtn"]').first();
      await expectTouchTargetSize(libraryDeleteBtn, 'TrackLibraryView .deleteBtn');

      // 2. Open EditTrackMetadataModal and verify TrackJobContextMenu .metaInput height >= 44px
      const editMetaBtn = page.getByRole('button', { name: /Edit metadata for Neon Riff/i }).first();
      await expect(editMetaBtn).toBeVisible();
      await editMetaBtn.click();

      const metaInput = page.locator('[class*="metaInput"]').first();
      await expect(metaInput).toBeVisible();
      const metaBox = await metaInput.boundingBox();
      expect(metaBox).not.toBeNull();
      expect(metaBox!.height, 'TrackJobContextMenu .metaInput height').toBeGreaterThanOrEqual(43.5);
      await page.getByRole('button', { name: 'Cancel' }).click();

      // 3. Open stem mixer, enable loop + add a marker, and verify .handle & .markerPin >= 44px
      await page.getByRole('button', { name: 'Open', exact: true }).first().click();
      await expect(page).toHaveURL(/#\/track-extraction\?song=/);

      const loopBtn = page.getByRole('button', { name: 'Loop', exact: true }).first();
      await expect(loopBtn).toBeVisible();
      if ((await loopBtn.getAttribute('aria-pressed')) !== 'true') {
        await loopBtn.click();
      }
      const setABtn = page.getByRole('button', { name: 'Set A', exact: true }).first();
      await expect(setABtn).toBeVisible();
      await setABtn.click();

      const addMarkerBtn = page.getByRole('button', { name: 'Marker', exact: true }).first();
      await addMarkerBtn.click();

      const handleStart = page.getByRole('button', { name: /^Adjust song loop start /i }).first();
      await expect(handleStart).toHaveAttribute('class', /handle/);
      await expectTouchTargetSize(handleStart, 'TrackLoopTimeline .handle');

      const markerPin = page.locator('button[class*="markerPin"]').first();
      await expectTouchTargetSize(markerPin, 'TrackLoopTimeline .markerPin');

      errors.assertClean();
    } finally {
      await coarseDesktopCtx.close();
    }
  });

  test('AUD-026: German (de) localization on /tabs?tab=starter-tab-gallop, Score Check, Rig Builder, and Gallop Sync without English leaks', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await page.setViewportSize({ width: 1280, height: 820 });
    await page.addInitScript(() => {
      window.localStorage.setItem('gt_language', 'de');
    });

    // 1. Starter tab Gallop in German: TabBuilderCanvas, live status, SpeedRampControl, and TabValidation
    await gotoAppRoute(page, '#/tabs?tab=starter-tab-gallop');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');

    const canvas = page.getByRole('application');
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute('aria-label', de['tabs.canvasAria'].replace('{strings}', '6'));

    const rampBtn = page.getByRole('button', { name: new RegExp(de['ramp.label']) }).first();
    await expect(rampBtn).toHaveAttribute('title', de['ramp.configureTitle']);
    await rampBtn.click();
    await expect(page.getByRole('dialog', { name: de['ramp.settingsAria'] })).toBeVisible();
    await page.keyboard.press('Escape');

    // Keyboard navigation & status announcement in German
    const firstCell = page.getByRole('button', { name: /^Takt 1, Schritt 1, Saite / }).first();
    await firstCell.click();
    await canvas.press('ArrowRight');
    const statusText = await page.locator('p[role="status"].sr-only').first().textContent();
    expect(statusText).toMatch(/^Takt \d+, Schritt \d+, Saite /);
    expect(statusText).not.toContain('Bar ');

    // Open a new blank tab with incomplete bar to verify localized validation messages + Fix action
    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: new RegExp(de['tabs.newTab'], 'i') }).first().click();
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /^Takt 1, Schritt 1, Saite / }).first().click();
    await page.keyboard.press('5');

    await page.getByTitle(new RegExp(`^${de['ui.scoreCheck']} \\(F4\\)`)).click();
    const fixRestBtn = page.getByRole('button', { name: de['tabVal.fixFillRests'] });
    await expect(fixRestBtn).toBeVisible();
    const checkDialogText = await page.getByRole('dialog', { name: de['ui.scoreCheck'] }).textContent();
    expect(checkDialogText).toContain('Takt 1');
    expect(checkDialogText).not.toContain('Bar 1 is incomplete');

    await fixRestBtn.click();
    await expect(page.locator('p[role="status"].sr-only').first()).toContainText(
      de['tabVal.fixedAnnouncement'].replace('{label}', de['tabVal.fixFillRests']),
    );
    await page.keyboard.press('Escape');

    // Save/reset dirty state so navigation stays clean
    await page.keyboard.press('ControlOrMeta+s');

    // 2. Rig Builder StompboxPedal aria-labels in German
    await gotoAppRoute(page, '#/rig-builder');
    const firstStomp = page.getByRole('button', { name: /zum Konfigurieren klicken/i }).first();
    await expect(firstStomp).toBeVisible();
    await expect(page.getByRole('button', { name: /click to configure/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /— Bypass |— Engage /i })).toHaveCount(0);

    // 3. Gallop Sync RhythmSyncCanvas aria-label in German
    await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
    const expectedCanvasAria = de['rhythm.canvasAria'].replace(
      '{title}',
      de['builder.rhythm.gallop'],
    );
    await expect(page.getByRole('img', { name: expectedCanvasAria })).toBeVisible();

    errors.assertClean();
  });
});
