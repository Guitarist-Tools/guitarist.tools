import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { newStudy, reviseStudy, type Study } from '../src/domain/studies';
import { blankTab } from '../src/domain/studyTab';
import { createEmptyBar } from '../src/domain/tabBars';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

function makeOffsetExcerptStudy(): Study {
  const study = newStudy('guitar', 'custom-paranoid-solo');
  study.title = 'Paranoid · Guitar Solo · Bars 57–72';
  study.views = ['tab'];
  study.bpm = 163;
  study.countIn = 0;
  study.meters = Array.from({ length: 16 }, () => study.meters[0]!);
  const tab = blankTab(study, study.title);
  tab.bars = Array.from({ length: 16 }, (_, index) => {
    const bar = createEmptyBar(index, 4, 16);
    bar.barNumber = 57 + index;
    bar.columns[0]!.notes.push({ stringIndex: 0, fret: 12, midiNote: 76, durationSteps: 2 });
    if (index === 15) {
      bar.columns[14]!.notes.push({ stringIndex: 0, fret: 15, midiNote: 79, durationSteps: 2 });
    }
    return bar;
  });
  return { ...study, tab };
}

async function openSeededStudy(page: Page, study: Study) {
  await page.addInitScript(row => {
    localStorage.setItem(
      'guitarist_tools_v2_data',
      JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } }),
    );
    localStorage.setItem(
      'guitarist_tools_studies_fallback_v1',
      JSON.stringify({ studies: [row], replace: true }),
    );
  }, reviseStudy(study));
  await gotoAppRoute(page, '#/exercises?tab=' + study.id, 'excerpt=1');
}

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    if (!localStorage.getItem('guitarist_tools_v2_data')) {
      localStorage.setItem(
        'guitarist_tools_v2_data',
        JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } }),
      );
    }
  });
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');
});

