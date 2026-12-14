import { expect, test } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, chooseSavedRoutine, gotoAppRoute, stubExternalNetwork } from './helpers';

test('a linked workout follows library edits and keeps the last playable copy after deletion', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises');
  const dialog = page.getByRole('dialog');
  const action = async (title: string, option: string) => {
    await page.getByRole('button', { name: `More actions · ${title}`, exact: true }).click();
    await page.getByRole('button', { name: option, exact: true }).click();
    await expect(dialog).toBeVisible();
  };
  const save = async () => {
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };

  await action('Gallop & Rhythm Sync', 'Duplicate');
  await dialog.getByLabel('Exercise title').fill('Verse picking');
  await save();
  await action('Verse picking', 'Add to workout');
  await dialog.getByLabel('Saved Routines').selectOption({ label: 'New Routine' });
  await dialog.getByLabel('Routine name').fill('Tempo study');
  await dialog.getByLabel('Duration (min)').fill('3');
  await dialog.getByLabel('Default tempo (BPM)').fill('87');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await action('Verse picking', 'Edit');
  await dialog.getByLabel('Exercise title').fill('Reverse picking');
  await dialog.getByLabel('Rhythm pattern').selectOption('reverse-gallop');
  await dialog.getByLabel('Description').fill('Keep the wrist loose.');
  await save();

  await gotoAppRoute(page, '#/workouts');
  await chooseSavedRoutine(page, 'Tempo study');
  await expect(page.getByRole('button', { name: 'Add · Reverse picking' })).toBeVisible();
  const block = page.getByRole('listitem').filter({ hasText: 'Reverse picking' });
  await expect(block.getByText('Linked', { exact: true })).toBeVisible();
  await expect(block.getByLabel('BPM')).toHaveValue('87');
  await expect(block.getByLabel('min')).toHaveValue('3');
  await page.getByRole('button', { name: /^Run / }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reverse picking');
  await expect(page.getByRole('heading', { name: 'Reverse Gallop' })).toBeVisible();
  await expect(page.getByText('Keep the wrist loose.')).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Tempo (BPM)' })).toHaveValue('87');
  const notes = page.getByRole('button', { name: 'Notes', exact: true });
  await notes.click();
  await page.getByRole('textbox', { name: 'Notes', exact: true }).fill('Aim for 90.');

  await gotoAppRoute(page, '#/exercises');
  await action('Reverse picking', 'Delete');
  await expect(dialog).toContainText('Deleting this exercise also deletes your notes.');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await gotoAppRoute(page, '#/workouts');
  await chooseSavedRoutine(page, 'Tempo study');
  await expect(page.getByRole('button', { name: 'Add · Reverse picking' })).toHaveCount(0);
  await expect(block.getByText('Linked', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Run / }).click();
  await expect(page.getByRole('heading', { name: 'Reverse Gallop' })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Tempo (BPM)' })).toHaveValue('87');
  await expect(notes).toHaveCount(0);
  await expect(page.getByText('Keep the wrist loose.')).toBeVisible();
  errors.assertClean();
});

test('Builder offers Advanced studies, keeps independent timing and can unlink a Heatmap', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/settings');
  await page.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await gotoAppRoute(page, '#/workouts');
  await page.getByRole('button', { name: 'New Routine', exact: true }).first().click();
  await expect(page.getByRole('button', { name: /Add · (Gallop|Open Chords|Scale Heatmap)/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add · Harmonic Heatmap' }).click();
  const block = page.getByRole('listitem').filter({ hasText: 'Harmonic Heatmap' });
  await expect(block.getByText('Linked', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Configure' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Unlink' }).click();
  await dialog.getByLabel('Duration (min)').fill('2');
  await dialog.getByLabel('Default tempo (BPM)').fill('94');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(block.getByText('Linked', { exact: true })).toHaveCount(0);
  await expect(block.getByLabel('min')).toHaveValue('2');
  await page.getByRole('button', { name: /^Run / }).click();
  await expect(page.getByLabel('Tempo (BPM) · 1/4')).toHaveValue('94');
  await expect(page.getByRole('checkbox', { name: 'Harmonic Heatmap' })).not.toBeChecked();
  await expect(page.locator('main')).not.toContainText('CAGED');
  await assertLayoutAndControlGeometry(page, 'Workout Heatmap');
  errors.assertClean();
});

test('a detached Open Chords block can change progression and tempo independently', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/workouts');
  await page.getByRole('button', { name: 'New Routine', exact: true }).first().click();
  await page.getByRole('button', { name: 'Add · Open Chords' }).click();
  const block = page.getByRole('listitem').filter({ hasText: 'Open Chords' });
  await expect(block).toContainText('G → D → Em → C');
  await block.getByRole('button', { name: 'Configure' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Unlink' }).click();
  await dialog.getByLabel('Chord progression').selectOption('three-chord-a');
  await dialog.getByLabel('Beats per chord').selectOption('2');
  await dialog.getByLabel('Default tempo (BPM)').fill('97');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(block).toContainText('A → D → E');
  await expect(block.getByText('Linked', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Run / }).click();
  await expect(page.getByLabel('Open chord progression ordered by popularity')).toHaveValue('three-chord-a');
  await expect(page.getByRole('group', { name: 'Metronome tempo' })).toContainText('97 BPM');
  await expect(page.getByRole('button', { name: '2b', exact: true })).toHaveAttribute('aria-pressed', 'true');
  errors.assertClean();
});
