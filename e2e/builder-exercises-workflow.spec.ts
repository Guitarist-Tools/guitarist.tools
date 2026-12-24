import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

test('Builder excludes legacy presets, supports Quick-Add, multi-select modal, and round-trips with StudyEditor', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'dark');
  const errors = attachErrorWatchers(page);

  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await gotoAppRoute(page, '#/workouts');
  await page.getByRole('button', { name: 'New Routine', exact: true }).first().click();

  // Quick-Add excludes Timer and tab / generic Song and adds on Enter
  const quickAdd = page.getByRole('combobox', { name: 'Quick add exercise or song…' });
  await quickAdd.fill('timer and tab');
  await expect(page.getByRole('option', { name: /^Timer and tab/i })).toHaveCount(0);
  await quickAdd.fill('harmonic heatmap');
  await quickAdd.press('Enter');
  await expect(page.getByRole('listitem').filter({ hasText: 'Harmonic Heatmap' })).toBeVisible();

  // Browse Library excludes Timer and tab and supports multi-select batch add
  await page.getByRole('button', { name: 'Browse Library', exact: true }).first().click();
  const libDialog = page.getByRole('dialog', { name: 'Add exercises and songs' });
  await expect(libDialog.getByRole('checkbox', { name: /^Timer and tab$/i })).toHaveCount(0);
  await expect(libDialog.getByRole('checkbox', { name: /^Song$/i })).toHaveCount(0);
  await libDialog.getByRole('checkbox', { name: 'Giant Steps · Spread voicings', exact: true }).check();
  await libDialog.getByRole('checkbox', { name: 'Rhythmic Displacement', exact: true }).check();
  await libDialog.getByRole('button', { name: 'Add Selected (2)', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Giant Steps · Spread voicings' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Rhythmic Displacement' })).toBeVisible();

  // Create new exercise from Quick-Add, assign Folder + Song module, save -> auto-adds and returns to Builder
  await quickAdd.fill('Custom Song Drill');
  await page.getByRole('option', { name: /Create “Custom Song Drill” as new exercise/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Will be added to' })).toBeVisible();
  await page.getByRole('button', { name: 'Song', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Song', exact: true })).toBeVisible();
  await page.locator('summary').filter({ hasText: 'Folder · Unfiled' }).click();
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  const folderDialog = page.getByRole('dialog', { name: 'Create folder' });
  await folderDialog.getByRole('textbox').fill('Songs Study');
  await folderDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();

  await expect(page).toHaveURL(/#\/workouts\?id=/);
  const customRow = page.getByRole('listitem').filter({ hasText: 'Custom Song Drill' });
  await expect(customRow).toBeVisible();

  // Edit linked exercise directly from Builder row -> returns to routine on Back to routine
  await customRow.getByRole('button', { name: 'Edit exercise · Custom Song Drill' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Editing from routine' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to routine', exact: true }).click();
  await expect(page).toHaveURL(/#\/workouts\?id=/);

  errors.assertClean();
});

test('Exercises sidebar puts user exercises above collapsible Templates and StudyPlayer logs BPM trend to Statistics', async ({ page }) => {
  await stubExternalNetwork(page);
  await initTheme(page, 'light');
  const errors = attachErrorWatchers(page);

  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await gotoAppRoute(page, '#/exercises?edit=new');
  await page.getByLabel('Exercise title').fill('Manual BPM Etude');
  await page.getByRole('button', { name: 'Metronome', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();

  // User exercise appears before collapsible Templates section
  const mineHeading = page.getByRole('heading', { name: /^Exercises \(1\)/ });
  const collapseBtn = page.getByRole('button', { name: 'Collapse Templates' });
  await expect(mineHeading).toBeVisible();
  await expect(collapseBtn).toBeVisible();
  const mineBox = await mineHeading.boundingBox();
  const tplBox = await collapseBtn.boundingBox();
  expect(mineBox!.y).toBeLessThan(tplBox!.y);
  await collapseBtn.click();
  await expect(page.getByRole('button', { name: 'Expand Templates' })).toBeVisible();

  // Log BPM twice inside StudyPlayer -> trend card appears and Statistics resolves study title
  await page.getByRole('button', { name: 'Manual BPM Etude', exact: true }).click();
  await page.getByRole('button', { name: 'Log 80', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Logged', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Log 80', exact: true }).or(page.getByRole('button', { name: 'Logged', exact: true })).click();
  await expect(page.getByText(/BPM trend|BPM progression/i)).toBeVisible();

  await gotoAppRoute(page, '#/statistics');
  await expect(page.getByRole('heading', { name: 'BPM Personal Bests' })).toBeVisible();
  await expect(page.getByText('Manual BPM Etude')).toBeVisible();

  // Tabs omits redundant root breadcrumb and uses All Tabs in sidebar
  await gotoAppRoute(page, '#/tabs');
  await expect(page.getByRole('button', { name: /All Tabs/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Location' })).toHaveCount(0);
  await expect(page.getByText('My Tabs')).toHaveCount(0);

  const axe = await new AxeBuilder({ page }).include('#main-content')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations).toEqual([]);
  errors.assertClean();
});

test('mobile portrait keeps Quick-Add dropdown and Browse Library modal clear of fixed bottom nav', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    await stubExternalNetwork(page);
    await initTheme(page, 'dark');
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/workouts');
    await page.getByRole('button', { name: 'New Routine', exact: true }).first().click();

    const quickAdd = page.getByRole('combobox', { name: 'Quick add exercise or song…' });
    await quickAdd.tap();
    const listbox = page.getByRole('listbox', { name: 'Add exercises and songs' });
    await expect(listbox).toBeVisible();
    const clearance = await listbox.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')?.getBoundingClientRect();
      const maxBottom = nav?.height ? nav.top : window.innerHeight;
      return { bottom: rect.bottom, maxBottom };
    });
    expect(clearance.bottom).toBeLessThanOrEqual(clearance.maxBottom + 1);

    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Browse Library', exact: true }).first().tap();
    const modal = page.getByRole('dialog', { name: 'Add exercises and songs' });
    await expect(modal).toBeVisible();
    const axe = await new AxeBuilder({ page }).include('#main-content')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(axe.violations).toEqual([]);
    errors.assertClean();
  } finally {
    await context.close();
  }
});
