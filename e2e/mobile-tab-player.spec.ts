import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

type AppearancePreset = 'studio' | 'walnut' | 'manuscript';

const TAB_ID = 'mobile-scroll-tab-40';
const WORKOUT_ID = 'w-mobile-tab-40';

async function initPreset(page: Page, preset: AppearancePreset): Promise<void> {
  const scheme = preset === 'manuscript' ? 'light' : 'dark';
  await page.emulateMedia({ colorScheme: scheme });
  await page.addInitScript((p: AppearancePreset) => {
    window.localStorage.setItem('color-scheme', p);
  }, preset);
}

/** Seeds a deterministic tab (with "Verse 2" at bar 25) in both Tab Library and Session Reference Card. */
async function seedTabAndWorkout(page: Page, barCount = 40): Promise<void> {
  await page.addInitScript(
    ({ tabId, workoutId, barCount }) => {
      const now = new Date().toISOString();
      const bars = Array.from({ length: barCount }, (_, i) => ({
        index: i,
        barNumber: i + 1,
        stepsPerBar: 8,
        beats: 4,
        beatType: 4,
        section: i === 0 ? 'Intro' : i === 24 ? 'Verse 2' : undefined,
        columns: Array.from({ length: 8 }, (_, s) => ({
          id: `mbar-${i}-${s}`,
          barIndex: i,
          stepInBar: s,
          isPalmMuted: true,
          notes: [
            { stringIndex: 5, fret: 12, midiNote: 52, durationSteps: 1, technique: 'pm' },
            { stringIndex: 4, fret: 14, midiNote: 59, durationSteps: 1, technique: 'pm' },
          ],
        })),
      }));

      window.localStorage.setItem(
        'guitarist_tools_tab_library_fallback_v1',
        JSON.stringify({
          version: 1,
          folders: [],
          tabs: [
            {
              id: tabId,
              title: 'Mobile Scroll Riff 40',
              artist: 'Regression Suite',
              folderId: null,
              bpm: 132,
              tuning: { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] },
              bars,
              createdAt: now,
              updatedAt: now,
            },
          ],
        }),
      );

      const stanza = [
        'e|--------|--------|--------|--------|',
        'B|--------|--------|--------|--------|',
        'G|--------|--------|--------|--------|',
        'D|--------|--------|--------|--------|',
        'A|-14--14-|-14--14-|-14--14-|-14--14-|',
        'E|-12--12-|-12--12-|-12--12-|-12--12-|',
      ].join('\n');
      const ascii = Array.from({ length: barCount / 4 }, () => stanza).join('\n\n');

      window.localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({
          version: 2,
          sessions: [],
          bpmLogs: [],
          practiceActivities: [],
          customWorkouts: [
            {
              id: workoutId,
              name: 'Mobile Tab Player 40-Bar',
              description: 'Regression workout for mobile TabPlayer sticky controls',
              blocks: [
                {
                  id: 'blk-mobile-40',
                  exerciseId: 'ex-mobile-40',
                  title: '40-Bar Riff Reference',
                  subtitle: '',
                  category: 'rhythm',
                  mode: 'timer',
                  durationMin: 5,
                  defaultBpm: 132,
                  subdivision: 1,
                  beatsPerBar: 4,
                  cues: ['Keep palm mute tight across bars 23–27'],
                  tab: ascii,
                },
              ],
            },
          ],
        }),
      );
    },
    { tabId: TAB_ID, workoutId: WORKOUT_ID, barCount },
  );
}

async function assertAxeClean(page: Page, label: string): Promise<void> {
  const a11y = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = a11y.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(severe, `[${label}] WCAG 2.1 AA violations`).toEqual([]);
}

