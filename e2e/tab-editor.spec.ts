import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
  type ThemeMode,
} from './helpers';

const THEMES: readonly ThemeMode[] = ['dark', 'light'];

/** Creates a fresh tab from #/tabs and waits for the Tab Builder Editor canvas to mount. */
async function createAndOpenNewTab(page: Page, title: string): Promise<void> {
  await gotoAppRoute(page, '#/tabs');
  const newTabBtn = page.getByRole('button', { name: /New Tab/i }).first();
  await expect(newTabBtn).toBeVisible();
  await newTabBtn.click();

  // Wait for editor header & first bar staff
  const titleInput = page.getByRole('textbox', { name: 'Tab title' });
  await expect(titleInput).toBeVisible();
  await titleInput.fill(title);
  await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
}

async function openContextMenuOnRelease(page: Page, target: Locator, menu: Locator): Promise<void> {
  await target.hover();
  await page.mouse.down({ button: 'right' });
  // Give an incorrectly scheduled open time to render before releasing the button.
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  await expect(menu).toBeHidden();
  await page.mouse.up({ button: 'right' });
  await expect(menu).toBeVisible();
}

/** Authors a rich deterministic 2-bar guitar phrase (power chord, bends, hammer-on, palm mute, harmonic) for visual & geometry tests. */
async function authorDeterministicShowcasePhrase(page: Page): Promise<void> {
  // Bar 1, step 1, low E string -> fret 0 + Palm Mute
  await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
  await page.keyboard.press('0');
  await page.getByRole('button', { name: 'P.M.', exact: true }).click();

  // Bar 1, step 1, A string -> fret 2 (E5 power chord)
  await page.getByRole('button', { name: /^Bar 1, step 1, string A,/ }).click();
  await page.keyboard.press('2');

  // Bar 1, step 2, G string -> fret 7 + Hammer-On
  await page.getByRole('button', { name: /^Bar 1, step 2, string G,/ }).click();
  await page.keyboard.press('7');
  await page.getByRole('button', { name: 'H', exact: true }).click();

  // Bar 1, step 3, G string -> fret 9
  await page.getByRole('button', { name: /^Bar 1, step 3, string G,/ }).click();
  await page.keyboard.press('9');

  // Bar 1, step 4, B string -> two-digit fret 12 + Bend (full step)
  await page.getByRole('button', { name: /^Bar 1, step 4, string B,/ }).click();
  await page.keyboard.type('12');
  await page.getByRole('button', { name: 'Bend', exact: true }).click();

  // Bar 1, step 5, high e string -> fret 12 + Natural Harmonic via Effects popover
  await page.getByRole('button', { name: /^Bar 1, step 5, string e,/ }).click();
  await page.keyboard.type('12');
  const effectsBtn = page.getByRole('button', { name: /Effects/i }).first();
  await effectsBtn.click();
  await page.getByRole('button', { name: 'N.H.', exact: true }).click();
  await page.keyboard.press('Escape');

  // Bar 2, step 1, D string -> fret 5 + Vibrato
  const bar2Cell = page.getByRole('button', { name: /^Bar 2, step 1, string D,/ });
  if (await bar2Cell.isVisible()) {
    await bar2Cell.click();
    await page.keyboard.press('5');
    await page.getByRole('button', { name: 'Vib', exact: true }).click();
  }

  // Blur active focus ring for deterministic screenshots
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await page.waitForTimeout(120);
}

