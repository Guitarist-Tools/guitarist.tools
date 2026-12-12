import { expect, test, type Locator, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function customize(
  page: Page,
  trainer: string,
  fields: Record<string, string>,
  edit?: (dialog: Locator) => Promise<void>,
) {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/exercises');
  await page.getByRole('button', { name: `More actions · ${trainer}`, exact: true }).click();
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const title = `Study · ${trainer}`;
  await dialog.getByLabel('Exercise title').fill(title);
  await dialog.getByLabel('Practice notes').fill('Keep a steady pulse.');
  for (const [name, value] of Object.entries(fields)) {
    await dialog.getByRole('combobox', { name, exact: true }).selectOption(value);
  }
  await edit?.(dialog);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: title, exact: true }).click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText(title);
  await page.reload();
  await expect(heading).toHaveText(title);
  await expect(page.getByText('Keep a steady pulse.', { exact: true })).toBeVisible();
  return errors;
}

test('call and response keeps the selected difficulty, phrase length, tempo and ear mode', async ({ page }) => {
  const errors = await customize(page, 'Call & Response', {
    Difficulty: 'advanced', 'Bars to play': '2',
  }, async (dialog) => {
    await dialog.getByLabel('Default tempo (BPM)').fill('117');
    await dialog.getByLabel('Ear Mode').check();
  });
  await expect(page.getByRole('radio', { name: 'Advanced' })).toBeChecked();
  await expect(page.getByRole('radio', { name: '2 Bars' })).toBeChecked();
  await expect(page.getByText('117 BPM', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ear Mode' })).toHaveAttribute('aria-pressed', 'true');
  errors.assertClean();
});

for (const [trainer, progression] of [['Open Chords', 'three-chord-g'], ['Barre Chords', 'barre-axis-g']] as const) {
  test(`${trainer} keeps the progression, beats per chord and tempo`, async ({ page }) => {
    const errors = await customize(page, trainer, {
      'Chord progression': progression, 'Beats per chord': '2',
    }, async (dialog) => {
      await dialog.getByLabel('Default tempo (BPM)').fill('105');
    });
    await expect(page.getByRole('combobox', { name: /chord progression ordered/ })).toHaveValue(progression);
    await expect(page.getByRole('button', { name: '2b', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: 'Metronome tempo' })).toContainText('105 BPM');
    errors.assertClean();
  });
}

test('strumming uses the selected pattern and barre chord progression', async ({ page }) => {
  const errors = await customize(page, 'Strumming Patterns', {
    Pattern: 'straight-8ths', Chords: 'barre', 'Chord progression': 'barre-axis-a',
  });
  await expect(page.getByRole('combobox', { name: /Strumming pattern/ })).toHaveValue('straight-8ths');
  await expect(page.getByRole('button', { name: 'Barre', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('combobox', { name: 'Chord progression' })).toHaveValue('barre-axis-a');
  errors.assertClean();
});

for (const trainer of ['CAGED Shapes', 'Scale Heatmap']) {
  test(`Classic ${trainer} keeps the selected key and scale`, async ({ page }) => {
    const errors = await customize(page, trainer, {
      Key: '2', Scale: 'dorian', ...(trainer === 'Scale Heatmap' && { Position: 'G' }),
    });
    await expect(page.getByRole('combobox', { name: 'Key', exact: true })).toHaveValue('2');
    await expect(page.getByRole('combobox', { name: 'Scale', exact: true })).toHaveValue('dorian');
    if (trainer === 'Scale Heatmap') await expect(page.getByRole('radio', { name: 'G', exact: true })).toBeChecked();
    errors.assertClean();
  });
}

test('legato uses the selected drill and starting fret', async ({ page }) => {
  const errors = await customize(page, 'Legato Practice', { Pattern: 'pull-cascade', 'Starting fret': '9' });
  await expect(page.getByRole('button', { name: 'Pull-Off Cascade' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('combobox', { name: 'Position' })).toHaveValue('9');
  errors.assertClean();
});

test('bend practice keeps the selected curve mode and interval', async ({ page }) => {
  const errors = await customize(page, 'Bend Intonation', { Mode: 'curve', Interval: 'half' });
  await expect(page.getByRole('radio', { name: 'Bend Curve' })).toBeChecked();
  await expect(page.getByRole('button', { name: /100¢/ })).toHaveAttribute('aria-pressed', 'true');
  errors.assertClean();
});