test('Tabs Exercise uses engraved TabSheetView sizing, Tabs-UI looping handles, ordered controls, and Escape clear', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 1280, height: 820 });

  // Ordered toolbar controls: Play, Stop (always mounted), Loop toggle, Count-In toggle, Tempo, Speed
  const toolbar = page.getByRole('toolbar', { name: 'Tab player controls' });
  await expect(toolbar).toBeVisible();
  const playBtn = toolbar.getByRole('button', { name: 'Play', exact: true });
  const stopBtn = toolbar.getByRole('button', { name: 'Stop', exact: true });
  const loopBtn = toolbar.getByRole('button', { name: /Loop/i });
  const countInBtn = toolbar.getByRole('button', { name: /Count-In/i });
  await expect(playBtn).toBeVisible();
  await expect(stopBtn).toBeVisible();
  await expect(stopBtn).toHaveAttribute('aria-disabled', 'true');
  await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(countInBtn).toBeVisible();
  await expect(countInBtn).toHaveAttribute('aria-pressed', 'true');

  // Verify visual ordering left-to-right: Play -> Stop -> Loop -> Count-In
  const [playBox, stopBox, loopBox, countInBox] = await Promise.all([
    playBtn.boundingBox(),
    stopBtn.boundingBox(),
    loopBtn.boundingBox(),
    countInBtn.boundingBox(),
  ]);
  expect(playBox!.x).toBeLessThan(stopBox!.x);
  expect(stopBox!.x).toBeLessThan(loopBox!.x);
  expect(loopBox!.x).toBeLessThan(countInBox!.x);

  // Toggling Count-In off and back on updates pressed state cleanly.
  await countInBtn.click();
  await expect(countInBtn).toHaveAttribute('aria-pressed', 'false');
  await countInBtn.click();
  await expect(countInBtn).toHaveAttribute('aria-pressed', 'true');

  // Playing with Count-In enabled shows live countdown in the status strip, then Stop clears it.
  await playBtn.click();
  await expect(page.getByText(/Count-In · \d+/)).toBeVisible();
  await stopBtn.click();
  await expect(page.getByText(/Count-In · \d+/)).toHaveCount(0);

  // Moving the cursor across multiple looped columns leaves strictly one active playhead (no ghost cursors).
  const lanes = page.locator('[data-measure-bar="0"] [data-col-step]');
  const laneCount = await lanes.count();
  expect(laneCount).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < Math.min(4, laneCount); i += 1) {
    await lanes.nth(i).hover();
    await lanes.nth(i).click();
    await expect(page.locator('[data-col-step][data-playhead="true"]')).toHaveCount(1);
  }
  await stopBtn.click();
  await expect(page.locator('[data-playhead="true"]')).toHaveCount(0);

  // Desktop tab exercises show inline BPM on Row 1 and default the Tempo tray open on Row 2 (collapsible via button or Escape).
  const tempoInput = page.getByRole('spinbutton', { name: /Tempo \(BPM\)/ });
  await expect(tempoInput).toBeVisible();
  await expect(tempoInput).toHaveValue('88');
  const tempoToggleBtn = page.getByRole('button', { name: 'Tempo', exact: true });
  await expect(tempoToggleBtn).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('group', { name: 'Metronome tempo' })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Speed' })).toHaveCount(0);
  await page.getByRole('button', { name: '75%', exact: true }).click();
  await expect(tempoInput).toHaveValue('66');
  await page.getByRole('button', { name: /100%.*reset speed/i }).click();
  await expect(tempoInput).toHaveValue('88');
  await page.keyboard.press('Escape');
  await expect(tempoToggleBtn).toHaveAttribute('aria-expanded', 'false');
  await expect(tempoToggleBtn).toBeFocused();
  await tempoToggleBtn.click();
  await expect(tempoToggleBtn).toHaveAttribute('aria-expanded', 'true');
  await tempoToggleBtn.focus();
  await page.keyboard.press('Escape');
  await expect(tempoToggleBtn).toHaveAttribute('aria-expanded', 'false');
  await expect(tempoToggleBtn).toBeFocused();

  // Toggling Loop off then on activates draggable start & end loop handles on TabSheetView.
  await loopBtn.click();
  await expect(loopBtn).toHaveAttribute('aria-pressed', 'false');
  await loopBtn.click();
  await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');

  const startHandle = page.locator('[data-loop-handle="start"]');
  const endHandle = page.locator('[data-loop-handle="end"]');
  await expect(startHandle).toBeVisible();
  await expect(endHandle).toBeVisible();
  await expect(startHandle).toHaveAttribute('role', 'slider');

  const highlight = page.locator('[class*="colLaneLooped"]');
  const beforeEndVal = await endHandle.getAttribute('aria-valuemax');
  await expect(endHandle).toHaveAttribute('aria-valuenow', beforeEndVal!);
  await expect(highlight).toHaveCount(0);

  // A shorter range is highlighted. Clearing it returns to the whole score.
  await endHandle.press('ArrowLeft');
  await expect(endHandle).toHaveAttribute('aria-valuenow', String(Number(beforeEndVal) - 1));
  await expect(highlight.first()).toBeVisible();
  const clearBtn = page.getByRole('button', { name: 'Clear selection' });
  await clearBtn.click();
  await expect(loopBtn).toBeFocused();
  await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(endHandle).toHaveAttribute('aria-valuenow', beforeEndVal!);
  await expect(highlight).toHaveCount(0);

  await startHandle.press('ArrowRight');
  await expect(startHandle).toHaveAttribute('aria-valuenow', '1');
  await page.keyboard.press('Escape');
  await expect(startHandle).toHaveAttribute('aria-valuenow', '0');
  await expect(highlight).toHaveCount(0);
  await expect(clearBtn).toHaveCount(0);

  // Verify engraved tab density matches TabSheetView (~13px base row at 100%, not old 24px).
  const staffRowPx = await page.locator('[data-measure-bar]').first().evaluate((el) => {
    const height = el.getBoundingClientRect().height;
    return height;
  });
  expect(staffRowPx).toBeGreaterThan(50);
  expect(staffRowPx).toBeLessThan(125);

  errors.assertClean();
});

test('global tab zoom scales only the tab sheet and persists across Tabs Exercise, Tab Builder, and Legato Drill', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 1280, height: 820 });

  const zoomGroup = page.locator('[data-tab-zoom-control="true"]').first();
  const zoomIn = zoomGroup.getByRole('button', { name: 'Zoom in tabs' });
  const zoomReset = zoomGroup.getByRole('button', { name: /Tab Zoom 100%/i });
  await expect(zoomReset).toHaveText('100%');

  const toolbarBefore = await page.getByRole('toolbar', { name: 'Tab player controls' }).boundingBox();
  const staffBefore = await page.locator('[data-measure-bar]').first().boundingBox();

  await zoomIn.click();
  await zoomIn.click();
  await expect(zoomGroup.getByRole('button', { name: /Tab Zoom 120%/i })).toHaveText('120%');

  const toolbarAfter = await page.getByRole('toolbar', { name: 'Tab player controls' }).boundingBox();
  const staffAfter = await page.locator('[data-measure-bar]').first().boundingBox();
  // Tabs grew larger (~1.2x), while toolbar controls stayed the same height.
  expect(staffAfter!.height).toBeGreaterThan(staffBefore!.height * 1.12);
  expect(Math.abs(toolbarAfter!.height - toolbarBefore!.height)).toBeLessThanOrEqual(2);

  // Persists across reload.
  await page.reload();
  await expect(page.locator('[data-tab-zoom-control="true"]').first()).toContainText('120%');

  // Persists to Tab Builder editor.
  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: 'New Tab', exact: true }).first().click();
  await expect(page.locator('[data-tab-zoom-control="true"]').first()).toContainText('120%');

  // Persists to Legato Drill and resets globally to 100%.
  await gotoAppRoute(page, '#/exercises?tab=legato');
  const legatoZoom = page.locator('[data-tab-zoom-control="true"]').first();
  await expect(legatoZoom).toContainText('120%');
  await legatoZoom.getByRole('button', { name: /Tab Zoom 120%/i }).click();
  await expect(legatoZoom).toContainText('100%');

  errors.assertClean();
});