async function assertControlsVisibleAndTappable(
  page: Page,
  toolbarSelector: string,
  minTopY: number,
  maxBottomY: number,
  contextLabel: string,
): Promise<void> {
  const toolbar = page.locator(toolbarSelector);
  await expect(toolbar, `[${contextLabel}] sticky toolbar visible`).toBeVisible();

  const playBtn = toolbar.getByRole('button', { name: /^Play$/i });
  const stopBtn = toolbar.getByRole('button', { name: /^Stop$/i });
  await expect(playBtn, `[${contextLabel}] Play button visible`).toBeVisible();
  await expect(stopBtn, `[${contextLabel}] Stop button visible`).toBeVisible();

  const playBox = await playBtn.boundingBox();
  const stopBox = await stopBtn.boundingBox();
  expect(playBox, `[${contextLabel}] Play boundingBox`).not.toBeNull();
  expect(stopBox, `[${contextLabel}] Stop boundingBox`).not.toBeNull();

  // Strictly below safe-area-inset-top and strictly above bottom nav / viewport edge
  expect(playBox!.y, `[${contextLabel}] Play y >= ${minTopY}`).toBeGreaterThanOrEqual(minTopY);
  expect(stopBox!.y, `[${contextLabel}] Stop y >= ${minTopY}`).toBeGreaterThanOrEqual(minTopY);
  expect(
    playBox!.y + playBox!.height,
    `[${contextLabel}] Play bottom <= ${maxBottomY}`,
  ).toBeLessThanOrEqual(maxBottomY);
  expect(
    stopBox!.y + stopBox!.height,
    `[${contextLabel}] Stop bottom <= ${maxBottomY}`,
  ).toBeLessThanOrEqual(maxBottomY);

  // Touch target >= 44px
  expect(playBox!.height, `[${contextLabel}] Play height >= 44px`).toBeGreaterThanOrEqual(44);
  expect(stopBox!.height, `[${contextLabel}] Stop height >= 44px`).toBeGreaterThanOrEqual(44);
  expect(stopBox!.width, `[${contextLabel}] Stop width >= 44px`).toBeGreaterThanOrEqual(44);

  // Zero horizontal overflow
  const overflowX = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflowX, `[${contextLabel}] zero horizontal overflow`).toBeLessThanOrEqual(1);

  // Start playback -> Play becomes Pause, Stop becomes active -> click Stop -> Pause returns to Play
  await playBtn.click();
  const pauseBtn = toolbar.getByRole('button', { name: /^Pause$/i });
  await expect(pauseBtn, `[${contextLabel}] Pause visible after clicking Play`).toBeVisible();
  await expect(stopBtn, `[${contextLabel}] Stop enabled while playing`).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(stopBtn, `[${contextLabel}] Stop enabled while playing`).toBeEnabled();

  await stopBtn.click();
  await expect(playBtn, `[${contextLabel}] Play restored after clicking Stop`).toBeVisible();
}

