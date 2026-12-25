import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

const escapeRe = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tag = (page: Page, name: string) =>
  page.getByRole('checkbox', { name: new RegExp(`^#?${escapeRe(name)}(?:\\s+\\d+)?$`) });
const sidebarFolder = (page: Page, name: string) =>
  page.getByRole('complementary', { name: 'Filters' }).getByRole('button', { name: new RegExp(`^${escapeRe(name)}(?:\\s+\\d+)?$`) });

async function action(page: Page, title: string, choice: string) {
  await button(page, 'More actions · ' + title).click();
  await page.getByRole('dialog', { name: 'More actions · ' + title }).getByRole('button', { name: choice, exact: true }).click();
}

async function create(page: Page, kind: 'folder' | 'tag', name: string) {
  await button(page, 'Create ' + kind).last().click();
  const dialog = page.getByRole('dialog', { name: 'Create ' + kind });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test('combines folders, tags and search in the library, switcher and Workout Builder', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'dark');
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');
  const title = 'Gallop & Rhythm Sync';
  const second = 'Call & Response';
  await create(page, 'folder', 'Technique');
  await action(page, title, 'Move to…');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox').selectOption({ label: 'Technique' });
  await button(page, 'Move').click();
  await action(page, title, 'Tags');
  await create(page, 'tag', 'Picking');
  await create(page, 'tag', 'Fast');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await action(page, second, 'Tags');
  await dialog.getByRole('searchbox').fill('pic');
  await expect(dialog.getByRole('checkbox', { name: 'Fast', exact: true })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Picking', exact: true }).check();
  await button(page, 'Save').click();
  await page.reload();
  await tag(page, 'Picking').check();
  await expect(button(page, second)).toBeVisible();
  await tag(page, 'Fast').check();
  await expect(button(page, second)).toHaveCount(0);
  await expect(button(page, title)).toBeVisible();
  await sidebarFolder(page, 'Technique').click();
  const search = page.getByRole('searchbox', { name: 'Search exercises' });
  await search.fill('no results');
  await expect(button(page, title)).toHaveCount(0);
  await search.fill('picking');
  await button(page, title).click();
  await button(page, 'Change exercise').click();
  await dialog.getByText('Folders · Tags').click();
  await dialog.getByRole('combobox', { name: 'Location' }).selectOption({ label: 'Technique (1)' });
  await tag(page, 'Picking').check();
  await expect(button(page, title)).toHaveAttribute('aria-current', 'true');
  await expect(button(page, second)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Builder', exact: true }).click();
  await expect(page).toHaveURL(/#\/workouts$/);
  await button(page, 'Browse Library').first().click();
  const libDialog = page.getByRole('dialog', { name: 'Add exercises, tabs, and songs' });
  await libDialog.getByRole('button', { name: '#Fast', exact: true }).click();
  await expect(libDialog.getByRole('checkbox', { name: title, exact: true })).toBeVisible();
  await expect(libDialog.getByRole('checkbox', { name: second, exact: true })).toHaveCount(0);
  await libDialog.getByRole('combobox', { name: 'Location' }).selectOption('unfiled');
  await expect(libDialog.getByRole('checkbox', { name: title, exact: true })).toHaveCount(0);
  errors.assertClean();
});

test('mobile management keeps exercises through tag merges, removal and folder deletion', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'light');
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');
  const title = 'Open Chords';
  await action(page, title, 'Move to…');
  await create(page, 'folder', 'Morning');
  await button(page, 'Move').click();
  await page.getByText('Filters').click();
  await sidebarFolder(page, 'Morning').click();
  await button(page, 'Edit Morning').click();
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Warm-ups');
  await button(page, 'Save').click();
  await expect(sidebarFolder(page, 'Warm-ups')).toBeVisible();
  await button(page, 'Edit Warm-ups').click();
  await button(page, 'Delete').click();
  await button(page, 'Delete').click();
  await sidebarFolder(page, 'Unfiled').click();
  await expect(button(page, title)).toBeVisible();
  await create(page, 'tag', 'Chord tones');
  await create(page, 'tag', 'Triads');
  await button(page, 'Create tag').click();
  await page.getByRole('textbox', { name: 'Tag name' }).fill('  CHORD   tones ');
  await expect(button(page, 'Save')).toBeDisabled();
  await button(page, 'Cancel').click();
  await action(page, title, 'Tags');
  await page.getByRole('dialog').getByRole('checkbox', { name: 'Triads' }).check();
  await button(page, 'Save').click();
  await button(page, 'Edit Triads').click();
  await button(page, 'Merge').click();
  await page.getByRole('combobox', { name: 'Merge into' }).selectOption({ label: 'Chord tones' });
  await button(page, 'Merge').click();
  await tag(page, 'Chord tones').check();
  await expect(button(page, title)).toBeVisible();
  await expect(tag(page, 'Triads')).toHaveCount(0);
  await assertLayoutAndControlGeometry(page, 'Exercise tags');
  const result = await new AxeBuilder({ page }).include('#main-content')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations).toEqual([]);
  await page.getByRole('searchbox', { name: 'Search tags' }).fill('chord');
  await button(page, 'Edit Chord tones').click();
  await button(page, 'Delete').click();
  await button(page, 'Delete').click();
  await tag(page, 'Untagged').check();
  await expect(button(page, title)).toBeVisible();
  await page.reload();
  await expect(button(page, title)).toBeVisible();
  errors.assertClean();
});