test('Tab score inside a ModalDialog fits cleanly and Escape clears loop before closing modal', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await gotoAppRoute(page, '#/tabs');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('New Tab').first().click();
  await page.getByRole('textbox', { name: 'Tab title' }).fill('Modal score');
  await page.getByRole('button', { name: /^Bar 2, step 1, string G,/ }).click();
  await page.keyboard.press('5');
  await button('Save').click();
  await expect(button('Save')).toHaveCount(0);
  const tabUrl = page.url();

  await gotoAppRoute(page, '#/exercises?edit=new');
  await page.getByRole('textbox', { name: 'Exercise title' }).fill('Modal preview study');
  await button('Tabs').click();
  await page.getByRole('combobox', { name: 'Tabs' }).selectOption({ label: 'Modal score' });
  await button('Use these bars').click();
  await button('Save').click();
  await expect(button('Modal preview study')).toBeVisible();

  // Modify source tab so "Update from source" modal displays StudyPlayer + TabSheetView.
  await page.goto(tabUrl);
  await page.getByRole('button', { name: /^Bar 2, step 1, string G,/ }).click();
  await page.keyboard.press('7');
  await button('Save').click();
  await expect(button('Save')).toHaveCount(0);

  await gotoAppRoute(page, '#/exercises');
  await button('Modal preview study').click();
  await button('Edit').click();
  await button('Update from source').click();

  const dialog = page.getByRole('dialog', { name: 'Update from source' });
  await expect(dialog).toBeVisible();
  const modalSheet = dialog.locator('[data-tab-scroll-viewport="true"]').first();
  await expect(modalSheet).toHaveAttribute('data-contained', 'true');
  const fitsModal = await modalSheet.evaluate(el => {
    const dialogEl = el.closest('dialog')!;
    const sheetRect = el.getBoundingClientRect();
    const dialogRect = dialogEl.getBoundingClientRect();
    return sheetRect.height > 0 && sheetRect.bottom <= dialogRect.bottom + 2;
  });
  expect(fitsModal).toBe(true);

  // Activate loop handles inside the modal, press Escape once: clears loop, keeps modal open.
  const modalLoopBtn = dialog.getByRole('button', { name: /Loop/i });
  await modalLoopBtn.click();
  await modalLoopBtn.click();
  const handle = dialog.locator('[data-loop-handle="start"]');
  await handle.press('ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', '1');
  await modalLoopBtn.press('Escape');
  await expect(handle).toHaveAttribute('aria-valuenow', '0');
  await expect(dialog.getByRole('button', { name: 'Clear selection' })).toHaveCount(0);
  await expect(dialog).toBeVisible();

  // Second Escape closes the modal cleanly.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  errors.assertClean();
});

for (const theme of ['dark', 'light'] as const) {
  test(`UX, design, and WCAG 2.1 AA accessibility audit (${theme}, desktop)`, async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width: 1280, height: 820 });
    await initTheme(page, theme);
    await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');
    await expect(page.locator('[data-tab-zoom-control="true"]').first()).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow, `Desktop ${theme} horizontal overflow`).toBe(false);

    const axe = await new AxeBuilder({ page })
      .include('#main-content')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations, `Desktop ${theme} WCAG violations`).toEqual([]);

    errors.assertClean();
  });
}