test.describe('Mobile Portrait (390x844, iPhone Dynamic Island safe-top 59px)', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  for (const preset of ['studio', 'walnut', 'manuscript'] as const) {
    test(`Tabs view keeps Play & Stop visible below iPhone safe-top while scrolled past bar 25 (${preset})`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initPreset(page, preset);
      await seedTabAndWorkout(page);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
      await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

      // Simulate iPhone 15/16 Dynamic Island 59px top safe-area inset via --android-safe-top bridge
      await page.evaluate(() => {
        document.documentElement.style.setProperty('--android-safe-top', '59px');
      });

      // Scroll down deeply so bar 25 ("Verse 2") is in view and top chrome scrolls off
      await page.evaluate(async () => {
        window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.62), behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
      });
      await page.waitForTimeout(100);

      const scrollY = await page.evaluate(() => window.scrollY);
      expect(scrollY).toBeGreaterThan(300);

      const bottomNavTop = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
        return nav ? nav.getBoundingClientRect().top : window.innerHeight;
      });

      await assertControlsVisibleAndTappable(
        page,
        '[data-mobile-tab-toolbar="true"]',
        59,
        bottomNavTop,
        `Portrait Tabs (${preset})`,
      );

      if (preset === 'studio' || preset === 'manuscript') {
        await assertAxeClean(page, `Portrait Tabs (${preset})`);
      }

      errors.assertClean();
    });
  }

  test('Session TabPlayer keeps Play & Stop visible below iPhone safe-top while scrolling a 40-bar tab', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedTabAndWorkout(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/session/${WORKOUT_ID}`);
    const scoreViewport = page.locator('[data-tab-scroll-viewport="true"]');
    await expect(scoreViewport).toBeVisible();
    await scoreViewport.locator('[data-system-idx]').first().waitFor({ state: 'visible' });

    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
    });

    // Scroll both the outer window and the internal tab score viewport down past bar 25
    await page.evaluate(async () => {
      const vp = document.querySelector<HTMLElement>('[data-tab-scroll-viewport="true"]');
      if (vp) vp.scrollTop = Math.floor(vp.scrollHeight * 0.65);
      window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.5), behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
    });
    await page.waitForTimeout(100);

    const bottomNavTop = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
      return nav ? nav.getBoundingClientRect().top : window.innerHeight;
    });

    await assertControlsVisibleAndTappable(
      page,
      '[data-tab-player-controls="true"]',
      59,
      bottomNavTop,
      'Portrait Session TabPlayer (studio)',
    );

    // Expanding Controls drawer works without horizontal overflow
    const controlsBtn = page.locator('[data-tab-player-controls="true"]').getByRole('button', { name: /Controls/i });
    await controlsBtn.click();
    const hideBtn = page.locator('[data-tab-player-controls="true"]').getByRole('button', { name: /^Hide$/i });
    await expect(hideBtn).toHaveAttribute('aria-expanded', 'true');
    const drawerOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(drawerOverflow).toBeLessThanOrEqual(1);
    const rowClip = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('[data-tab-player-controls="true"] [role="toolbar"]');
      return row ? row.scrollWidth - row.clientWidth : 0;
    });
    expect(rowClip).toBeLessThanOrEqual(1);
    await assertAxeClean(page, 'Portrait Session TabPlayer Controls Open (studio)');

    // Pressing Escape inside an open Metronome popover closes only the popover, keeping the outer drawer open.
    const controlsHost = page.locator('[data-tab-player-controls="true"]');
    const metronomeConfigBtn = controlsHost.getByRole('button', { name: /Configure metronome beats/i });
    await metronomeConfigBtn.click();
    const metronomePopover = controlsHost.locator('[popover]:popover-open');
    await expect(metronomePopover).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(metronomePopover).toHaveCount(0);
    await expect(hideBtn).toBeVisible();
    await expect(hideBtn).toHaveAttribute('aria-expanded', 'true');

    // Pressing Escape again closes the outer Controls drawer and restores focus to the Controls trigger.
    await hideBtn.focus();
    await page.keyboard.press('Escape');
    await expect(controlsBtn).toBeVisible();
    await expect(controlsBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(controlsBtn).toBeFocused();

    errors.assertClean();
  });

  test('Portrait Tabs view Loop toggle creates a visible range with touch-draggable Start & End handles', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    // Keep both boundaries mounted during the cross-measure touch drag.
    await seedTabAndWorkout(page, 4);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    const toolbar = page.locator('[data-mobile-tab-toolbar="true"]');
    const loopBtn = toolbar.getByRole('button', { name: /^Loop$/i });
    await expect(loopBtn).toBeVisible();
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-loop-handle]')).toHaveCount(0);
    await expect(page.locator('[class*="colSelected"]')).toHaveCount(0);

    // Full-score loop shows handles without painting the score as a selection.
    await loopBtn.click();
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');

    const startHandle = page.locator('[data-loop-handle="start"]');
    const endHandle = page.locator('[data-loop-handle="end"]');
    await expect(startHandle).toBeVisible();
    await expect(endHandle).toBeVisible();
    await expect(startHandle).toHaveAttribute('role', 'slider');
    await expect(endHandle).toHaveAttribute('role', 'slider');
    await expect(startHandle).toHaveAttribute('aria-valuetext', 'Bar 1, step 1');
    await expect(endHandle).toHaveAttribute('aria-valuetext', 'Bar 4, step 8');

    await expect(page.locator('[class*="colSelected"], [class*="colLooped"]')).toHaveCount(0);

    // Zero horizontal overflow with handles rendered
    const overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowX).toBeLessThanOrEqual(1);

    // Verify rhythm stems in Bar 1 align sub-pixel directly underneath their corresponding notes
    const maxStemDeltaPx = await page.evaluate(() => {
      const staff = document.querySelector<HTMLElement>('[data-bar-staff="true"][data-bar-idx="0"]');
      const measure = staff?.parentElement;
      if (!staff || !measure) return 999;
      let maxDelta = 0;
      for (let step = 0; step < 8; step += 1) {
        const stem = measure.querySelector<SVGLineElement>(`[data-rhythm-stem="stem-${step}"]`);
        const noteCell = staff.querySelector<HTMLElement>(`[data-play-note-step="${step}"]`);
        if (!stem || !noteCell) return 999;
        const sr = stem.getBoundingClientRect();
        const nr = noteCell.getBoundingClientRect();
        const stemX = sr.left + sr.width / 2;
        const noteX = nr.left + nr.width / 2;
        maxDelta = Math.max(maxDelta, Math.abs(stemX - noteX));
      }
      return maxDelta;
    });
    expect(maxStemDeltaPx, 'Tab Builder rhythm stems must align under their note columns').toBeLessThanOrEqual(1.5);

    // WCAG 2.1 AA check with active loop handles mounted
    await assertAxeClean(page, 'Portrait Tabs Loop Handles Active (studio)');

    // Multi-step incremental touch-drag on End handle from Bar 4 back to Bar 2,
    // verifying non-passive touchmove cancellation stays active on the original handle even after unmount across bars
    const bar2Box = await page.locator('[data-bar-staff="true"][data-bar-idx="1"]').boundingBox();
    expect(bar2Box).not.toBeNull();
    const detachedTouchPrevented = await page.evaluate(
      async ({ targetX, targetY }) => {
        const handle = document.querySelector<HTMLElement>('[data-loop-handle="end"]');
        if (!handle) throw new Error('Missing end loop handle');
        const r = handle.getBoundingClientRect();
        const startX = r.left + r.width / 2;
        const startY = r.top + r.height / 2;
        handle.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            cancelable: true,
            button: 0,
            pointerId: 7,
            pointerType: 'touch',
            clientX: startX,
            clientY: startY,
          }),
        );
        for (let step = 1; step <= 4; step += 1) {
          const frac = step / 4;
          const x = startX + (targetX - startX) * frac;
          const y = startY + (targetY - startY) * frac;
          window.dispatchEvent(
            new PointerEvent('pointermove', {
              bubbles: true,
              pointerId: 7,
              pointerType: 'touch',
              clientX: x,
              clientY: y,
            }),
          );
          await new Promise((res) => requestAnimationFrame(res));
        }
        // Dispatch a cancelable touchmove directly on the now-detached original handleEl (iOS WKWebView behavior)
        const postDetachTouchMove = new Event('touchmove', { bubbles: true, cancelable: true });
        Object.defineProperty(postDetachTouchMove, 'touches', { value: [] });
        handle.dispatchEvent(postDetachTouchMove);

        window.dispatchEvent(
          new PointerEvent('pointerup', {
            bubbles: true,
            pointerId: 7,
            pointerType: 'touch',
            clientX: targetX,
            clientY: targetY,
          }),
        );
        return postDetachTouchMove.defaultPrevented;
      },
      {
        targetX: bar2Box!.x + bar2Box!.width * 0.75,
        targetY: bar2Box!.y + bar2Box!.height / 2,
      },
    );
    expect(detachedTouchPrevented).toBe(true);

    await expect(endHandle).toHaveAttribute('aria-valuetext', /^Bar 2,/);
    expect(await page.locator('[class*="colLooped"]').count()).toBeGreaterThan(8);
    await expect(page.locator('[class*="colSelected"]')).toHaveCount(0);

    // Touch-drag Start handle rightward within Bar 1
    const bar1Box = await page.locator('[data-bar-staff="true"][data-bar-idx="0"]').boundingBox();
    expect(bar1Box).not.toBeNull();
    await page.evaluate(
      ({ targetX, targetY }) => {
        const handle = document.querySelector<HTMLElement>('[data-loop-handle="start"]');
        if (!handle) throw new Error('Missing start loop handle');
        const r = handle.getBoundingClientRect();
        handle.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            cancelable: true,
            button: 0,
            pointerId: 8,
            pointerType: 'touch',
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2,
          }),
        );
        window.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            pointerId: 8,
            pointerType: 'touch',
            clientX: targetX,
            clientY: targetY,
          }),
        );
        window.dispatchEvent(
          new PointerEvent('pointerup', {
            bubbles: true,
            pointerId: 8,
            pointerType: 'touch',
            clientX: targetX,
            clientY: targetY,
          }),
        );
      },
      {
        targetX: bar1Box!.x + bar1Box!.width * 0.5,
        targetY: bar1Box!.y + bar1Box!.height / 2,
      },
    );

    const movedStartVal = Number(await startHandle.getAttribute('aria-valuenow'));
    expect(movedStartVal).toBeGreaterThan(0);

    // Keyboard arrow nudge adjusts handle and preserves focus
    await startHandle.focus();
    await page.keyboard.press('ArrowRight');
    await expect(startHandle).toBeFocused();
    expect(Number(await startHandle.getAttribute('aria-valuenow'))).toBe(movedStartVal + 1);

    // Disable Loop -> clears range and handles cleanly
    await loopBtn.click();
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-loop-handle]')).toHaveCount(0);
    await expect(page.locator('[class*="colSelected"]')).toHaveCount(0);

    errors.assertClean();
  });

  test('Portrait Session TabPlayer Loop toggle creates a visible range with touch-draggable handles', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    // Keep both boundaries mounted during the cross-measure touch drag.
    await seedTabAndWorkout(page, 4);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/session/${WORKOUT_ID}`);
    const scoreViewport = page.locator('[data-tab-scroll-viewport="true"]');
    await expect(scoreViewport).toBeVisible();
    await scoreViewport.locator('[data-measure-bar="0"]').waitFor({ state: 'visible' });

    const controls = page.locator('[data-tab-player-controls="true"]');
    const loopBtn = controls.getByRole('button', { name: /^Loop/i });
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(scoreViewport.locator('[data-loop-handle]')).toHaveCount(0);

    await loopBtn.click();
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');

    const startHandle = scoreViewport.locator('[data-loop-handle="start"]');
    const endHandle = scoreViewport.locator('[data-loop-handle="end"]');
    await expect(startHandle).toBeVisible();
    await expect(endHandle).toBeVisible();

    await expect(endHandle).toHaveAttribute('aria-valuetext', /^Bar 4,/);
    await expect(scoreViewport.locator('[class*="colLaneLooped"]')).toHaveCount(0);
    const endBefore = Number(await endHandle.getAttribute('aria-valuenow'));
    const bar2Box = await scoreViewport.locator('[data-measure-bar="1"]').boundingBox();
    expect(bar2Box).not.toBeNull();

    await page.evaluate(
      ({ targetX, targetY }) => {
        const handle = document.querySelector<HTMLElement>(
          '[data-tab-scroll-viewport="true"] [data-loop-handle="end"]',
        );
        if (!handle) throw new Error('Missing TabPlayer end loop handle');
        const r = handle.getBoundingClientRect();
        handle.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            cancelable: true,
            button: 0,
            pointerId: 9,
            pointerType: 'touch',
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2,
          }),
        );
        window.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            pointerId: 9,
            pointerType: 'touch',
            clientX: targetX,
            clientY: targetY,
          }),
        );
        window.dispatchEvent(
          new PointerEvent('pointerup', {
            bubbles: true,
            pointerId: 9,
            pointerType: 'touch',
            clientX: targetX,
            clientY: targetY,
          }),
        );
      },
      {
        targetX: bar2Box!.x + bar2Box!.width * 0.75,
        targetY: bar2Box!.y + bar2Box!.height / 2,
      },
    );

    const endAfter = Number(await endHandle.getAttribute('aria-valuenow'));
    expect(endAfter).toBeLessThan(endBefore);

    // Sheet keeps vertical touch scrolling enabled (pan-y) even while Loop is active
    const sheetTouchAction = await scoreViewport.evaluate((vp) => {
      const sheet = vp.querySelector<HTMLElement>('[class*="sheetLoopMode"]');
      return sheet ? window.getComputedStyle(sheet).touchAction : '';
    });
    expect(sheetTouchAction).toBe('pan-y');

    // Rhythm stems align sub-pixel underneath their corresponding fret glyphs in TabPlayer too
    const maxPlayerStemDeltaPx = await scoreViewport.evaluate((vp) => {
      const staff = vp.querySelector<HTMLElement>('[data-measure-bar="0"]');
      const measure = staff?.parentElement;
      if (!staff || !measure) return 999;
      const frets = Array.from(staff.querySelectorAll<HTMLElement>('[data-fret-step]'));
      if (frets.length === 0) return 999;
      let maxDelta = 0;
      const seen = new Set<string>();
      for (const fret of frets) {
        const step = fret.dataset.fretStep;
        if (!step || seen.has(step)) continue;
        seen.add(step);
        const colIdx = Number(step);
        const stem = measure.querySelector<SVGLineElement>(`[data-rhythm-stem="stem-${colIdx}"]`);
        if (!stem) continue;
        const sr = stem.getBoundingClientRect();
        const fr = fret.getBoundingClientRect();
        maxDelta = Math.max(maxDelta, Math.abs((sr.left + sr.width / 2) - (fr.left + fr.width / 2)));
      }
      return seen.size > 0 ? maxDelta : 999;
    });
    expect(maxPlayerStemDeltaPx, 'TabPlayer rhythm stems must align under their note columns').toBeLessThanOrEqual(1.5);

    // A touch seek past the phrase keeps the loop set.
    await scoreViewport.locator('[data-measure-bar="3"] [data-col-step="0"]').first().click();
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(endHandle).toHaveAttribute('aria-valuenow', String(endAfter));
    await loopBtn.click();
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(scoreViewport.locator('[data-loop-handle]')).toHaveCount(0);

    errors.assertClean();
  });

  test('Portrait Tabs view with active GlobalRigBar and 59px safe-top has zero overlap before and after scrolling', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedTabAndWorkout(page);
    await page.addInitScript(() => {
      const raw = window.localStorage.getItem('guitarist_tools_v2_data');
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : { version: 2 };
      parsed.globalRigEnabled = true;
      window.localStorage.setItem('guitarist_tools_v2_data', JSON.stringify(parsed));
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
    });

    const rigBar = page.getByRole('region', { name: 'Active global rig' });
    await expect(rigBar).toBeVisible();

    const preScroll = await page.evaluate(() => {
      const rig = document.querySelector('[aria-label="Active global rig"]')?.getBoundingClientRect();
      const toolbar = document.querySelector('[data-mobile-tab-toolbar="true"]')?.getBoundingClientRect();
      return {
        rigBottom: rig?.bottom ?? -1,
        toolbarTop: toolbar?.top ?? -1,
      };
    });
    expect(preScroll.rigBottom).toBeGreaterThan(0);
    expect(preScroll.toolbarTop).toBeGreaterThanOrEqual(preScroll.rigBottom - 1);

    await page.evaluate(async () => {
      window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.62), behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
    });
    await page.waitForTimeout(100);

    const bottomNavTop = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
      return nav ? nav.getBoundingClientRect().top : window.innerHeight;
    });

    await assertControlsVisibleAndTappable(
      page,
      '[data-mobile-tab-toolbar="true"]',
      59,
      bottomNavTop,
      'Portrait Tabs + GlobalRigBar (studio)',
    );

    errors.assertClean();
  });

  test('Portrait Tabs Edit/Playback/More drawers at scrollY=0 with GlobalRigBar keep bottom controls strictly above mobileBar and tappable', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedTabAndWorkout(page);
    await page.addInitScript(() => {
      const raw = window.localStorage.getItem('guitarist_tools_v2_data');
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : { version: 2 };
      parsed.globalRigEnabled = true;
      window.localStorage.setItem('guitarist_tools_v2_data', JSON.stringify(parsed));
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    // Simulate iPhone 16 Pro safe-area insets (59px Dynamic Island + 34px Home Indicator)
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
      document.documentElement.style.setProperty('--android-safe-bottom', '34px');
    });

    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();

    const toolbarHost = page.locator('[data-mobile-tab-toolbar="true"]');
    await toolbarHost.getByRole('button', { name: /Controls/i }).click();

    const tabPanel = toolbarHost.locator('[role="tabpanel"]');
    await expect(tabPanel).toBeVisible();

    const assertLastControlClearsBottomNav = async (label: string, targetSelector?: string) => {
      const metrics = await page.evaluate(
        ({ sel }) => {
          const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
          const panel = document.querySelector<HTMLElement>(
            '[data-mobile-tab-toolbar="true"] [role="tabpanel"]',
          );
          const surface = panel?.closest<HTMLElement>('[data-mobile-tab-toolbar="true"] > div');
          if (!nav || !panel || !surface) return null;
          panel.scrollTop = panel.scrollHeight;
          const target = sel
            ? panel.querySelector<HTMLElement>(sel)
            : Array.from(panel.querySelectorAll<HTMLElement>('button'))
                .filter((btn) => btn.getBoundingClientRect().height > 0)
                .at(-1) ?? null;
          if (!target) return null;
          const navRect = nav.getBoundingClientRect();
          const panelRect = panel.getBoundingClientRect();
          const surfaceRect = surface.getBoundingClientRect();
          const targetRect = target.getBoundingClientRect();
          const hit = document.elementFromPoint(
            targetRect.left + targetRect.width / 2,
            targetRect.top + targetRect.height / 2,
          );
          return {
            navTop: navRect.top,
            panelBottom: panelRect.bottom,
            surfaceBottom: surfaceRect.bottom,
            targetTop: targetRect.top,
            targetBottom: targetRect.bottom,
            hitInsideTarget: Boolean(hit && target.contains(hit)),
            hitInsideNav: Boolean(hit && nav.contains(hit)),
          };
        },
        { sel: targetSelector ?? null },
      );

      expect(metrics, `[${label}] measured clearance metrics`).not.toBeNull();
      expect(metrics!.surfaceBottom, `[${label}] toolbar surface above bottom nav`).toBeLessThanOrEqual(
        metrics!.navTop - 2,
      );
      expect(metrics!.panelBottom, `[${label}] drawer scroll box above bottom nav`).toBeLessThanOrEqual(
        metrics!.navTop - 2,
      );
      expect(metrics!.targetBottom, `[${label}] bottom control above bottom nav`).toBeLessThanOrEqual(
        metrics!.navTop - 2,
      );
      expect(metrics!.targetTop, `[${label}] bottom control inside visible panel`).toBeGreaterThanOrEqual(0);
      expect(metrics!.hitInsideNav, `[${label}] bottom control not intercepted by mobileBar`).toBe(false);
      expect(metrics!.hitInsideTarget, `[${label}] bottom control hit-testable`).toBe(true);
    };

    // Verify tab order is Playback (left), Edit (middle), More (right), with Playback opened by default
    await expect(toolbarHost.getByRole('tab')).toHaveText([/Playback/i, /Edit/i, /More/i]);
    await expect(toolbarHost.getByRole('tab', { name: /Playback/i })).toHaveAttribute('aria-selected', 'true');
    await assertLastControlClearsBottomNav('Playback tab bottom control');

    // Edit tab: scroll to bottom and verify DYNAMICS (> Accent) is unobstructed & clickable
    await toolbarHost.getByRole('tab', { name: /Edit/i }).click();
    await assertLastControlClearsBottomNav('Edit > Dynamics (> Accent)', 'button[aria-label="> Accent"]');
    const accentBtn = tabPanel.getByRole('button', { name: '> Accent' });
    await accentBtn.click();
    await expect(accentBtn).toHaveAttribute('aria-pressed', 'true');

    // Duplicate desktop canvas header zoom pill stays hidden on phone viewports
    await expect(page.locator('[data-tab-zoom-control="true"]')).toBeHidden();

    // More tab: scroll to bottom and verify full-width Tab Zoom row (label, steppers, tap-to-reset) and bottom clearance
    await toolbarHost.getByRole('tab', { name: /More/i }).click();
    const mobileZoom = tabPanel.locator('[data-mobile-more-zoom="true"]');
    await expect(mobileZoom).toBeVisible();
    await expect(mobileZoom).toContainText('Tab Zoom');
    await expect(mobileZoom).toContainText('100%');
    await mobileZoom.getByRole('button', { name: /Zoom in tabs/i }).click();
    await expect(mobileZoom).toContainText('110%');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.querySelector<HTMLElement>('[data-bar-staff="true"]');
          return el ? getComputedStyle(el).getPropertyValue('--tab-zoom').trim() : '';
        }),
      )
      .toBe('1.1');
    // Tapping the modified percentage readout resets global tab zoom back to 100%
    await mobileZoom.getByRole('button', { name: /Reset tab zoom/i }).click();
    await expect(mobileZoom).toContainText('100%');
    await expect(tabPanel.getByRole('button', { name: /Check score/i })).toBeVisible();
    await assertLastControlClearsBottomNav('More tab bottom control');

    errors.assertClean();
  });

  test('Portrait Session TabPlayer & Settings mobile drawers at scrollY=0 with GlobalRigBar clear mobileBar', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedTabAndWorkout(page);
    await page.addInitScript(() => {
      const raw = window.localStorage.getItem('guitarist_tools_v2_data');
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : { version: 2 };
      parsed.globalRigEnabled = true;
      window.localStorage.setItem('guitarist_tools_v2_data', JSON.stringify(parsed));
    });
    const errors = attachErrorWatchers(page);

    // 1. Session TabPlayer Controls drawer at scrollY=0
    await gotoAppRoute(page, `#/session/${WORKOUT_ID}`);
    await page.locator('[data-tab-scroll-viewport="true"]').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
      document.documentElement.style.setProperty('--android-safe-bottom', '34px');
    });

    const playerHost = page.locator('[data-tab-player-controls="true"]');
    await playerHost.getByRole('button', { name: /Controls/i }).click();
    const playerMetrics = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
      const expandedBtn = document.querySelector<HTMLElement>(
        '[data-tab-player-controls="true"] button[aria-expanded="true"][aria-controls]',
      );
      const drawerId = expandedBtn?.getAttribute('aria-controls');
      const drawer = drawerId ? document.getElementById(drawerId) : null;
      if (!nav || !drawer) return null;
      drawer.scrollTop = drawer.scrollHeight;
      const controls = Array.from(drawer.querySelectorAll<HTMLElement>('button, input, select')).filter(
        (el) => el.getBoundingClientRect().height > 0,
      );
      const last = controls[controls.length - 1];
      if (!last) return null;
      const navRect = nav.getBoundingClientRect();
      const drawerRect = drawer.getBoundingClientRect();
      const lastRect = last.getBoundingClientRect();
      const hit = document.elementFromPoint(
        lastRect.left + lastRect.width / 2,
        lastRect.top + lastRect.height / 2,
      );
      return {
        navTop: navRect.top,
        drawerBottom: drawerRect.bottom,
        lastBottom: lastRect.bottom,
        hitInsideNav: Boolean(hit && nav.contains(hit)),
        hitInsideLast: Boolean(hit && last.contains(hit)),
      };
    });
    expect(playerMetrics).not.toBeNull();
    expect(playerMetrics!.drawerBottom).toBeLessThanOrEqual(playerMetrics!.navTop - 2);
    expect(playerMetrics!.lastBottom).toBeLessThanOrEqual(playerMetrics!.navTop - 2);
    expect(playerMetrics!.hitInsideNav).toBe(false);
    expect(playerMetrics!.hitInsideLast).toBe(true);

    // 2. Settings mobile section dropdown at scrollY=0
    await gotoAppRoute(page, '#/settings');
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
      document.documentElement.style.setProperty('--android-safe-bottom', '34px');
    });
    const settingsTrigger = page.locator('button[aria-controls="settings-index"]');
    await expect(settingsTrigger).toBeVisible();
    await settingsTrigger.click();
    const settingsMetrics = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
      const list = document.getElementById('settings-index');
      if (!nav || !list) return null;
      list.scrollTop = list.scrollHeight;
      const buttons = list.querySelectorAll<HTMLButtonElement>('button');
      const last = buttons[buttons.length - 1];
      if (!last) return null;
      const navRect = nav.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const lastRect = last.getBoundingClientRect();
      const hit = document.elementFromPoint(
        lastRect.left + lastRect.width / 2,
        lastRect.top + lastRect.height / 2,
      );
      return {
        navTop: navRect.top,
        listBottom: listRect.bottom,
        lastBottom: lastRect.bottom,
        hitInsideNav: Boolean(hit && nav.contains(hit)),
        hitInsideLast: Boolean(hit && last.contains(hit)),
      };
    });
    expect(settingsMetrics).not.toBeNull();
    expect(settingsMetrics!.listBottom).toBeLessThanOrEqual(settingsMetrics!.navTop - 2);
    expect(settingsMetrics!.lastBottom).toBeLessThanOrEqual(settingsMetrics!.navTop - 2);
    expect(settingsMetrics!.hitInsideNav).toBe(false);
    expect(settingsMetrics!.hitInsideLast).toBe(true);

    errors.assertClean();
  });
});