test('managed tags replace category entry and survive editing a personal study', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/exercises');
  await button(page, 'New exercise').click();
  await page.getByLabel('Exercise title').fill('Whole neck');
  await expect(page.getByLabel('Category', { exact: true })).toHaveCount(0);
  await page.getByText('Tags · Untagged').click();
  await create(page, 'tag', '7-string');
  await button(page, 'Save').first().click();
  await expect(page.locator('li', { hasText: 'Whole neck' }).getByText('#7-string')).toBeVisible();
  await action(page, 'Whole neck', 'Edit');
  await page.getByText('Tags · 7-string').click();
  await tag(page, '7-string').uncheck();
  await button(page, 'Save').first().click();
  await page.reload();
  await tag(page, 'Untagged').check();
  await expect(button(page, 'Whole neck')).toBeVisible();
  await expect(page.locator('li', { hasText: 'Whole neck' }).getByText('#7-string')).toHaveCount(0);
});

test('393px coarse-pointer touch targets, focus management, back navigation, and empty tag search status', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/exercises');

    const title = 'Open Chords';
    await page.getByText('Filters').click();
    await create(page, 'folder', 'Daily Technique');
    await action(page, title, 'Move to…');
    const moveDialog = page.getByRole('dialog');
    await moveDialog.getByRole('combobox').selectOption({ label: 'Daily Technique' });
    await button(page, 'Move').click();

    await create(page, 'tag', 'Voicings');
    await action(page, title, 'Tags');
    await page.getByRole('dialog').getByRole('checkbox', { name: 'Voicings' }).check();
    await button(page, 'Save').click();

    // Empty tag search renders a status message
    const tagSearch = page.getByRole('searchbox', { name: 'Search tags' });
    await tagSearch.fill('nonexistent-tag');
    await expect(page.getByRole('status').filter({ hasText: 'No matching tags.' })).toBeVisible();
    await tagSearch.fill('');

    // Verify EditName Back button and Delete focus lands safely on Cancel
    await button(page, 'Edit Voicings').click();
    const editDialog = page.getByRole('dialog');
    await editDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(editDialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await editDialog.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(editDialog.getByRole('textbox', { name: 'Tag name' })).toBeFocused();
    await editDialog.getByRole('button', { name: 'Cancel', exact: true }).click();

    // Verify coarse-pointer touch targets (>= 44px) and paired folder icon+name at 393px
    await assertLayoutAndControlGeometry(page, '393px coarse organization');
    const geometry = await page.evaluate(() => {
      const tagLabels = Array.from(document.querySelectorAll('[role="group"][aria-label="Tags"] label'));
      const minLabelHeight = Math.min(...tagLabels.map((el) => el.getBoundingClientRect().height));
      const folderIcons = Array.from(document.querySelectorAll('span.material-symbols-outlined'))
        .filter((el) => el.textContent?.trim() === 'folder');
      const detached = folderIcons.some((icon) => {
        const parent = icon.parentElement;
        if (!parent) return false;
        const iconRect = icon.getBoundingClientRect();
        const parentRect = parent.getBoundingClientRect();
        return Math.abs(iconRect.top - parentRect.top) > parentRect.height / 2;
      });
      return { tagLabelCount: tagLabels.length, minLabelHeight, folderIconCount: folderIcons.length, detached };
    });
    expect(geometry.tagLabelCount).toBeGreaterThan(0);
    expect(geometry.minLabelHeight).toBeGreaterThanOrEqual(43.5);
    expect(geometry.folderIconCount).toBeGreaterThan(0);
    expect(geometry.detached).toBe(false);
    errors.assertClean();
  } finally {
    await context.close();
  }
});