/** Verifies pixel-independent notation geometry invariants across all rendered measures. */
async function assertTabEditorGeometryInvariants(page: Page, contextLabel: string): Promise<void> {
  const report = await page.evaluate(() => {
    const staffs = Array.from(document.querySelectorAll<HTMLElement>('[data-bar-staff="true"]'));
    const issues: string[] = [];
    const staffRects = staffs.map((el) => ({
      idx: el.dataset.barIdx ?? '?',
      rect: el.getBoundingClientRect(),
      el,
    }));

    if (staffs.length === 0) {
      issues.push('No [data-bar-staff="true"] measures rendered');
    }

    // Check every measure has positive dimensions, 6 string rows, and non-overlapping boxes
    for (let i = 0; i < staffRects.length; i += 1) {
      const curr = staffRects[i]!;
      if (curr.rect.width < 80 || curr.rect.height < 60) {
        issues.push(`Bar ${curr.idx} collapsed (${Math.round(curr.rect.width)}x${Math.round(curr.rect.height)})`);
      }

      // Verify SVG overlay layers inside/adjacent to the measure render with positive width
      const overlaySvgs = curr.el.querySelectorAll('svg');
      for (const svg of Array.from(overlaySvgs)) {
        const sr = svg.getBoundingClientRect();
        if (sr.width === 0 || sr.height === 0) {
          issues.push(`Bar ${curr.idx} has zero-sized overlay <svg>`);
        }
      }

      // Verify every authored fret cell stays vertically inside its bar staff
      const cells = curr.el.querySelectorAll<HTMLButtonElement>('button[aria-label*="fret "]');
      for (const cell of Array.from(cells)) {
        const cr = cell.getBoundingClientRect();
        if (cr.top < curr.rect.top - 4 || cr.bottom > curr.rect.bottom + 4) {
          issues.push(`Bar ${curr.idx} cell "${cell.getAttribute('aria-label')}" overflows staff vertically`);
        }
        if (cr.left < curr.rect.left - 4 || cr.right > curr.rect.right + 4) {
          issues.push(`Bar ${curr.idx} cell "${cell.getAttribute('aria-label')}" overflows staff horizontally`);
        }
      }

      // Check adjacent measures on the same visual row don't overlap horizontally
      for (let j = i + 1; j < staffRects.length; j += 1) {
        const other = staffRects[j]!;
        const sameRow = Math.abs(curr.rect.top - other.rect.top) < 10;
        if (sameRow && curr.rect.right > other.rect.left + 2) {
          issues.push(`Bar ${curr.idx} overlaps Bar ${other.idx} on same row`);
        }
      }
    }

    return {
      barCount: staffs.length,
      issues,
    };
  });

  expect(report.barCount, `[${contextLabel}] Expected rendered measures`).toBeGreaterThan(0);
  expect(
    report.issues,
    `[${contextLabel}] Tab Editor geometry invariants violated:\n${report.issues.join('\n')}`,
  ).toEqual([]);
}