test.describe('Mobile Landscape (844x390, hasTouch)', () => {
  test.use({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
  });

  test('Tabs view keeps Play & Stop pinned in viewport when scrolled past bar 25 in landscape', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedTabAndWorkout(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });

    // Simulate landscape top safe-area inset (capped by --landscape-safe-top to 1.25rem = 20px)
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '20px');
    });

    await page.evaluate(async () => {
      window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.62), behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
    });
    await page.waitForTimeout(100);

    const scrollY = await page.evaluate(() => window.scrollY);
    expect(scrollY).toBeGreaterThan(250);

    await assertControlsVisibleAndTappable(
      page,
      '[data-mobile-tab-toolbar="true"]',
      20,
      390,
      'Landscape Tabs (studio, 20px safe-top)',
    );

    await assertAxeClean(page, 'Landscape Tabs (studio)');
    errors.assertClean();
  });

  test('Session TabPlayer keeps Play & Stop pinned in viewport when scrolled in landscape (manuscript light)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'manuscript');
    await seedTabAndWorkout(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/session/${WORKOUT_ID}`);
    const scoreViewport = page.locator('[data-tab-scroll-viewport="true"]');
    await expect(scoreViewport).toBeVisible();
    await scoreViewport.locator('[data-system-idx]').first().waitFor({ state: 'visible' });

    await page.evaluate(async () => {
      const vp = document.querySelector<HTMLElement>('[data-tab-scroll-viewport="true"]');
      if (vp) vp.scrollTop = Math.floor(vp.scrollHeight * 0.65);
      window.scrollTo({ top: Math.floor(document.documentElement.scrollHeight * 0.55), behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))));
    });
    await page.waitForTimeout(100);

    await assertControlsVisibleAndTappable(
      page,
      '[data-tab-player-controls="true"]',
      0,
      390,
      'Landscape Session TabPlayer (manuscript)',
    );

    await assertAxeClean(page, 'Landscape Session TabPlayer (manuscript)');
    errors.assertClean();
  });

  test('Landscape Tabs Edit drawer at scrollY=0 with GlobalRigBar keeps Dynamics controls inside safe viewport', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initPreset(page, 'studio');
    await seedTabAndWorkout(page);
    await page.addInitScript(() => {
      const raw = window.localStorage.getItem('guitarist_tools_v2_data');
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : { version: 2 };
      parsed.globalRigEnabled = true;
      window.localStorage.setItem('guitarist_tools_v2_data', JSON.stringify(parsed));
    });
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, `#/tabs?tab=${TAB_ID}`);
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '20px');
      document.documentElement.style.setProperty('--android-safe-bottom', '21px');
    });

    const toolbarHost = page.locator('[data-mobile-tab-toolbar="true"]');
    await toolbarHost.getByRole('button', { name: /Controls/i }).click();
    const tabPanel = toolbarHost.locator('[role="tabpanel"]');
    await expect(tabPanel).toBeVisible();
    await toolbarHost.getByRole('tab', { name: /Edit/i }).click();

    const landscapeMetrics = await page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>(
        '[data-mobile-tab-toolbar="true"] [role="tabpanel"]',
      );
      if (!panel) return null;
      panel.scrollTop = panel.scrollHeight;
      const accent = panel.querySelector<HTMLElement>('button[aria-label="> Accent"]');
      if (!accent) return null;
      const rect = accent.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      return {
        accentBottom: rect.bottom,
        safeLimit: window.innerHeight - 21,
        hitInsideAccent: Boolean(hit && accent.contains(hit)),
      };
    });
    expect(landscapeMetrics).not.toBeNull();
    expect(landscapeMetrics!.accentBottom).toBeLessThanOrEqual(landscapeMetrics!.safeLimit);
    expect(landscapeMetrics!.hitInsideAccent).toBe(true);

    errors.assertClean();
  });
});
