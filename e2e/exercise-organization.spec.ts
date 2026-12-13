import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tag = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });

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
  const location = page.getByRole('combobox', { name: 'Location' });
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
  await expect(tag(page, 'Fast')).toHaveCount(0);
  await tag(page, 'Picking').check();
  await button(page, 'Save').click();
  await page.reload();
  await page.getByRole('radio', { name: 'Tags', exact: true }).click();
  await tag(page, 'Picking').check();
  await expect(button(page, second)).toBeVisible();
  await tag(page, 'Fast').check();
  await expect(button(page, second)).toHaveCount(0);
  await expect(button(page, title)).toBeVisible();
  await page.getByRole('radio', { name: 'Folders', exact: true }).click();
  await location.selectOption({ label: 'Technique (1)' });
  const search = page.getByRole('searchbox', { name: 'Search exercises' });
  await search.fill('no results');
  await expect(button(page, title)).toHaveCount(0);
  await search.fill('picking');
  await button(page, title).click();
  await button(page, 'Change exercise').click();
  await dialog.getByText('Folders · Tags').click();
  await location.selectOption({ label: 'Technique (1)' });
  await tag(page, 'Picking').check();
  await expect(button(page, title)).toHaveAttribute('aria-current', 'true');
  await expect(button(page, second)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Builder', exact: true }).click();
  await expect(page).toHaveURL(/#\/workouts$/);
  await page.getByText('Folders · Tags').click();
  await tag(page, 'Fast').check();
  await expect(button(page, 'Add · ' + title)).toBeVisible();
  await expect(button(page, 'Add · ' + second)).toHaveCount(0);
  await location.selectOption('unfiled');
  await expect(button(page, 'Add · ' + title)).toHaveCount(0);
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
  const location = page.getByRole('combobox', { name: 'Location' });
  await location.selectOption({ label: 'Morning (1)' });
  await button(page, 'Rename folder').click();
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Warm-ups');
  await button(page, 'Save').click();
  await expect(location.locator('option:checked')).toHaveText('Warm-ups (1)');
  await button(page, 'Rename folder').click();
  await button(page, 'Delete').click();
  await button(page, 'Delete').click();
  await location.selectOption('unfiled');
  await expect(button(page, title)).toBeVisible();
  await page.getByRole('radio', { name: 'Tags' }).click();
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
  await expect(page.getByText('#7-string')).toBeVisible();
  await action(page, 'Whole neck', 'Edit');
  await page.getByText('Tags · 7-string').click();
  await tag(page, '7-string').uncheck();
  await button(page, 'Save').first().click();
  await page.reload();
  await page.getByRole('radio', { name: 'Tags' }).click();
  await tag(page, 'Untagged').check();
  await expect(button(page, 'Whole neck')).toBeVisible();
  await expect(page.getByText('#7-string')).toHaveCount(0);
});