test('switches Guitar/Bass and Classic/Advanced without stranding filters and copies Classic tags on duplicate', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'dark');
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');

  // Assign guitar-only Open Chords to a folder & tag
  await create(page, 'folder', 'Guitar Chords');
  await action(page, 'Open Chords', 'Move to…');
  await page.getByRole('dialog').getByRole('combobox').selectOption({ label: 'Guitar Chords' });
  await button(page, 'Move').click();
  await action(page, 'Open Chords', 'Tags');
  await create(page, 'tag', 'Acoustic');
  await button(page, 'Save').click();

  // Duplicate Classic exercise -> tags are copied to personal duplicate
  await action(page, 'Open Chords', 'Duplicate');
  const dupDialog = page.getByRole('dialog', { name: 'Duplicate' });
  await dupDialog.getByRole('textbox', { name: 'Exercise title' }).fill('Open Chords Copy');
  await dupDialog.getByRole('button', { name: 'Save', exact: true }).click();
  const copyRow = page.locator('li', { hasText: 'Open Chords Copy' });
  await expect(copyRow.getByText('#Acoustic')).toBeVisible();

  // Filter by Guitar-only folder, then switch to Bass in-place via Command Palette -> filter must clear
  await sidebarFolder(page, 'Guitar Chords').click();
  await expect(button(page, 'Open Chords')).toBeVisible();
  await page.getByRole('button', { name: /Quick jump/i }).click();
  await page.getByRole('option', { name: /Switch to Bass/i }).click();
  await expect(page.getByText('No matching exercises.')).toHaveCount(0);
  await expect(button(page, 'Bass Patterns')).toBeVisible();

  // Switch back to Guitar in-place, filter by Acoustic tag, then switch to Advanced -> filter must clear
  await page.getByRole('button', { name: /Quick jump/i }).click();
  await page.getByRole('option', { name: /Switch to Guitar/i }).click();
  await tag(page, 'Acoustic').check();
  await expect(button(page, 'Open Chords')).toBeVisible();
  await page.getByRole('button', { name: /Quick jump/i }).click();
  await page.getByRole('option', { name: /Switch to Advanced/i }).click();
  await expect(page.getByText('No matching exercises.')).toHaveCount(0);
  await expect(page.locator('main ul li').first()).toBeVisible();
  errors.assertClean();
});

