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

  // The tab and a separate metronome are both visible. Only the tab should play.
  await expect(button('Play')).toBeVisible();
  await button('Pause').click();
  await heading.click();
  await page.keyboard.press('Space');
  await expect(page.getByTitle('Pause playback (Space)')).toBeVisible();
  await expect(button('Start')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await expect(button('Start Timer')).toBeVisible();

  await steps.getByRole('button', { name: /Hammer-ons/ }).click();
  await button('Practice metronome').click();
  await page.keyboard.press('Space');
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Start')).toBeVisible();

  await steps.getByRole('button', { name: /Articulation/ }).click();
  await expect(button('Play')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Pause')).toHaveCount(2);
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await expect(button('Stop')).toBeVisible();
  await expect(button('Pause')).toHaveCount(1);
});
