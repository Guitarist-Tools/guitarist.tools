import { expect, test, type Locator, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test.describe('Classic trainers on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });
  test('the saved percentage nudge applies to each trainer’s own tempo', async ({ page }) => {
    await stubExternalNetwork(page);
    await page.addInitScript(() => {
      const key = 'guitarist_tools_v2_data';
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, JSON.stringify({
        version: 2,
        workspaceMode: { instrument: 'guitar', profile: 'classic' },
        exercisePrefs: { tools: { tempoNudge: { unit: 'percent', value: 7 } } },
      }));
    });

    const tempo = page.getByRole('group', { name: 'Metronome tempo' });
    for (const trainer of ['open-chords', 'barre-chords', 'strumming', 'call-response', 'gallop-sync']) {
      await gotoAppRoute(page, '#/exercises?tab=' + trainer);
      if (trainer === 'call-response') await page.locator('summary').filter({ hasText: 'Tempo & audio' }).tap();
      await expect(tempo.getByRole('button')).toHaveText(['−7%', '+7%', '÷2', '×2']);
      const before = Number((await tempo.innerText()).match(/(\d+)\s*BPM/)?.[1]);
      await tempo.getByRole('button', { name: 'Increase tempo by 7 percent' }).tap();
      const target = String(Math.round(before * 1.07));
      await expect(tempo).toContainText(target + ' BPM');
      if (trainer === 'gallop-sync') await expect(page.getByRole('slider', { name: 'Tempo (BPM)' })).toHaveValue(target);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(393);
    }
  });
});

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
  await dialog.getByLabel('Description').fill('Keep a steady pulse.');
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
  const tempo = page.getByRole('group', { name: 'Metronome tempo' });
  await expect(tempo).toContainText('117 BPM');
  await tempo.getByRole('button', { name: 'Double tempo' }).click();
  await expect(tempo).toContainText('234 BPM');
  await expect(tempo.getByRole('button', { name: 'Double tempo' })).toBeDisabled();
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
    const tempo = page.getByRole('group', { name: 'Metronome tempo' });
    await expect(tempo).toContainText('105 BPM');
    await expect(tempo.getByRole('button', { name: 'Double tempo' })).toBeDisabled();
    await tempo.getByRole('button', { name: 'Increase tempo by 5 BPM' }).click();
    await expect(tempo).toContainText('110 BPM');
    await tempo.getByRole('button', { name: 'Halve tempo' }).click();
    await expect(tempo).toContainText('55 BPM');
    await expect(tempo.getByRole('button', { name: 'Halve tempo' })).toBeDisabled();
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
  await expect(page.getByRole('radio', { name: 'Pull-Off Cascade', exact: true })).toBeChecked();
  await expect(page.getByRole('combobox', { name: 'Position' })).toHaveValue('9');
  errors.assertClean();
});

test('bend practice keeps the selected curve mode and interval', async ({ page }) => {
  const errors = await customize(page, 'Bend Intonation', { Mode: 'curve', Interval: 'half' });
  await expect(page.getByRole('radio', { name: 'Bend Curve' })).toBeChecked();
  await expect(page.getByRole('button', { name: /100¢/ })).toHaveAttribute('aria-pressed', 'true');
  errors.assertClean();
});