test('StudyEditor tag-only dirty guard and backup export -> reset -> import round-trip', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'dark');
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');

  // Create a study with a tag and verify tag-only edit triggers unsaved-changes guard
  await button(page, 'New exercise').click();
  await page.getByLabel('Exercise title').fill('Dirty Guard Study');
  await page.getByText('Tags · Untagged').click();
  await create(page, 'tag', 'GuardTag');
  await button(page, 'Save').first().click();
  await expect(page.locator('li', { hasText: 'Dirty Guard Study' }).getByText('#GuardTag')).toBeVisible();

  await action(page, 'Dirty Guard Study', 'Edit');
  await page.getByText('Tags · GuardTag').click();
  await tag(page, 'GuardTag').uncheck();
  await button(page, 'Cancel').first().click();
  const guardDialog = page.getByRole('dialog', { name: 'Unsaved exercise changes' });
  await expect(guardDialog).toBeVisible();
  await guardDialog.getByRole('button', { name: 'Discard Changes', exact: true }).click();
  await expect(page.locator('li', { hasText: 'Dirty Guard Study' }).getByText('#GuardTag')).toBeVisible();

  // Also organize into a folder before backup export
  await create(page, 'folder', 'Backup Folder');
  await action(page, 'Dirty Guard Study', 'Move to…');
  await page.getByRole('dialog').getByRole('combobox').selectOption({ label: 'Backup Folder' });
  await button(page, 'Move').click();

  // Export JSON backup in Settings
  await gotoAppRoute(page, '#/settings');
  const downloadPromise = page.waitForEvent('download');
  await button(page, 'Export JSON').click();
  const download = await downloadPromise;
  const backupPath = await download.path();
  expect(backupPath).toBeTruthy();

  // Reset everything
  await button(page, 'Reset everything').click();
  const resetDialog = page.getByRole('dialog', { name: 'Reset all practice data?' });
  await resetDialog.getByRole('button', { name: 'Reset everything', exact: true }).click();

  // Verify organization is cleared after full reset
  await gotoAppRoute(page, '#/exercises');
  await expect(page.getByText('Backup Folder')).toHaveCount(0);
  await expect(page.getByText('#GuardTag')).toHaveCount(0);

  // Import the exported JSON backup and confirm restore
  await gotoAppRoute(page, '#/settings');
  await page.locator('input[type="file"][aria-label="Import JSON"]').setInputFiles(backupPath!);
  const confirmDialog = page.getByRole('dialog', { name: 'Restore backup?' });
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole('button', { name: 'Import JSON', exact: true }).click();

  // Verify folder, tag, and study assignment round-tripped intact
  await gotoAppRoute(page, '#/exercises');
  await expect(button(page, 'Dirty Guard Study')).toBeVisible();
  const studyRow = page.locator('li', { hasText: 'Dirty Guard Study' });
  await expect(studyRow.getByText('Backup Folder')).toBeVisible();
  await expect(studyRow.getByText('#GuardTag')).toBeVisible();
  errors.assertClean();
});

test('pointer drag moves an exercise into a folder, supports Escape cancel, unfiles, and preserves click-to-open', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'dark');
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');

  // Hint is hidden when there are no folders yet
  const hint = page.getByText('Drag an exercise onto a folder to move it', { exact: true });
  await expect(hint).toHaveCount(0);

  // Create a folder — hint now appears
  await create(page, 'folder', 'Warmups');
  await expect(hint).toBeVisible();

  const sidebar = page.getByRole('complementary', { name: 'Filters' });
  const folderRow = sidebar.locator('[data-exercise-drop-target]').filter({ hasText: 'Warmups' });
  const unfiledBtn = sidebar.locator('[data-exercise-drop-target="unfiled"]');
  const exerciseBtn = button(page, 'Open Chords');
  const exerciseRow = page.locator('main ul li').filter({ hasText: 'Open Chords' }).first();

  // Start drag from the exercise title button (covering the stretched ::after button), then cancel with Escape
  const exBox = (await exerciseBtn.boundingBox())!;
  const folderBox = (await folderRow.boundingBox())!;
  await page.mouse.move(exBox.x + exBox.width / 2, exBox.y + exBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(folderBox.x + folderBox.width / 2, folderBox.y + folderBox.height / 2, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page).toHaveURL(/#\/exercises$/);
  await expect(folderRow).toContainText('0');
  await expect(exerciseRow.getByText('Warmups')).toHaveCount(0);

  // Drag onto Warmups folder -> moves exercise and does NOT open it
  await page.mouse.move(exBox.x + exBox.width / 2, exBox.y + exBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(folderBox.x + folderBox.width / 2, folderBox.y + folderBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page).toHaveURL(/#\/exercises$/);
  await expect(folderRow).toContainText('1');
  await expect(exerciseRow.getByText('Warmups')).toBeVisible();

  // Drag from Warmups back onto Unfiled -> unfiles exercise
  const filedBox = (await exerciseBtn.boundingBox())!;
  const unfiledBox = (await unfiledBtn.boundingBox())!;
  await page.mouse.move(filedBox.x + filedBox.width / 2, filedBox.y + filedBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(unfiledBox.x + unfiledBox.width / 2, unfiledBox.y + unfiledBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page).toHaveURL(/#\/exercises$/);
  await expect(folderRow).toContainText('0');
  await expect(exerciseRow.getByText('Warmups')).toHaveCount(0);

  // Normal click still opens the exercise
  await exerciseBtn.click();
  await expect(page).toHaveURL(/#\/exercises\?tab=open-chords/);
  errors.assertClean();
});
