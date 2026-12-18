import { expect, test } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test('Space follows the active workout player and leaves the countdown alone', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const block = {
      mode: 'timer', durationMin: 5, defaultBpm: 80, subdivision: 1, beatsPerBar: 4, cues: [],
    };
    const studyId = 'study-guitar-articulation';
    const blocks = [
      {
        ...block, id: 'riff', exerciseId: 'riff', title: 'Riff', category: 'rhythm',
        tab: 'e|--------|--------|\nB|--------|--------|\nG|--------|--------|\nD|--------|--------|\nA|--------|--------|\nE|-0--0---|-0--0---|',
      },
      {
        ...block, id: 'legato', exerciseId: 'legato', title: 'Hammer-ons', category: 'legato',
        widget: { type: 'legato', drillId: 'hammer-climb', baseFret: 7, stringIndex: 2 },
      },
      {
        ...block, id: 'study', exerciseId: studyId, title: 'Articulation', category: 'custom',
        widget: { type: 'study', studyId, revision: studyId + '-v2', instrument: 'guitar' },
      },
    ];
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, customWorkouts: [{ id: 'shortcuts', name: 'Playback', blocks }],
    }));
  });
  await gotoAppRoute(page, '#/session/shortcuts');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const heading = page.getByRole('heading', { level: 1 });
  const steps = page.getByTestId('session-header');

  // The exercise countdown starts paused until the user presses Start.
  // The tab and a separate metronome are both visible. Only the tab should play on Space.
  await expect(button('Play')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await heading.click();
  await page.keyboard.press('Space');
  await expect(page.getByTitle('Pause playback (Space)')).toBeVisible();
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();

  // Starting the metronome starts the exercise timer; stopping it pauses the timer (and vice versa).
  await steps.getByRole('button', { name: /Hammer-ons/ }).click();
  await expect(button('Start Timer')).toBeVisible();
  await button('Practice metronome').click();
  await page.keyboard.press('Space');
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  // Timer Pause stops the metronome
  await button('Pause').click();
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  // Timer Start starts the metronome
  await button('Start Timer').click();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  // Metronome Stop pauses the timer
  await page.keyboard.press('Space');
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();

  await steps.getByRole('button', { name: /Articulation/ }).click();
  await expect(button('Play')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Pause')).toHaveCount(1);
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toHaveCount(0);
});

test('CAGED Heatmap and Scale Heatmap bidirectionally sync Metronome and Timer Start/Pause', async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const base = {
      mode: 'timer', durationMin: 5, defaultBpm: 90, subdivision: 1, beatsPerBar: 4, cues: [],
    };
    const blocks = [
      {
        ...base,
        id: 'caged-heatmap',
        exerciseId: 'warmup-caged-eminor',
        title: 'CAGED Heatmap',
        category: 'caged',
        widget: { type: 'caged', drillMode: 'heatmap', keyIndex: 4, scaleType: 'minor-pentatonic' },
      },
      {
        ...base,
        id: 'scale-heatmap',
        exerciseId: 'scale-heatmap',
        title: 'Scale Heatmap',
        category: 'fretboard',
        widget: { type: 'scale-heatmap' },
      },
    ];
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, customWorkouts: [{ id: 'heatmap-sync', name: 'Heatmap Sync', blocks }],
    }));
  });

  await gotoAppRoute(page, '#/session/heatmap-sync');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const steps = page.getByTestId('session-header');

  // 1. CAGED Heatmap: Metronome Start <-> Timer Start, Metronome Stop <-> Timer Pause
  await expect(button('Start Timer')).toBeVisible();
  await button('Start').click();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  await button('Pause').click();
  await expect(button('Start Timer')).toBeVisible();
  await expect(button('Start')).toBeVisible();
  await button('Start Timer').click();
  await expect(button('Pause')).toBeVisible();
  await expect(button('Stop')).toBeVisible();
  await button('Stop').click();
  await expect(button('Start Timer')).toBeVisible();

  // 2. Scale Heatmap (AdvancedHeatmap): Metronome <-> Timer Start/Pause
  await steps.getByRole('button', { name: /Scale Heatmap/ }).click();
  await expect(button('Start Timer')).toBeVisible();
  const metBtn = button('Metronome');
  await expect(metBtn).toHaveAttribute('aria-pressed', 'false');
  await metBtn.click();
  await expect(metBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Pause')).toBeVisible();
  await button('Pause').click();
  await expect(metBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(button('Start Timer')).toBeVisible();
  await button('Start Timer').click();
  await expect(metBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Pause')).toBeVisible();
  await metBtn.click();
  await expect(metBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(button('Start Timer')).toBeVisible();
});
