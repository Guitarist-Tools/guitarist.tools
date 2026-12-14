import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test('a malformed routine cannot reset local history on autosave', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  const saved = {
    version: 2, activeTodayWorkoutId: 'keep', lastBpmByExercise: { scales: 99 },
    customWorkouts: [{ id: 'keep', name: 'Practice set', description: '', blocks: [], updatedAt: '2026-12-01' }],
    sessions: [{
      id: 'log', workoutId: 'keep', workoutName: 'Practice set', dateIso: '2026-12-01T10:00:00Z',
      durationSec: 30, completedBlockIds: [],
    }],
  };
  await page.addInitScript(data => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      ...data, customWorkouts: [null, ...data.customWorkouts],
    }));
  }, saved);

  await gotoAppRoute(page, '#/settings');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!))).toMatchObject(saved);
  await gotoAppRoute(page, '#/');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Practice set' })).toBeVisible();
  errors.assertClean();
});

test('an unnamed routine remains visible and editable in Today and Builder', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 2, activeTodayWorkoutId: 'keep',
      customWorkouts: [{ id: 'keep', name: 'Practice set', blocks: [] }, { id: 'draft', blocks: [] }],
    }));
  });

  await gotoAppRoute(page, '#/');
  await page.getByRole('button', { name: /Edit.*Untitled Routine/ }).click();
  await page.getByRole('button', { name: /Routines/ }).click();
  const switcher = page.getByRole('region', { name: 'Saved Routines' });
  await switcher.getByText('Untitled Routine', { exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Routine name' });
  await expect(name).toHaveValue('');
  await name.fill('Recovered');
  await page.getByRole('button', { name: 'Use Today' }).click();
  await gotoAppRoute(page, '#/');
  await expect(page.getByRole('heading', { name: 'Recovered' })).toBeVisible();
  errors.assertClean();
});
