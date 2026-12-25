import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  assertLayoutAndControlGeometry,
  attachErrorWatchers,
  chooseSavedRoutine,
  gotoAppRoute,
  initTheme,
  stubExternalNetwork,
} from './helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const showHidden = (page: Page) => page.getByRole('checkbox', { name: 'Show hidden exercises' });

async function action(page: Page, title: string, option: string) {
  await button(page, `More actions · ${title}`).click();
  await button(page, option).click();
}

test('hiding a trainer filters the library, picker and Builder while its direct link still works', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  const title = 'Call & Response';
  const exercise = button(page, title);
  const other = button(page, 'Gallop & Rhythm Sync');
  const checkbox = showHidden(page);
  await gotoAppRoute(page, '#/exercises');
  await expect(exercise).toBeVisible();
  await expect(checkbox).toHaveCount(0);
  await action(page, title, 'Hide');
  await expect(exercise).toHaveCount(0);
  await expect(other).toBeVisible();
  await expect(checkbox).toBeVisible();
  await checkbox.press('Space');
  await expect(exercise).toBeVisible();
  await expect(other).toBeVisible();

  // Reload with the temporary reveal on. The saved preference is still hidden.
  await page.reload();
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await expect(exercise).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search exercises' }).fill(title);
  await expect(page.getByText('No matching exercises.')).toBeVisible();
  await checkbox.check();
  await expect(exercise).toBeVisible();
  await checkbox.uncheck();
  await expect(exercise).toHaveCount(0);

  await gotoAppRoute(page, '#/exercises?tab=call-response');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await button(page, 'Change exercise').click();
  const picker = page.getByRole('dialog', { name: 'Change exercise' });
  await expect(picker.getByRole('button', { name: 'Gallop & Rhythm Sync', exact: true })).toBeVisible();
  await expect(picker.getByRole('button', { name: title, exact: true })).toHaveCount(0);
  await expect(checkbox).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);

  await gotoAppRoute(page, '#/workouts');
  await button(page, 'Browse Library').first().click();
  const libraryDialog = page.getByRole('dialog', { name: 'Add exercises, tabs, and songs' });
  await expect(libraryDialog.getByRole('checkbox', { name: 'Gallop & Rhythm Sync', exact: true })).toBeVisible();
  await expect(libraryDialog.getByRole('checkbox', { name: title, exact: true })).toHaveCount(0);
  await libraryDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await gotoAppRoute(page, '#/exercises');
  await checkbox.check();
  await action(page, title, 'Show');
  await expect(checkbox).toHaveCount(0);
  await expect(exercise).toBeVisible();
  await page.reload();
  await expect(exercise).toBeVisible();
  await expect(checkbox).toHaveCount(0);
  await gotoAppRoute(page, '#/workouts');
  await button(page, 'Browse Library').first().click();
  await expect(libraryDialog.getByRole('checkbox', { name: title, exact: true })).toBeVisible();
  errors.assertClean();
});

test('a hidden, renamed built-in keeps its settings and stays playable in a linked workout', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');
  const title = 'Rhythm Trainer';
  const dialog = page.getByRole('dialog');
  await action(page, 'Gallop & Rhythm Sync', 'Edit');
  await dialog.getByLabel('Exercise title').fill(title);
  await dialog.getByLabel('Rhythm pattern').selectOption('reverse-gallop');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await action(page, title, 'Add to workout');
  await dialog.getByLabel('Saved Routines').selectOption({ label: 'New Routine' });
  await dialog.getByLabel('Routine name').fill('Picking practice');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await action(page, title, 'Hide');
  await expect(button(page, title)).toHaveCount(0);

  await gotoAppRoute(page, '#/workouts');
  await chooseSavedRoutine(page, 'Picking practice');
  await button(page, 'Browse Library').first().click();
  await expect(page.getByRole('dialog', { name: 'Add exercises, tabs, and songs' }).getByRole('checkbox', { name: title, exact: true })).toHaveCount(0);
  await page.getByRole('dialog', { name: 'Add exercises, tabs, and songs' }).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: title })).toContainText('Linked');
  await page.getByRole('button', { name: /^Run / }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(page.getByRole('heading', { name: 'Reverse Gallop' })).toBeVisible();

  await gotoAppRoute(page, '#/exercises');
  await showHidden(page).check();
  await action(page, title, 'Show');
  await expect(showHidden(page)).toHaveCount(0);
  await button(page, title).click();
  await expect(page).toHaveURL(/exercises\?tab=gallop-sync$/);
  await expect(page.getByRole('heading', { name: 'Reverse Gallop' })).toBeVisible();
  errors.assertClean();
});

for (const [width, height] of [[390, 844], [844, 390]] as const) {
  test(`hiding a renamed personal copy preserves its settings and leaves the original visible at ${width} × ${height}`, async ({ page }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await page.setViewportSize({ width, height });
    await initTheme(page, width === 390 ? 'light' : 'dark');
    await gotoAppRoute(page, '#/exercises');
    const title = 'Verse changes';
    const copy = button(page, title);
    const original = button(page, 'Open Chords');
    const checkbox = showHidden(page);
    await action(page, 'Open Chords', 'Duplicate');
    const editor = page.getByRole('dialog');
    await editor.getByLabel('Exercise title').fill(title);
    await editor.getByLabel('Chord progression').selectOption('three-chord-g');
    await editor.getByLabel('Description').fill('Count through the change.');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(copy).toBeVisible();
    await action(page, title, 'Hide');
    await expect(copy).toHaveCount(0);
    await expect(original).toBeVisible();
    await expect(checkbox).toBeVisible();

    // A hidden guitar-only copy must not expose an empty filter in the bass library.
    await gotoAppRoute(page, '#/exercises?instrument=bass');
    await expect(button(page, 'Bass Patterns')).toBeVisible();
    await expect(checkbox).toHaveCount(0);
    await gotoAppRoute(page, '#/exercises?instrument=guitar');
    await expect(original).toBeVisible();
    await expect(copy).toHaveCount(0);
    await checkbox.check();
    await expect(copy).toBeVisible();
    await expect(original).toBeVisible();
    await assertLayoutAndControlGeometry(page, 'Library with hidden exercises revealed');
    const audit = await new AxeBuilder({ page }).include('#main-content')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(audit.violations).toEqual([]);

    await action(page, title, 'Show');
    await expect(checkbox).toHaveCount(0);
    await page.reload();
    await copy.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.getByText('Count through the change.', { exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: /chord progression ordered/ })).toHaveValue('three-chord-g');
    errors.assertClean();
  });
}
