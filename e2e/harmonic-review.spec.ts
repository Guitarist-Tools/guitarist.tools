import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

for (const [width, height] of [[1280, 820], [390, 844], [844, 390]] as const) {
  test(`Advanced Statistics shows saved ungraded harmonic analysis at ${width} × ${height}`, async ({ page }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    await initTheme(page, width === 390 ? 'light' : 'dark');
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      const activity = {
        id: 'analysis', itemId: 'custom-1', title: 'My melody', exerciseType: 'study',
        startedAtIso: new Date(Date.now() - 60000).toISOString(), endedAtIso: new Date().toISOString(),
        source: 'exercise', category: 'chords', durationSec: 60,
        metrics: {
          bpm: 80, completedCycles: 3, studyRevision: 'rev-one', harmonicSummary: { positions: [
            { index: 0, symbol: 'Dm7', rootPc: 2, tones: [[5, 1, 1250]] },
            { index: 1, symbol: 'G7', rootPc: 7, tones: [[5, 0, 750], [1, 1, 500]] },
          ] },
        },
      };
      localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
        version: 2, workspaceMode: { profile: 'advanced', instrument: 'guitar' },
        practiceActivities: [
          activity,
          { ...activity, id: 'older-study', title: 'Original melody', endedAtIso: new Date(Date.now() - 10000).toISOString(),
            metrics: { bpm: 60.75, studyRevision: 'rev-zero' } },
          { ...activity, id: 'different-study', title: 'Other melody', itemId: 'custom-2', metrics: { bpm: 120 } },
          { ...activity, id: 'legacy-caged', itemId: 'exercise:caged-shapes:0', exerciseType: 'caged-shapes',
            title: 'CAGED Shapes', category: 'fretboard', metrics: { accuracyPct: 52, misses: 4 } },
          { ...activity, id: 'tab-play', title: 'Evening theme', itemId: 'tab:abc:1', source: 'tab',
            exerciseType: undefined, category: 'tabs', metrics: { speedPct: 85 } },
        ],
      }));
    });
    await gotoAppRoute(page, '#/statistics');
    const main = page.getByRole('main');
    await expect(main).toContainText('My melody');
    await expect(main).toContainText('Repetitions 3');
    await expect(main).toContainText('80 BPM');
    await expect(main).toContainText('Evening theme');
    await expect(main).not.toContainText(/mastery|accuracy|weak spot|CAGED|52%|misses/i);
    await assertLayoutAndControlGeometry(page, 'Advanced statistics');
    const source = page.getByRole('combobox', { name: 'Source' });
    await source.selectOption('exercise');
    await page.getByRole('combobox', { name: 'Filter by exercise' }).selectOption({ label: 'My melody' });
    const history = main.getByRole('list', { name: 'Practice history' });
    await expect(history.getByRole('listitem')).toHaveCount(2);
    await expect(history).toContainText('Original melody');
    await expect(history).not.toContainText('Other melody');
    await expect(main).toContainText('60.75 BPM');
    await expect(main).toContainText('80 BPM');
    await assertLayoutAndControlGeometry(page, 'Study tempo history');
    await source.selectOption('analysis');
    await expect(main).not.toContainText('Evening theme');
    await page.getByRole('button', { name: 'Harmonic heatmap' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('row', { name: 'F 1 2s' })).toBeVisible();
    const choice = dialog.getByRole('combobox', { name: 'Chord progression' });
    await choice.selectOption({ label: '2 · G7' });
    await expect(dialog.getByRole('row', { name: 'F ♭7 0 0.75s' })).toBeVisible();
    await expect(dialog.getByRole('row', { name: /C♯.*1.*0.5s/ })).toBeVisible();
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(result.violations.filter(({ impact }) => impact === 'serious' || impact === 'critical')).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    errors.assertClean();
  });
}