test.describe('mobile portrait UX, compact zoom footprint, drawer clearance & WCAG AA', () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });

  for (const theme of ['dark', 'light'] as const) {
    test(`keeps mobile zoom control compact, keeps drawer clear of fixed bottom nav, and passes WCAG AA (${theme})`, async ({ page }) => {
      const errors = attachErrorWatchers(page);
      await initTheme(page, theme);
      await gotoAppRoute(page, '#/exercises?tab=study-guitar-meshuggah');

      // Compact mobile zoom capsule sits cleanly in score header without bloating space.
      const zoomCapsule = page.locator('[data-tab-zoom-control="true"]').first();
      await expect(zoomCapsule).toBeVisible();
      const zoomBox = await zoomCapsule.boundingBox();
      expect(zoomBox!.width).toBeLessThanOrEqual(120);
      expect(zoomBox!.height).toBeLessThanOrEqual(38);

      // Zero page horizontal overflow on 393px phone while collapsed.
      const overflowCollapsed = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflowCollapsed).toBe(false);

      // Open mobile Controls drawer at scrollY = 0 and verify Count-In & last control stay strictly above fixed mobile nav.
      const controlsBtn = page.getByRole('button', { name: 'Controls', exact: true });
      await expect(controlsBtn).toHaveAttribute('aria-expanded', 'false');
      await controlsBtn.tap();
      await expect(page.getByRole('button', { name: 'Hide', exact: true })).toHaveAttribute('aria-expanded', 'true');
      const drawer = page.locator('[data-study-controls-drawer="true"]');
      await expect(drawer).toBeVisible();

      // Count-In toggle is accessible inside the unified mobile Controls drawer with a >=44px touch target.
      const mobileCountInBtn = page.getByRole('button', { name: /Count-In/i });
      await expect(mobileCountInBtn).toBeVisible();
      await expect(mobileCountInBtn).toHaveAttribute('aria-pressed', 'true');
      const countInRect = await mobileCountInBtn.boundingBox();
      expect(countInRect!.height).toBeGreaterThanOrEqual(44);
      await mobileCountInBtn.tap();
      await expect(mobileCountInBtn).toHaveAttribute('aria-pressed', 'false');
      await mobileCountInBtn.tap();
      await expect(mobileCountInBtn).toHaveAttribute('aria-pressed', 'true');

      // Zero page horizontal overflow on 393px phone with drawer expanded.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow).toBe(false);

      const clearanceOk = await page.evaluate(() => {
        const nav = document.querySelector('nav[data-mobile-nav="true"]');
        const drawerEl = document.querySelector('[data-study-controls-drawer="true"]') as HTMLElement | null;
        if (!nav || !drawerEl) return false;
        drawerEl.scrollTop = drawerEl.scrollHeight;
        const navRect = nav.getBoundingClientRect();
        const buttons = drawerEl.querySelectorAll<HTMLElement>('button, input, select');
        const last = buttons[buttons.length - 1];
        if (!last) return true;
        const lastRect = last.getBoundingClientRect();
        const cx = lastRect.left + lastRect.width / 2;
        const cy = lastRect.top + lastRect.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        return lastRect.bottom <= navRect.top + 1 && Boolean(hit && (hit === last || last.contains(hit)));
      });
      expect(clearanceOk).toBe(true);

      // WCAG 2.1 AA audit on mobile portrait.
      const axe = await new AxeBuilder({ page })
        .include('#main-content')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations, `Mobile ${theme} WCAG violations`).toEqual([]);

      errors.assertClean();
    });
  }
});

test('offset excerpt study (Bars 57–72) renders matching bar counter and loop numbering', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await page.setViewportSize({ width: 1280, height: 860 });
  await openSeededStudy(page, makeOffsetExcerptStudy());

  await expect(page.getByText('Bar 57 / 72')).toBeVisible();
  await expect(page.getByText('Bar 57 / 16')).toHaveCount(0);

  // Drag a loop across Bar 57 step 1 through Bar 72 step 15
  const startLane = page.locator('[data-measure-bar="0"] [data-col-step="0"]');
  const endLane = page.locator('[data-measure-bar="15"] [data-col-step="14"]');
  await startLane.dragTo(endLane);

  await expect(page.getByText('Loop 57.1 – 72.15')).toBeVisible();
  await expect(page.locator('[data-loop-handle="start"]')).toHaveAttribute(
    'aria-valuetext',
    'Bar 57, step 1',
  );
  await expect(page.locator('[data-loop-handle="end"]')).toHaveAttribute(
    'aria-valuetext',
    'Bar 72, step 15',
  );

  // Seek to Bar 72 beat 1 inside the active loop: transport must show Bar 72 / 72 (never Bar 72 / 16)
  await page.locator('[data-measure-bar="15"] [data-col-step="0"]').click();
  await expect(page.getByText('Bar 72 / 72')).toBeVisible();
  await expect(page.getByText('Bar 72 / 16')).toHaveCount(0);

  // Play and stop cleanly without any invalid Bar X / 16 readout
  const toolbar = page.getByRole('toolbar', { name: 'Tab player controls' });
  await toolbar.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(page.getByText(/Bar \d+ \/ 16/)).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByText('Bar 57 / 72')).toBeVisible();

  errors.assertClean();
});
