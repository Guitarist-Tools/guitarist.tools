import { expect, test } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import {
  attachErrorWatchers,
  gotoAppRoute,
  stubExternalNetwork,
} from './helpers';

test.describe('Batch 3 UX & State Consistency Audits', () => {
  test('Settings scrollspy highlights Data at bottom under ?previewUpdate=99.0.0 banner', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings', 'previewUpdate=99.0.0');
    const banner = page.locator('[data-update-banner="true"]');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('v99.0.0');

    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    const current = nav.locator('[aria-current="location"]');
    await expect(current).toHaveAccessibleName('General');

    await page.evaluate(() =>
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
    );
    await expect(current).toHaveAccessibleName('Data');

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await expect(current).toHaveAccessibleName('General');
    errors.assertClean();
  });

  test('Tab Builder track switch stays clean while dirty edits guard page.goBack() and Keep Editing preserves edits', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();

    const titleInput = page.getByRole('textbox', { name: 'Tab title' });
    await expect(titleInput).toBeVisible();
    await titleInput.fill('Multi-Track Guard Check');
    await page.getByRole('button', { name: 'Add Track', exact: true }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    const trackButtons = page
      .getByRole('region', { name: 'Song tracks' })
      .locator('button[title*="Click to edit track"]');
    await expect(trackButtons).toHaveCount(2);
    await trackButtons.nth(0).click();
    await expect(trackButtons.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(page.getByText('Unsaved', { exact: true })).toHaveCount(0);

    // TabReader -> switch Part -> Edit tab preserves the selected track cleanly
    await page.getByRole('button', { name: 'Reading view', exact: true }).click();
    await expect(page).toHaveURL(/&view=read$/);
    const partSelect = page.getByRole('combobox', { name: 'Part', exact: true });
    const partValues = await partSelect
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
    await partSelect.selectOption(partValues[1]!);
    await page.getByRole('button', { name: 'Edit tab', exact: true }).click();
    await expect(page).toHaveURL(/#\/tabs\?tab=[^&]+$/);
    await expect(trackButtons.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    // Clean route exit proceeds without prompting.
    const sidebar = page.getByRole('complementary', { name: 'Studio navigation' });
    await sidebar.getByRole('link', { name: 'Today', exact: true }).click();
    await expect(page).toHaveURL(/\/app\.html#\/$/);

    await page.goBack();
    await expect(page).toHaveURL(/#\/tabs\?tab=/);
    await expect(titleInput).toHaveValue('Multi-Track Guard Check');
    await trackButtons.nth(0).click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    // Editing tab title marks dirty; browser Forward prompts and preserves full history on Keep Editing.
    await titleInput.fill('Multi-Track Guard Forward');
    await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();
    const guardDialog = page.getByRole('dialog');

    await page.goForward();
    await expect(guardDialog).toContainText('Unsaved tab changes');
    await guardDialog.getByRole('button', { name: 'Keep Editing', exact: true }).click();
    await expect(guardDialog).toBeHidden();
    await expect(page).toHaveURL(/#\/tabs\?tab=/);
    await expect(titleInput).toHaveValue('Multi-Track Guard Forward');

    await page.goForward();
    await expect(guardDialog).toContainText('Unsaved tab changes');
    await guardDialog.getByRole('button', { name: 'Discard Changes', exact: true }).click();
    await expect(page).toHaveURL(/\/app\.html#\/$/);

    // Returning Back from Today stays on the tab with the saved title intact, then Keep Editing + Save & Leave on goBack().
    await page.goBack();
    await expect(page).toHaveURL(/#\/tabs\?tab=/);
    await expect(titleInput).toHaveValue('Multi-Track Guard Check');

    await titleInput.fill('Multi-Track Guard Edited');
    await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();

    await page.goBack();
    await expect(guardDialog).toContainText('Unsaved tab changes');
    await guardDialog.getByRole('button', { name: 'Keep Editing', exact: true }).click();
    await expect(guardDialog).toBeHidden();
    await expect(page).toHaveURL(/#\/tabs\?tab=[^&]+$/);
    await expect(titleInput).toHaveValue('Multi-Track Guard Edited');

    // Multi-step history.go(-3) jumps back to #/tabs library and Save & Leave commits edits before leaving.
    await page.evaluate(() => window.history.go(-3));
    await expect(guardDialog).toContainText('Unsaved tab changes');
    await guardDialog.getByRole('button', { name: 'Save & Leave', exact: true }).click();
    await expect(page).toHaveURL(/#\/tabs$/);
    await expect(page.getByRole('heading', { level: 3, name: 'Multi-Track Guard Edited' })).toBeVisible();

    errors.assertClean();
  });

  test('StudyEditor UploadTabModal AI settings link routes through dirty guard when study is modified', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/exercises?edit=new');
    await page.getByLabel('Exercise title').fill('Dirty Study Upload');
    await page.getByRole('button', { name: 'Tabs', exact: true }).click();
    await page.getByRole('button', { name: 'Import Tab', exact: true }).click();

    const uploadDialog = page.locator('dialog[open]').filter({ hasText: 'Import Tab' }).first();
    await expect(uploadDialog).toBeVisible();
    await uploadDialog.getByRole('link', { name: /AI tab import/i }).click();

    const guardDialog = page.locator('dialog[open]').filter({ hasText: 'Unsaved exercise changes' });
    await expect(guardDialog).toBeVisible();
    await guardDialog.getByRole('button', { name: 'Keep Editing', exact: true }).click();
    await expect(guardDialog).toBeHidden();
    await expect(page).toHaveURL(/#\/exercises\?edit=new$/);
    await expect(page.getByLabel('Exercise title')).toHaveValue('Dirty Study Upload');

    errors.assertClean();
  });

  test('Rig Builder unsaved rename prompts before preset switch and sidebar navigation while clean switch stays seamless', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/rig-builder');
    const presetSelect = page.locator('label', { hasText: /Saved Rig Presets/i }).locator('select');
    const nameInput = page.locator('main input[type="text"]').first();
    const initialOption = await presetSelect.inputValue();
    const optionValues = await presetSelect.locator('option').evaluateAll((opts) =>
      opts.map((o) => (o as HTMLOptionElement).value),
    );
    const altOption = optionValues.find((v) => v !== initialOption)!;

    // Clean preset switch runs immediately with zero confirmation modal.
    await presetSelect.selectOption(altOption);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Unsaved rig name prompts when switching presets and when leaving the page.
    await nameInput.fill('Unsaved Arena Lead Draft');
    await presetSelect.selectOption(initialOption);
    const guardDialog = page.getByRole('dialog');
    await expect(guardDialog).toContainText('Unsaved rig changes');
    await guardDialog.getByRole('button', { name: 'Keep Editing', exact: true }).click();
    await expect(guardDialog).toBeHidden();
    await expect(nameInput).toHaveValue('Unsaved Arena Lead Draft');

    const sidebar = page.getByRole('complementary', { name: 'Studio navigation' });
    await sidebar.getByRole('link', { name: 'Tabs', exact: true }).click();
    await expect(guardDialog).toContainText('Unsaved rig changes');
    await guardDialog.getByRole('button', { name: 'Discard Changes', exact: true }).click();
    await expect(page).toHaveURL(/#\/tabs$/);

    errors.assertClean();
  });

  test('Bass Left-Handed mode renders bass-berklee nut on the right and mirrors x(fret 1) > x(fret 5)', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Bass', exact: true }).click();
    await page.getByRole('switch', { name: /Left-handed fretboard/i }).click();
    await expect(page.getByRole('switch', { name: /Left-handed fretboard/i })).toBeChecked();

    await gotoAppRoute(page, '#/exercises?tab=bass-berklee');
    // Select F# Minor Pentatonic so minFret <= 2 (startFret=0) renders the nut and frets 1 & 5.
    await page.locator('label', { hasText: /^Root/ }).locator('select').selectOption('6');
    await page.locator('label', { hasText: /^Scale/ }).locator('select').selectOption('minor-pentatonic');

    const svg = page.locator('svg[data-left-handed="true"]');
    await expect(svg).toBeVisible();
    const nutBox = await svg.locator('[data-fretboard-nut="true"]').boundingBox();
    const fret1Box = await svg.locator('[data-fret-num="1"]').boundingBox();
    const fret5Box = await svg.locator('[data-fret-num="5"]').boundingBox();

    expect(nutBox).not.toBeNull();
    expect(fret1Box).not.toBeNull();
    expect(fret5Box).not.toBeNull();
    expect(nutBox!.x).toBeGreaterThan(fret1Box!.x);
    expect(fret1Box!.x).toBeGreaterThan(fret5Box!.x);

    errors.assertClean();
  });

  test('Workouts and BlockEditor BPM inputs accept typing "60" without clamping "6" to 300', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/workouts');
    const bpmInput = page.getByLabel(/^BPM · /).first();
    await bpmInput.click();
    await bpmInput.fill('');
    await bpmInput.pressSequentially('60');
    await expect(bpmInput).toHaveValue('60');
    await bpmInput.blur();
    await expect(bpmInput).toHaveValue('60');

    await page.getByRole('button', { name: /^Configure · / }).first().click();
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    const modalBpm = modal.getByLabel('Default tempo (BPM)');
    const initialModalBpm = await modalBpm.inputValue();
    await modalBpm.click();
    await modalBpm.fill('');
    await modalBpm.pressSequentially('99');
    await modalBpm.press('Escape');
    // Escape cancels active draft without closing BlockEditorModal or committing 99.
    await expect(modal).toBeVisible();
    await expect(modalBpm).toHaveValue(initialModalBpm);

    await modalBpm.click();
    await modalBpm.fill('');
    await modalBpm.pressSequentially('60');
    await modalBpm.press('Enter');
    await expect(modalBpm).toHaveValue('60');
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(modal).toBeHidden();
    await expect(bpmInput).toHaveValue('60');

    errors.assertClean();
  });

  test('Cross-instrument workouts, Advanced deep links, stale params, and external session exits behave cleanly', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    // 1. Create a Bass routine, switch to Guitar, and visit /workouts?id=<bass-id>
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Bass', exact: true }).click();
    await gotoAppRoute(page, '#/');
    await page.getByRole('button', { name: /Create Starter Bass Routine/i }).click();
    await page.getByRole('button', { name: /Edit in Builder/i }).click();
    await expect(page).toHaveURL(/#\/workouts\?id=/);
    const bassRoutineId = new URL(page.url()).hash.split('id=')[1]!;

    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Guitar', exact: true }).click();
    await gotoAppRoute(page, `#/workouts?id=${bassRoutineId}`);

    const wrongWorkspaceNotice = page
      .locator('[role="status"]')
      .filter({ hasText: 'Routine belongs to another workspace' });
    await expect(wrongWorkspaceNotice).toBeVisible();

    // Use Today / Run stay on a valid Guitar routine rather than dead-ending on session.notFound
    const runBtn = page.getByRole('button', { name: /^Run\b/ });
    await runBtn.click();
    await expect(page).toHaveURL(/#\/session\//);
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Practice session unavailable');

    await gotoAppRoute(page, `#/workouts?id=${bassRoutineId}`);
    await wrongWorkspaceNotice.getByRole('button', { name: 'Switch to Bass Workspace', exact: true }).click();
    await expect(page.getByLabel('Routine name')).toHaveValue('Bass Pocket & Fretboard Fundamentals');

    // Reset back to Guitar before checking Advanced Guitar links
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Guitar', exact: true }).click();
    await page.getByRole('radio', { name: 'Advanced', exact: true }).click();

    // 2. Advanced mode ?tab=bending & ?tab=caged-shapes surface actionable Classic switches
    await gotoAppRoute(page, '#/exercises?tab=bending');
    const classicNotice = page
      .locator('[role="status"]')
      .filter({ hasText: 'Classic mode exercise' });
    await expect(classicNotice).toBeVisible();
    await expect(classicNotice).toContainText('Bend Intonation');

    await gotoAppRoute(page, '#/exercises?tab=caged-shapes');
    await expect(classicNotice).toContainText('CAGED Shapes');
    await classicNotice.getByRole('button', { name: 'Switch to Classic Theory Mode', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('CAGED Shapes');

    // 3. Advanced mode /session/song/:songId/:part offers 1-click Classic switch instead of generic notFound
    await gotoAppRoute(page, '#/settings');
    await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
    await gotoAppRoute(page, '#/session/song/breaking-the-law/rhythm');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Classic mode song chart');
    await page.getByRole('button', { name: 'Switch to Classic Theory Mode', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Classic mode song chart');

    // 4. Stale /tabs?tab=missing and /chords?sequence=missing clean up query params
    await gotoAppRoute(page, '#/tabs?tab=missing-tab-id-xyz');
    await expect(page).toHaveURL(/\/app\.html#\/tabs$/);

    await gotoAppRoute(page, '#/chords?sequence=missing-sequence-id-xyz');
    await expect(page).toHaveURL(/\/app\.html#\/chords$/);

    // 5. External index.html -> app.html#/session/daily -> Exit lands on /app.html#/ (not index.html)
    await page.goto('/index.html', { waitUntil: 'domcontentloaded' });
    await gotoAppRoute(page, '#/session/daily');
    await page.getByRole('button', { name: 'Exit', exact: true }).click();
    await expect(page).toHaveURL(/\/app\.html#\/$/);

    // 6. Completing a block triggers session exit guard with Cancel, Discard & Exit, and Save & Exit
    await gotoAppRoute(page, '#/session/daily');
    await page.getByRole('button', { name: 'Done & Next', exact: true }).click();
    const sidebar = page.getByRole('complementary', { name: 'Studio navigation' });
    await sidebar.getByRole('link', { name: 'Exercises', exact: true }).click();
    const exitDialog = page.getByRole('dialog');
    await expect(exitDialog).toContainText('Exit practice session?');
    await expect(exitDialog).toContainText('1 /');
    await expect(exitDialog).toContainText('saved to your statistics');
    await expect(exitDialog.getByRole('button', { name: 'Discard & Exit', exact: true })).toBeVisible();
    await expect(exitDialog.getByRole('button', { name: 'Save & Exit', exact: true })).toBeVisible();
    await exitDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(exitDialog).toBeHidden();
    await expect(page).toHaveURL(/#\/session\/daily$/);

    // Browsing steps without practicing must not inflate the practiced block count
    const stepButtons = page.getByRole('navigation', { name: 'Workout exercises' }).getByRole('button');
    if ((await stepButtons.count()) >= 3) {
      await stepButtons.nth(2).click();
    }

    // Confirming Save & Exit saves the incomplete routine session into Statistics
    await sidebar.getByRole('link', { name: 'Statistics', exact: true }).click();
    await expect(exitDialog).toBeVisible();
    await expect(exitDialog).toContainText('1 /');
    await exitDialog.getByRole('button', { name: 'Save & Exit', exact: true }).click();
    await expect(page).toHaveURL(/#\/statistics$/);
    await expect(page.getByText(/Saved practice progress \(1\//i)).toBeVisible();
    await page.getByRole('tab', { name: /Activity Log/i }).click();
    await expect(page.getByRole('table')).toContainText('Routine');

    // 7. Discard & Exit skips saving a workout session record to Statistics
    const sessionsBeforeDiscard = await page.evaluate(() => {
      const raw = localStorage.getItem('guitarist_tools_v2_data');
      return raw ? (JSON.parse(raw).sessions?.length ?? 0) : 0;
    });
    await gotoAppRoute(page, '#/session/daily');
    await page.getByRole('button', { name: 'Done & Next', exact: true }).click();
    await page.getByRole('button', { name: 'Exit', exact: true }).click();
    await expect(exitDialog).toBeVisible();
    await exitDialog.getByRole('button', { name: 'Discard & Exit', exact: true }).click();
    await expect(page.getByText('Exited without saving session progress.')).toBeVisible();
    const sessionsAfterDiscard = await page.evaluate(() => {
      const raw = localStorage.getItem('guitarist_tools_v2_data');
      return raw ? (JSON.parse(raw).sessions?.length ?? 0) : 0;
    });
    expect(sessionsAfterDiscard).toBe(sessionsBeforeDiscard);

    // 8. Brief visit without completing a block or hitting meaningful threshold exits cleanly with no modal
    await gotoAppRoute(page, '#/session/daily');
    await page.getByRole('button', { name: 'Exit', exact: true }).click();
    await expect(exitDialog).toBeHidden();
    const sessionsAfterQuickExit = await page.evaluate(() => {
      const raw = localStorage.getItem('guitarist_tools_v2_data');
      return raw ? (JSON.parse(raw).sessions?.length ?? 0) : 0;
    });
    expect(sessionsAfterQuickExit).toBe(sessionsBeforeDiscard);

    errors.assertClean();
  });

  test.describe('Mobile web navigation & Statistics empty state consistency', () => {
    test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

    test('mobile web bottom bar routes to Web-capable pages and keeps Songs in Studio sheet with Desktop badge', async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/');
      const mobileNav = page.getByRole('navigation', { name: 'Mobile' });
      await expect(mobileNav).toBeVisible();
      await expect(mobileNav.getByRole('link', { name: 'Songs', exact: true })).toHaveCount(0);
      await expect(mobileNav.getByRole('link', { name: 'Tools', exact: true })).toBeVisible();

      await mobileNav.getByRole('link', { name: 'Tools', exact: true }).tap();
      await expect(page).toHaveURL(/#\/tools$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Studio Tools');

      await mobileNav.getByRole('button', { name: 'Studio', exact: true }).tap();
      const studioSheet = page.getByRole('dialog', { name: 'Studio' });
      await expect(studioSheet).toBeVisible();
      const songsOption = studioSheet.getByRole('button', { name: /Songs.*Desktop/i });
      await expect(songsOption).toBeVisible();
      await studioSheet.getByRole('button', { name: 'Close', exact: true }).tap();

      await gotoAppRoute(page, '#/statistics');
      const main = page.getByRole('main');
      await expect(main.getByRole('button', { name: 'Chords', exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Songs', exact: true })).toHaveCount(0);

      errors.assertClean();
    });

    test('Mobile Tauri empty Statistics shows Songs CTA and phone Tools panel stays synced after Tuner shortcut', async ({
      page,
    }) => {
      await stubExternalNetwork(page);
      await installDesktopHarness(page);
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
      });
      const errors = attachErrorWatchers(page);

      await gotoAppRoute(page, '#/statistics');
      const main = page.getByRole('main');
      await expect(main.getByRole('button', { name: 'Songs', exact: true })).toBeVisible();

      // Tools phone panel sync: /tools -> CAGED Fretboard -> /tools?tool=tuner -> /tools stays on Tuner
      await gotoAppRoute(page, '#/tools');
      await page.getByRole('radio', { name: 'CAGED Fretboard', exact: true }).tap();
      await expect(page.getByRole('radio', { name: 'CAGED Fretboard', exact: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );

      await gotoAppRoute(page, '#/tools?tool=tuner');
      await expect(page.getByRole('radio', { name: 'Tuner', exact: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );

      await gotoAppRoute(page, '#/tools');
      await expect(page.getByRole('radio', { name: 'Tuner', exact: true })).toHaveAttribute(
        'aria-checked',
        'true',
      );

      errors.assertClean();
    });
  });

  test('Batch 4: PedalboardModal Open Full Rig Builder guards dirty tab and CommandPalette same-route is a no-op', async ({
    page,
  }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);

    await gotoAppRoute(page, '#/tabs');
    await page.getByRole('button', { name: /New Tab/i }).first().click();
    const titleInput = page.getByRole('textbox', { name: 'Tab title' });
    await expect(titleInput).toBeVisible();
    await titleInput.fill('Pedalboard Guard Check');
    await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();

    // PedalboardModal "Open Full Rig Builder" triggers dirty-guard confirmation modal.
    await page.getByRole('button', { name: /^Rig$/i }).first().click();
    const rigModal = page.getByRole('dialog', { name: /Guitar Rig & Stompbox Pedalboard/i });
    await expect(rigModal).toBeVisible();
    await rigModal.getByRole('link', { name: /Open Full Rig Builder/i }).click();

    const guardDialog = page.getByRole('dialog', { name: 'Unsaved tab changes' });
    await expect(guardDialog).toBeVisible();
    await guardDialog.getByRole('button', { name: 'Keep Editing', exact: true }).click();
    await expect(guardDialog).toBeHidden();
    await expect(page).toHaveURL(/#\/tabs\?tab=/);
    await expect(titleInput).toHaveValue('Pedalboard Guard Check');

    // Now navigate to /rig-builder, dirty the rig name, and pick Rig Builder in CommandPalette -> no-op
    await page.getByRole('button', { name: /^Rig$/i }).first().click();
    await rigModal.getByRole('link', { name: /Open Full Rig Builder/i }).click();
    await guardDialog.getByRole('button', { name: 'Discard Changes', exact: true }).click();
    await expect(page).toHaveURL(/#\/rig-builder$/);

    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    const palette = page.getByRole('dialog', { name: 'Quick Command Palette' });
    const rigNameInput = page.getByRole('textbox', { name: 'Rig Name' });
    await expect(rigNameInput).toBeVisible();
    await rigNameInput.fill('Dirty Same Route Rig');
    await page.keyboard.press(`${modifier}+KeyK`);
    await expect(palette).toBeVisible();
    await palette.getByRole('combobox').fill('Rig Builder');
    await palette.getByRole('option', { name: /Rig Builder/i }).first().click();
    await expect(palette).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(rigNameInput).toHaveValue('Dirty Same Route Rig');

    errors.assertClean();
  });
});