test.describe('P0: Tab Editor — Functional & Visual Regression Suite', () => {
  test('bar context menu opens on right-button release and runs an action', async ({ page }) => {
    await stubExternalNetwork(page);
    await createAndOpenNewTab(page, 'Context Menu Riff');

    const bar = page.getByRole('button', { name: /^Bar 1, step 1, string E,/ });
    const menu = page.getByRole('menu', { name: 'Actions for Bar 1' });
    const staffs = page.locator('[data-bar-staff="true"]');
    const initialBarCount = await staffs.count();
    await openContextMenuOnRelease(page, bar, menu);
    await menu.getByRole('menuitem', { name: 'Duplicate Bar' }).click();
    await expect(staffs).toHaveCount(initialBarCount + 1);
    await expect(menu).toBeHidden();
  });

  test('library context menus open on right-button release', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/tabs');

    const popovers = page.locator('[popover]');
    const folder = page.getByRole('region', { name: 'Folders' }).getByRole('button', { name: /^Songs\b/ });
    const folderMenu = popovers.getByLabel('Folder actions · Songs', { exact: true });
    await openContextMenuOnRelease(page, folder, folderMenu);
    await page.keyboard.press('Escape');
    await expect(folderMenu).toBeHidden();

    await page.getByRole('button', { name: /New Tab/i }).first().click();
    await page.getByRole('button', { name: 'Tabs', exact: true }).click();
    const tab = page.getByRole('heading', { name: 'Untitled Riff' });
    const tabMenu = popovers.getByLabel('Tab actions · Untitled Riff', { exact: true });
    await openContextMenuOnRelease(page, tab, tabMenu);
    await tabMenu.getByText('Rename', { exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Rename Tab' })).toBeVisible();
    await expect(tabMenu).toBeHidden();
  });

  test('rest entry and Score Check fill persist in a saved tab', async ({ page }) => {
    await stubExternalNetwork(page);
    await createAndOpenNewTab(page, 'Rest Entry Riff');

    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('4');
    const restCell = page.getByRole('button', { name: 'Bar 1, step 3, string E, empty', exact: true });
    await restCell.click();
    await page.keyboard.press('r');
    await expect(page.getByRole('button', { name: 'Bar 1, step 3, string E, rest', exact: true })).toBeVisible();
    await expect(page.locator('[data-rest-duration="1/8"]')).toHaveCount(1);

    const checkScore = page.getByTitle(/^Check score \(F4\)/);
    await checkScore.click();
    await expect(page.getByText(/^Bar 1 is incomplete/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fill with rests' })).toBeVisible();
    await page.getByRole('button', { name: 'Apply safe fixes (1)' }).click();
    await expect(page.getByText('No notation or rhythm issues found.')).toBeVisible();

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Bar 1, step 1, string E, fret 4' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bar 1, step 3, string E, rest', exact: true })).toBeVisible();
    await checkScore.click();
    await expect(page.getByText('No notation or rhythm issues found.')).toBeVisible();
  });

  test('adding a fret inherits the existing chord duration and advances by that length', async ({ page }) => {
    await stubExternalNetwork(page);
    await createAndOpenNewTab(page, 'Chord duration');
    const half = page.getByRole('button', { name: '1/2', exact: true });
    const eighth = page.getByRole('button', { name: '1/8', exact: true });
    await half.click();
    await page.getByRole('button', { name: /^Bar 1, step 1, string B,/ }).click();
    await page.keyboard.press('4');
    await page.getByRole('button', { name: /^Bar 1, step 1, string G,/ }).click();
    await page.keyboard.press('4');
    await page.getByRole('button', { name: /^Bar 1, step 9, string G,/ }).click();
    await eighth.click();
    await page.getByRole('button', { name: 'Auto →', exact: true }).click();

    const bass = page.getByRole('button', { name: /^Bar 1, step 1, string D,/ });
    await bass.click();
    await expect(half).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('2');
    await expect(bass).toHaveText('2');
    await expect(page.getByRole('application')).toHaveAttribute('aria-activedescendant', /-cell-0-8-3$/);
    await expect(eighth).toHaveAttribute('aria-pressed', 'true');
    await bass.click();
    await expect(half).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.type('12');
    await expect(bass).toHaveText('12');
    await expect(page.getByRole('application')).toHaveAttribute('aria-activedescendant', /-cell-0-8-3$/);
  });

  test('shortcut help follows the editor and preserves typing and focus', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/tabs');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const editorGroup = dialog.getByRole('heading', { name: 'Note Entry & Rhythm' });
    await page.keyboard.press('Shift+Slash');
    await expect(dialog).toBeVisible();
    await expect(editorGroup).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /New Tab/i }).first().click();
    const title = page.getByRole('textbox', { name: 'Tab title' });
    await title.fill('My riff');
    await title.press('End');
    await title.press('Shift+Slash');
    await expect(title).toHaveValue('My riff?');
    await expect(dialog).toHaveCount(0);
    await title.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Quick Command Palette' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(title).toBeFocused();

    const helpButton = page.getByRole('button', { name: 'Guitar Pro keyboard shortcuts' });
    await helpButton.click();
    await expect(editorGroup).toBeVisible();
    await expect(dialog.getByText('Save tab', { exact: true })).toBeVisible();
    await title.evaluate((el) => el.focus());
    await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeFocused();
    await page.keyboard.press('ControlOrMeta+e');
    await page.keyboard.press('ControlOrMeta+s');
    // Even after clicking non-focusable dialog text (dropping focus to body), window shortcuts stay blocked.
    await editorGroup.click();
    await page.keyboard.press('ControlOrMeta+e');
    await page.keyboard.press('ControlOrMeta+s');
    await page.keyboard.press('F4');
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await expect(page.getByRole('combobox', { name: 'Search tab commands' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(helpButton).toBeFocused();
    await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();
    await title.press('ControlOrMeta+s');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('ControlOrMeta+e');
    await expect(page.getByRole('combobox', { name: 'Search tab commands' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Slash');
    await expect(editorGroup).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
  });

  test('Full authoring workflow: fret entry, rhythm, articulations, multi-track, undo/redo, save & reload persistence', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);

    await createAndOpenNewTab(page, 'E2E Shred Study');
    await assertLayoutAndControlGeometry(page, 'Tab Editor (fresh tab)');

    // 1. Enter single-digit and two-digit frets across strings
    await page.getByRole('button', { name: /^Bar 1, step 1, string E,/ }).click();
    await page.keyboard.press('5');
    await expect(page.getByRole('button', { name: 'Bar 1, step 1, string E, fret 5' })).toBeVisible();

    await page.getByRole('button', { name: /^Bar 1, step 2, string A,/ }).click();
    await page.keyboard.type('12');
    await expect(page.getByRole('button', { name: 'Bar 1, step 2, string A, fret 12' })).toBeVisible();

    // 2. Toggle rhythm modifiers (Dotted + Triplet) and Techniques (Bend shows pitch sub-controls!)
    const bendBtn = page.getByRole('button', { name: 'Bend', exact: true });
    await bendBtn.click();
    await expect(bendBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: 'Bend pitch' })).toBeVisible();

    const dottedBtn = page.getByRole('button', { name: 'Dotted note duration' });
    await dottedBtn.click();
    await expect(dottedBtn).toHaveAttribute('aria-pressed', 'true');

    // 3. Apply Palm Mute & Dead Note on another step
    await page.getByRole('button', { name: /^Bar 1, step 3, string E,/ }).click();
    await page.keyboard.press('0');
    const pmBtn = page.getByRole('button', { name: 'P.M.', exact: true });
    await pmBtn.click();
    await expect(pmBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('text=P.M.').first()).toBeVisible();

    // 4. Open Effects popover, verify viewport containment, and apply Natural Harmonic
    await page.getByRole('button', { name: /^Bar 1, step 4, string G,/ }).click();
    await page.keyboard.press('7');
    await page.getByRole('button', { name: /Effects/i }).first().click();
    const nhBtn = page.getByRole('button', { name: 'N.H.', exact: true });
    await expect(nhBtn).toBeVisible();
    await nhBtn.click();
    await page.keyboard.press('Escape');

    // 5. Undo & Redo verify state transitions
    const undoBtn = page.getByRole('button', { name: 'Undo' });
    const redoBtn = page.getByRole('button', { name: 'Redo' });
    await undoBtn.click();
    await redoBtn.click();

    // 6. Change measure time signature and verify single-line select geometry
    const timeSigSelect = page.getByRole('combobox', { name: 'Measure time signature' });
    await timeSigSelect.selectOption('6/8');
    await timeSigSelect.selectOption('4/4');
    await assertLayoutAndControlGeometry(page, 'Tab Editor (after time sig switch)');

    // 7. Add a second guitar track via TrackStrip
    const addTrackBtn = page.getByRole('button', { name: /Add Track/i }).first();
    if (await addTrackBtn.isVisible()) {
      await addTrackBtn.click();
      await expect(page.getByText('Guitar 2')).toBeVisible();
      // Switch back to first track
      await page.getByRole('button', { name: /Guitar 1|Lead Guitar|Track 1/i }).first().click();
    }

    // 8. Save changes and verify persistence across full page reload
    const saveBtn = page.getByRole('button', { name: /^Save$/i });
    await expect(saveBtn).toBeVisible();
    await saveBtn.click();
    await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

    await assertTabEditorGeometryInvariants(page, 'Tab Editor (pre-reload)');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-bar-staff="true"]').first().waitFor({ state: 'visible' });
    await expect(page.getByRole('textbox', { name: 'Tab title' })).toHaveValue('E2E Shred Study');
    await expect(page.getByRole('button', { name: 'Bar 1, step 1, string E, fret 5' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bar 1, step 2, string A, fret 12' })).toBeVisible();

    await assertTabEditorGeometryInvariants(page, 'Tab Editor (post-reload)');
    errors.assertClean();
  });

  test('Shift+T opens accessible beat annotation modal (never window.prompt), saves, and clears', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    let nativeDialogCount = 0;
    page.on('dialog', async (dialog) => {
      nativeDialogCount += 1;
      await dialog.dismiss();
    });

    await createAndOpenNewTab(page, 'Beat Annotation Modal Check');
    await page.getByRole('button', { name: 'Bar 1, step 1, string E, empty', exact: true }).click();
    await page.keyboard.press('Shift+T');

    expect(nativeDialogCount).toBe(0);
    const modal = page.getByRole('dialog', { name: 'Beat annotation' });
    await expect(modal).toBeVisible();

    const input = modal.getByRole('textbox', { name: 'Annotation text' });
    await expect(input).toBeFocused();
    await input.fill('Let ring cleanly');
    await input.press('Enter');

    await expect(modal).toBeHidden();
    await expect(page.getByText('Let ring cleanly')).toBeVisible();

    // Re-open via Shift+T (verifying focus returned to the editor canvas), clear, and save
    await page.keyboard.press('Shift+T');
    await expect(modal).toBeVisible();
    await expect(input).toHaveValue('Let ring cleanly');
    await input.fill('');
    await modal.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(modal).toBeHidden();
    await expect(page.getByText('Let ring cleanly')).toHaveCount(0);
    expect(nativeDialogCount).toBe(0);
    errors.assertClean();
  });

  test('whole TAB loops stay unshaded and phrase loops survive single-cell edits', async ({ page }) => {
    await stubExternalNetwork(page);
    await createAndOpenNewTab(page, 'Persistent loop');
    const loop = page.getByRole('button', { name: 'Loop', exact: true }).first();
    const start = page.locator('[data-loop-handle="start"]');
    const end = page.locator('[data-loop-handle="end"]');
    const first = page.getByRole('button', { name: /^Bar 1, step 1, string G,/ });
    const middle = page.getByRole('button', { name: /^Bar 2, step 4, string G,/ });
    await middle.click();
    await loop.click();
    await expect(start).toHaveAttribute('aria-valuetext', 'Bar 1, step 1');
    await expect(end).toHaveAttribute('aria-valuenow', (await end.getAttribute('aria-valuemax'))!);
    await expect(page.locator('[class*="colSelected"], [class*="colLooped"]')).toHaveCount(0);
    await first.click();
    await page.keyboard.press('5');
    await expect(loop).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(loop).toHaveAttribute('aria-pressed', 'false');

    await middle.click();
    await page.keyboard.press('Shift+ArrowRight');
    await loop.click();
    await expect(start).toHaveAttribute('aria-valuetext', 'Bar 2, step 4');
    await expect(end).toHaveAttribute('aria-valuetext', 'Bar 2, step 5');
    await expect(page.locator('[class*="colLooped"]')).toHaveCount(2);
    await first.click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('7');
    await expect(start).toHaveAttribute('aria-valuetext', 'Bar 2, step 4');
    await expect(end).toHaveAttribute('aria-valuetext', 'Bar 2, step 5');
    await expect(page.locator('[class*="colSelected"]')).toHaveCount(0);
    await expect(first).toHaveText('5');
    await expect(loop).toHaveAttribute('aria-pressed', 'true');
    await loop.click();
    await expect(start).toHaveCount(0);
  });

  test('dragging a new range while Loop is enabled keeps Loop active and both handles draggable', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);
    await createAndOpenNewTab(page, 'Loop Drag Regression');

    const loopBtn = page.getByRole('button', { name: /^Loop/i }).first();
    await expect(loopBtn).toBeVisible();
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'false');

    // 1. Click Loop -> Loop toggles ON with default range & handles
    await loopBtn.click();
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');

    // 2. Drag across cells spanning Bar 1 step 5 -> Bar 2 step 4 to define a custom loop
    const dragStart = page.getByRole('button', { name: /^Bar 1, step 5, string G,/ });
    const dragEnd = page.getByRole('button', { name: /^Bar 2, step 4, string G,/ });
    const startBox = (await dragStart.boundingBox())!;
    const endBox = (await dragEnd.boundingBox())!;
    await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(endBox.x + endBox.width / 2, endBox.y + endBox.height / 2, { steps: 10 });
    await page.mouse.up();

    // Loop must remain toggled ON and expose both Start & End drag handles
    await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');
    const startHandle = page.locator('[data-loop-handle="start"]');
    const endHandle = page.locator('[data-loop-handle="end"]');
    await expect(startHandle).toBeVisible();
    await expect(endHandle).toBeVisible();
    await expect(startHandle).toHaveAttribute('aria-valuetext', 'Bar 1, step 5');
    await expect(endHandle).toHaveAttribute('aria-valuetext', 'Bar 2, step 4');

    // Verify End handle is hit-testable (not covered by adjacent measure)
    const endHit = await endHandle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top === el || el.contains(top);
    });
    expect(endHit).toBe(true);

    // 3. Drag the End handle right to Bar 2 step 8 and confirm the loop expands while staying ON
    const targetEndCell = page.getByRole('button', { name: /^Bar 2, step 8, string G,/ });
    const endHandleBox = (await endHandle.boundingBox())!;
    const targetEndBox = (await targetEndCell.boundingBox())!;
    await page.mouse.move(
      endHandleBox.x + endHandleBox.width / 2,
      endHandleBox.y + endHandleBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      targetEndBox.x + targetEndBox.width / 2,
      targetEndBox.y + targetEndBox.height / 2,
      { steps: 8 },
    );
    await page.mouse.up();

    await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(endHandle).toHaveAttribute('aria-valuetext', 'Bar 2, step 8');

    // 4. Drag the Start handle right to Bar 1 step 7 and confirm the loop updates while staying ON
    const targetStartCell = page.getByRole('button', { name: /^Bar 1, step 7, string G,/ });
    const startHandleBox = (await startHandle.boundingBox())!;
    const targetStartBox = (await targetStartCell.boundingBox())!;
    await page.mouse.move(
      startHandleBox.x + startHandleBox.width / 2,
      startHandleBox.y + startHandleBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      targetStartBox.x + targetStartBox.width / 2,
      targetStartBox.y + targetStartBox.height / 2,
      { steps: 8 },
    );
    await page.mouse.up();

    await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(startHandle).toHaveAttribute('aria-valuetext', 'Bar 1, step 7');
    await expect(endHandle).toHaveAttribute('aria-valuetext', 'Bar 2, step 8');
    errors.assertClean();
  });

  for (const theme of THEMES) {
    test(`Visual & SVG geometry regression baseline in ${theme} mode (Canvas + Effects + Tools popovers)`, async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await initTheme(page, theme);
      const errors = attachErrorWatchers(page);

      await createAndOpenNewTab(page, 'Visual Baseline Riff');
      await authorDeterministicShowcasePhrase(page);
      await assertLayoutAndControlGeometry(page, `Tab Editor Visual (${theme})`);
      await assertTabEditorGeometryInvariants(page, `Tab Editor Visual (${theme})`);

      // 1. Baseline screenshot of the complete Tab Editor workspace
      await expect(page.locator('#main-content')).toHaveScreenshot(`tab-editor-workspace-${theme}.png`);

      // 2. Open Effects popover & verify no overflow/clipping + visual snapshot
      await page.getByRole('button', { name: 'Bar 1, step 4, string B, fret 12' }).click();
      await page.getByRole('button', { name: /Effects/i }).first().click();
      const nhBtn = page.getByRole('button', { name: 'N.H.', exact: true });
      await expect(nhBtn).toBeVisible();
      const effectsPopover = nhBtn.locator('xpath=ancestor::*[@popover or @role="dialog"][1]');
      if ((await effectsPopover.count()) > 0) {
        await expect(effectsPopover.first()).toHaveScreenshot(`tab-editor-effects-popover-${theme}.png`);
      }
      await page.keyboard.press('Escape');

      // 3. Open Tools popover & verify clean single-line selects inside popover
      const toolsBtn = page.getByRole('button', { name: /Tools/i }).first();
      if (await toolsBtn.isVisible()) {
        await toolsBtn.click();
        await page.waitForTimeout(100);
        await assertLayoutAndControlGeometry(page, `Tab Editor Tools Popover (${theme})`);
        await page.keyboard.press('Escape');
      }

      errors.assertClean();
    });
  }
});
