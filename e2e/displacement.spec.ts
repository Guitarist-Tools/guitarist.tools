import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { emitTauriEvent, getTauriInvocations, installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, chooseSavedRoutine, gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
});

test.describe('Advanced displacement', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('guitarist_tools_v2_data')) {
        localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
          version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
        }));
      }
    });
  });

  test('regroups a two-bar riff and runs an ungraded echo workout with its own tempo', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/exercises');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('More actions · Rhythmic Displacement').click();
    await button('Duplicate').click();
    await page.getByLabel('Exercise title').fill('Seven in two bars');
    await page.locator('summary').filter({ hasText: 'Arrangement' }).click();
    await page.getByLabel('Bar 1 · Numerator').selectOption('7');
    await page.getByLabel('Bar 1 · Denominator').selectOption('8');
    const accents = page.locator('summary').filter({ hasText: 'Accent groups' });
    await accents.click();
    await page.getByLabel('Bar 1 · Accent groups', { exact: true }).fill('3+2+2');
    await button('Add bar').click();
    await accents.nth(1).click();
    await expect(page.getByLabel('Bar 2 · Accent groups', { exact: true })).toHaveValue('3+2+2');
    await page.getByLabel('Steps', { exact: true }).fill('14');
    await page.getByLabel('Shift (steps)').fill('3');
    await page.locator('summary').filter({ hasText: 'Playback and sequence' }).click();
    await page.getByLabel('Count-In · Bars').fill('0');
    await page.getByLabel('Listen and echo').check();
    await button('Save').click();
    await button('More actions · Seven in two bars').click();
    await button('Add to workout').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Saved Routines').selectOption({ label: 'New Routine' });
    await expect(dialog.getByLabel('Default tempo (BPM)')).toBeDisabled();
    await dialog.getByRole('checkbox', { name: 'Override exercise tempo' }).check();
    await dialog.getByLabel('Default tempo (BPM)').fill('165');
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await gotoAppRoute(page, '#/workouts');
    await chooseSavedRoutine(page, 'Seven in two bars');
    await page.getByRole('button', { name: /^Run / }).click();
    await expect(page.getByText('7/8', { exact: true })).toBeVisible();
    await expect(page.getByText('3+2+2', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Tempo (BPM) · 1/4')).toHaveValue('165');
    await button('Play').click();
    await expect(page.getByText('Play it back', { exact: true })).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('Listen', { exact: true })).toBeVisible({ timeout: 8000 });
    await button('Stop').click();
    await expect(page.locator('main')).not.toContainText(/accuracy|missed|streak/i);
    errors.assertClean();
  });

  test('the old link opens ungraded displacement on portrait and landscape screens', async ({ page }) => {
    await gotoAppRoute(page, '#/exercises?tab=rhythmic-displacement');
    await expect(page.getByRole('heading', { name: 'Rhythmic Displacement', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tap Hit (Space)' })).toHaveCount(0);
    for (const [width, height] of [[390, 844], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      await expect(page.getByRole('button', { name: 'Change exercise' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const audit = await new AxeBuilder({ page }).include('#main-content')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(audit.violations).toEqual([]);
    }
  });

  test('desktop displacement plays without requesting guitar input or grading attacks', async ({ page }) => {
    await installDesktopHarness(page);
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/exercises?tab=rhythmic-displacement');
    await page.getByLabel('Tempo (BPM) · 1/4').fill('180');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByText('Repetitions · 1')).toBeVisible();
    await page.getByRole('button', { name: 'Change exercise' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Harmonic Heatmap', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Harmonic Heatmap', level: 1 })).toBeVisible();
    expect((await getTauriInvocations(page)).map((call) => call.cmd)).not.toContain('start_audio_engine');
    errors.assertClean();
  });
});

for (const desktop of [false, true]) {
  test(`original Gallop grids and transport stay intact on ${desktop ? 'desktop IPC' : 'web'}`, async ({ page }) => {
    if (desktop) await installDesktopHarness(page);
    const errors = attachErrorWatchers(page);
    await gotoAppRoute(page, '#/exercises?tab=gallop-sync&pattern=reverse-gallop');
    await expect(page.getByRole('heading', { name: 'Reverse Gallop' })).toBeVisible();
    const patterns = page.getByRole('radiogroup', { name: 'Rhythm pattern' });
    const grid = page.getByLabel('Sixteenth-note grid');
    for (const [index, strokes] of ['D·DU', 'DUD·', 'D·D·', 'DUDU'].entries()) {
      await patterns.getByRole('radio').nth(index).click();
      await expect(grid.locator('span')).toHaveText([...strokes.repeat(4)]);
      await page.getByRole('button', { name: 'Start', exact: true }).click();
      if (desktop) {
        await emitTauriEvent(page, 'rhythm:step', {
          slotInBar: 0, barIndex: 0, audioTime: 1, barStartTime: 1, barDurationSec: 2,
        });
        await emitTauriEvent(page, 'rhythm:attack', { audioTime: 1.01, rawAudioTime: 1.01, strength: 0.45 });
        await expect(grid.locator('div').first()).toHaveClass(/grade_tight/);
      }
      await page.getByRole('button', { name: 'Stop', exact: true }).click();
    }
    if (desktop) {
      const toggles = (await getTauriInvocations(page)).filter((call) => call.cmd === 'set_metronome_running');
      expect(toggles.filter((call) => call.args?.playing)).toHaveLength(4);
    }
    errors.assertClean();
  });
}
