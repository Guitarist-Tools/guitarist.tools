import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness, type DesktopAudioDevicesMockConfig } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

const SHOTS_DIR = process.env.CAPTURE_POLISH_SHOTS_DIR?.trim() || '';

async function maybeSaveShot(page: Page, filename: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(SHOTS_DIR, filename) });
}

test.describe('Mobile UI Polish regressions (393x852, hasTouch)', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
    isMobile: true,
  });

  test('1. Rig Builder LiveInputPanel mobile audio drawer uses an aligned 2-column form grid', async ({
    page,
  }) => {
    const iphoneAudio: DesktopAudioDevicesMockConfig = {
      inputs: [
        {
          name: 'iPhone Microphone (In)',
          channels: 1,
          defaultSampleRate: 48000,
          isDefault: true,
          isAudioInterface: false,
          isFractal: false,
        },
      ],
      outputs: [
        {
          name: 'Speaker (Out)',
          channels: 2,
          defaultSampleRate: 48000,
          isDefault: true,
          isAudioInterface: false,
          isFractal: false,
        },
      ],
      recommendedInput: 'iPhone Microphone (In)',
      recommendedOutput: 'Speaker (Out)',
    };

    await stubExternalNetwork(page);
    await installDesktopHarness(page, { audioDevices: iphoneAudio });
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    const audioBtn = page.getByRole('button', { name: /^Audio$/i }).first();
    await expect(audioBtn).toBeVisible();
    await audioBtn.click();

    const inDev = page.getByRole('combobox', { name: 'In Device', exact: true });
    const outDev = page.getByRole('combobox', { name: 'Out Device', exact: true });
    const inputCh = page.getByRole('combobox', { name: 'Input', exact: true });
    const outputCh = page.getByRole('combobox', { name: 'Output', exact: true });
    const bufferSel = page.getByRole('combobox', { name: 'Buffer', exact: true });

    await expect(inDev).toBeVisible();
    await expect(outDev).toBeVisible();
    await expect(inputCh).toBeVisible();
    await expect(outputCh).toBeVisible();
    await expect(bufferSel).toBeVisible();

    const boxes = {
      audioBtn: (await audioBtn.boundingBox())!,
      inDev: (await inDev.boundingBox())!,
      outDev: (await outDev.boundingBox())!,
      inputCh: (await inputCh.boundingBox())!,
      outputCh: (await outputCh.boundingBox())!,
      bufferSel: (await bufferSel.boundingBox())!,
      trimSlider: (await page.getByRole('slider', { name: /^Trim$/i }).boundingBox())!,
    };

    // Audio settings drawer opens immediately beneath the Audio button and above the signal-flow sliders
    expect(boxes.inDev.y).toBeGreaterThan(boxes.audioBtn.y + boxes.audioBtn.height);
    expect(boxes.bufferSel.y + boxes.bufferSel.height).toBeLessThan(boxes.trimSlider.y);

    // Full-width selects (In Device, Out Device, Buffer) align flush left & right
    expect(Math.abs(boxes.inDev.x - boxes.outDev.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(boxes.inDev.width - boxes.outDev.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(boxes.inDev.x - boxes.bufferSel.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(boxes.inDev.width - boxes.bufferSel.width)).toBeLessThanOrEqual(2);

    // Input & Output sit side-by-side at equal width, flush with full-width fields above & below
    expect(Math.abs(boxes.inputCh.y - boxes.outputCh.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(boxes.inputCh.width - boxes.outputCh.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(boxes.inputCh.x - boxes.inDev.x)).toBeLessThanOrEqual(2);
    expect(
      Math.abs(boxes.outputCh.x + boxes.outputCh.width - (boxes.inDev.x + boxes.inDev.width)),
    ).toBeLessThanOrEqual(2);

    await maybeSaveShot(page, 'fix1-rig-live-audio.png');
    errors.assertClean();
  });

  test('2. MobileActionSheet responds to upward/downward drag gestures and prevents background page scroll', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    await page.getByRole('button', { name: /^Audio$/i }).first().waitFor({ state: 'visible' });

    // Scroll page down slightly so we can verify background scrollY stays locked during sheet gestures
    await page.evaluate(() => window.scrollTo({ top: 120, behavior: 'instant' }));
    const initialScrollY = await page.evaluate(() => window.scrollY);

    // Open the Rig preset actions MobileActionSheet
    const moreBtn = page.getByRole('button', { name: /Preset actions/i }).first();
    await expect(moreBtn).toBeVisible();
    await moreBtn.click();

    const sheet = page.locator('dialog[open]');
    await expect(sheet).toBeVisible();
    const handle = sheet.locator('[data-sheet-handle="true"]');
    await expect(handle).toBeVisible();

    await maybeSaveShot(page, 'fix2-mobile-action-sheet.png');

    // 1. Verify touch drag upward responds with negative translateY AND calls preventDefault() so page stays locked
    const handleBox = (await handle.boundingBox())!;
    const cx = handleBox.x + handleBox.width / 2;
    const cy = handleBox.y + handleBox.height / 2;

    const touchUpResult = await handle.evaluate(
      (el, { x, y }) => {
        const makeTouch = (clientX: number, clientY: number) =>
          new Touch({ identifier: 1, target: el, clientX, clientY, pageX: clientX, pageY: clientY });
        el.dispatchEvent(
          new TouchEvent('touchstart', {
            bubbles: true,
            cancelable: true,
            touches: [makeTouch(x, y)],
            targetTouches: [makeTouch(x, y)],
            changedTouches: [makeTouch(x, y)],
          }),
        );
        const moveEv = new TouchEvent('touchmove', {
          bubbles: true,
          cancelable: true,
          touches: [makeTouch(x, y - 200)],
          targetTouches: [makeTouch(x, y - 200)],
          changedTouches: [makeTouch(x, y - 200)],
        });
        el.dispatchEvent(moveEv);
        const dialog = el.closest('dialog');
        const panel = dialog?.firstElementChild as HTMLElement | null;
        const pill = el.firstElementChild as HTMLElement | null;
        const translateY = panel ? new DOMMatrixReadOnly(getComputedStyle(panel).transform).m42 : 0;
        const dialogRect = dialog?.getBoundingClientRect();
        const panelRect = panel?.getBoundingClientRect();
        const pillRect = pill?.getBoundingClientRect();
        el.dispatchEvent(
          new TouchEvent('touchend', {
            bubbles: true,
            cancelable: true,
            touches: [],
            targetTouches: [],
            changedTouches: [makeTouch(x, y - 200)],
          }),
        );
        return {
          prevented: moveEv.defaultPrevented,
          translateY,
          dialogTop: dialogRect?.top ?? 0,
          dialogBottom: dialogRect?.bottom ?? 0,
          panelTop: panelRect?.top ?? 0,
          panelBottom: panelRect?.bottom ?? 0,
          pillTop: pillRect?.top ?? 0,
        };
      },
      { x: cx, y: cy },
    );

    expect(touchUpResult.prevented).toBe(true);
    expect(touchUpResult.translateY).toBeLessThan(-18);
    expect(touchUpResult.translateY).toBeGreaterThanOrEqual(-24);
    expect(touchUpResult.panelTop).toBeGreaterThanOrEqual(touchUpResult.dialogTop);
    expect(touchUpResult.pillTop).toBeGreaterThanOrEqual(touchUpResult.dialogTop);
    expect(touchUpResult.panelBottom).toBeGreaterThanOrEqual(touchUpResult.dialogBottom);
    await expect(sheet).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(initialScrollY);

    // 2. Touch drag downward past dismiss threshold closes the sheet cleanly without scrolling the page behind
    const touchDownPrevented = await handle.evaluate(
      (el, { x, y }) => {
        const makeTouch = (clientX: number, clientY: number) =>
          new Touch({ identifier: 2, target: el, clientX, clientY, pageX: clientX, pageY: clientY });
        el.dispatchEvent(
          new TouchEvent('touchstart', {
            bubbles: true,
            cancelable: true,
            touches: [makeTouch(x, y)],
            targetTouches: [makeTouch(x, y)],
            changedTouches: [makeTouch(x, y)],
          }),
        );
        const moveEv = new TouchEvent('touchmove', {
          bubbles: true,
          cancelable: true,
          touches: [makeTouch(x, y + 160)],
          targetTouches: [makeTouch(x, y + 160)],
          changedTouches: [makeTouch(x, y + 160)],
        });
        el.dispatchEvent(moveEv);
        el.dispatchEvent(
          new TouchEvent('touchend', {
            bubbles: true,
            cancelable: true,
            touches: [],
            targetTouches: [],
            changedTouches: [makeTouch(x, y + 160)],
          }),
        );
        return moveEv.defaultPrevented;
      },
      { x: cx, y: cy },
    );

    expect(touchDownPrevented).toBe(true);
    await expect(sheet).toBeHidden();
    expect(await page.evaluate(() => window.scrollY)).toBe(initialScrollY);

    // 3. Re-open and verify pointer (mouse) downward drag on handle also dismisses cleanly
    await moreBtn.click();
    await expect(sheet).toBeVisible();
    const reopenedHandleBox = (await handle.boundingBox())!;
    const rcx = reopenedHandleBox.x + reopenedHandleBox.width / 2;
    const rcy = reopenedHandleBox.y + reopenedHandleBox.height / 2;
    await page.mouse.move(rcx, rcy);
    await page.mouse.down();
    await page.mouse.move(rcx, rcy + 160, { steps: 10 });
    await page.mouse.up();

    await expect(sheet).toBeHidden();
    expect(await page.evaluate(() => window.scrollY)).toBe(initialScrollY);

    errors.assertClean();
  });

  test('3. Songs Studio Loop, Speed Ramp & Markers aligns Count-In/Ramp and Markers buttons evenly', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await installDesktopHarness(page);
    await page.addInitScript(() => {
      const now = new Date().toISOString();
      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({ version: 2, trackStudio: { syncedTabsOpen: false } }),
      );
      window.localStorage.setItem(
        'guitarist_tools_tab_library_fallback_v1',
        JSON.stringify({
          version: 1,
          folders: [],
          tabs: [
            {
              id: 'tab-neon-riff',
              title: 'Neon Riff (Studio Session)',
              artist: 'Guitarist Tools',
              folderId: null,
              bpm: 120,
              tuning: { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] },
              bars: [0, 1, 2, 3].map((i) => ({
                index: i,
                barNumber: i + 1,
                stepsPerBar: 8,
                beats: 4,
                beatType: 4,
                section: i === 0 ? 'Intro' : i === 2 ? 'Chorus' : undefined,
                columns: [
                  {
                    id: `c-${i}-0`,
                    barIndex: i,
                    stepInBar: 0,
                    notes: [{ stringIndex: 5, fret: 0, midiNote: 40, durationSteps: 4 }],
                  },
                ],
              })),
              createdAt: now,
              updatedAt: now,
            },
          ],
        }),
      );
      window.localStorage.setItem(
        'guitarist_tools_song_tabs_v1',
        JSON.stringify({
          'job-mock-studio-01': { tabId: 'tab-neon-riff', offsetSec: 0 },
        }),
      );
    });
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/track-extraction');
    const songRow = page.getByText('Neon Riff (Studio Session)').first();
    await expect(songRow).toBeVisible();
    await songRow.click();

    const disclosureSummary = page.locator('summary', { hasText: /Loop, Speed Ramp & Markers/i });
    await expect(disclosureSummary).toBeVisible();
    await disclosureSummary.scrollIntoViewIfNeeded();
    await disclosureSummary.click();
    // Wait for the 240ms ::details-content open animation to settle completely
    await page.waitForTimeout(350);

    const countInBtn = page.getByRole('button', { name: /Count-In (On|Off)/i });
    const rampBtn = page.getByRole('button', { name: /Ramp|Speed Ramp/i }).first();
    const addMarkerBtn = page.getByRole('button', { name: /^Marker$/i });
    const useTabSectionsBtn = page.getByRole('button', { name: /Use tab sections/i });

    await expect(countInBtn).toBeVisible();
    await expect(rampBtn).toBeVisible();
    await expect(addMarkerBtn).toBeVisible();

    const countInBox = (await countInBtn.boundingBox())!;
    const rampBox = (await rampBtn.boundingBox())!;
    const addMarkerBox = (await addMarkerBtn.boundingBox())!;

    // Count-In and Ramp sit side-by-side at equal width and height
    expect(Math.abs(countInBox.y - rampBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(countInBox.width - rampBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(countInBox.height - rampBox.height)).toBeLessThanOrEqual(2);

    await expect(useTabSectionsBtn).toBeVisible();
    const importBox = (await useTabSectionsBtn.boundingBox())!;
    // On narrow mobile, Use tab sections (dialog trigger) spans full width cleanly below Marker
    expect(importBox.y).toBeGreaterThanOrEqual(addMarkerBox.y + addMarkerBox.height - 1);
    expect(Math.abs(importBox.x - addMarkerBox.x)).toBeLessThanOrEqual(2);
    expect(importBox.width).toBeGreaterThanOrEqual(addMarkerBox.width);
    expect(Math.abs(addMarkerBox.height - importBox.height)).toBeLessThanOrEqual(2);

    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await page.waitForTimeout(100);
    await maybeSaveShot(page, 'fix3-songs-loop-markers.png');
    errors.assertClean();
  });

  test('4. Unsaved sequence 3-button confirmation dialog aligns Save & Leave above equal Keep/Discard buttons', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/chords');
    await page.getByLabel('Open sequence').selectOption('minor-ii-v');
    await page.locator('summary', { hasText: /Sequence/i }).first().click();
    await page.getByRole('textbox', { name: 'Sequence' }).fill('Modified progression');

    // Attempt to leave via mobile bottom navigation bar to trigger the Unsaved sequence modal
    await page.locator('nav[data-mobile-nav="true"]').getByRole('link', { name: 'Today' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const saveBtn = dialog.getByRole('button', { name: 'Save & Leave' });
    const keepBtn = dialog.getByRole('button', { name: 'Keep Editing' });
    const discardBtn = dialog.getByRole('button', { name: 'Discard Changes' });

    await expect(saveBtn).toBeVisible();
    await expect(keepBtn).toBeVisible();
    await expect(discardBtn).toBeVisible();

    const saveBox = (await saveBtn.boundingBox())!;
    const keepBox = (await keepBtn.boundingBox())!;
    const discardBox = (await discardBtn.boundingBox())!;

    // Save & Leave sits cleanly on top spanning full footer width
    expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(keepBox.y);
    // Keep Editing and Discard Changes sit side-by-side at equal width, flush with Save & Leave
    expect(Math.abs(keepBox.y - discardBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(keepBox.width - discardBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(keepBox.x - saveBox.x)).toBeLessThanOrEqual(2);
    expect(
      Math.abs(discardBox.x + discardBox.width - (saveBox.x + saveBox.width)),
    ).toBeLessThanOrEqual(2);

    await maybeSaveShot(page, 'fix4-unsaved-sequence-dialog.png');

    await keepBtn.click();
    await expect(dialog).toBeHidden();
    errors.assertClean();
  });

  test('5. Studio MobileActionSheet stays unclipped at max upward drag in portrait and landscape', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/today');

    const assertStudioSheetUpwardDrag = async (shotName?: string) => {
      const studioBtn = page.locator('nav[data-mobile-nav="true"]').getByRole('button', { name: 'Studio' });
      await expect(studioBtn).toBeVisible();
      await studioBtn.click();

      const sheet = page.locator('dialog[open]');
      await expect(sheet).toBeVisible();
      const handle = sheet.locator('[data-sheet-handle="true"]');
      await expect(handle).toBeVisible();

      const handleBox = (await handle.boundingBox())!;
      const cx = handleBox.x + handleBox.width / 2;
      const cy = handleBox.y + handleBox.height / 2;

      // Hold sheet at maximum upward elastic pull (-22px) and verify top corners & handle pill are unclipped
      const draggedMetrics = await handle.evaluate(
        (el, { x, y }) => {
          const makeTouch = (clientX: number, clientY: number) =>
            new Touch({ identifier: 7, target: el, clientX, clientY, pageX: clientX, pageY: clientY });
          el.dispatchEvent(
            new TouchEvent('touchstart', {
              bubbles: true,
              cancelable: true,
              touches: [makeTouch(x, y)],
              targetTouches: [makeTouch(x, y)],
              changedTouches: [makeTouch(x, y)],
            }),
          );
          el.dispatchEvent(
            new TouchEvent('touchmove', {
              bubbles: true,
              cancelable: true,
              touches: [makeTouch(x, y - 240)],
              targetTouches: [makeTouch(x, y - 240)],
              changedTouches: [makeTouch(x, y - 240)],
            }),
          );
          const dialog = el.closest('dialog')!;
          const panel = dialog.firstElementChild as HTMLElement;
          const pill = el.firstElementChild as HTMLElement;
          const dialogRect = dialog.getBoundingClientRect();
          const panelRect = panel.getBoundingClientRect();
          const handleRect = el.getBoundingClientRect();
          const pillRect = pill.getBoundingClientRect();
          const translateY = new DOMMatrixReadOnly(getComputedStyle(panel).transform).m42;
          return {
            translateY,
            dialogTop: dialogRect.top,
            dialogBottom: dialogRect.bottom,
            panelTop: panelRect.top,
            panelBottom: panelRect.bottom,
            handleTop: handleRect.top,
            pillTop: pillRect.top,
          };
        },
        { x: cx, y: cy },
      );

      if (shotName) {
        await maybeSaveShot(page, shotName);
      }

      // Release touch after measuring / capturing screenshot
      await handle.evaluate(
        (el, { x, y }) => {
          const makeTouch = (clientX: number, clientY: number) =>
            new Touch({ identifier: 7, target: el, clientX, clientY, pageX: clientX, pageY: clientY });
          el.dispatchEvent(
            new TouchEvent('touchend', {
              bubbles: true,
              cancelable: true,
              touches: [],
              targetTouches: [],
              changedTouches: [makeTouch(x, y - 240)],
            }),
          );
        },
        { x: cx, y: cy },
      );

      expect(draggedMetrics.translateY).toBe(-22);
      expect(draggedMetrics.panelTop).toBeGreaterThanOrEqual(0);
      expect(draggedMetrics.panelTop).toBeGreaterThanOrEqual(draggedMetrics.dialogTop);
      expect(draggedMetrics.handleTop).toBeGreaterThanOrEqual(draggedMetrics.dialogTop);
      expect(draggedMetrics.pillTop).toBeGreaterThanOrEqual(draggedMetrics.dialogTop);
      expect(draggedMetrics.panelBottom).toBeGreaterThanOrEqual(draggedMetrics.dialogBottom);
      await expect(sheet).toBeVisible();

      // Wait for snap-back transition so the resting panel rect settles before tapping the headroom backdrop
      await page.waitForTimeout(260);
      const restPanelBox = (await sheet.locator('> div').first().boundingBox())!;
      await page.mouse.click(restPanelBox.x + restPanelBox.width / 2, restPanelBox.y - 10);
      await expect(sheet).toBeHidden();
    };

    // Portrait mobile (393x852)
    await assertStudioSheetUpwardDrag('fix5-studio-sheet-upward-drag-portrait.png');

    // Landscape phone (852x393 — sheet hits max-height and scrolls internally)
    await page.setViewportSize({ width: 852, height: 393 });
    await assertStudioSheetUpwardDrag('fix5-studio-sheet-upward-drag-landscape.png');

    errors.assertClean();
  });
});
