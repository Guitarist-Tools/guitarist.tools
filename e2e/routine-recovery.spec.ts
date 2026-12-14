import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test('a malformed routine cannot reset local history on autosave', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  const saved = {
    version: 2, activeTodayWorkoutId: 'keep', lastBpmByExercise: { scales: 99 },
    customWorkouts: [
      { id: 'keep', name: 'Practice set', description: '', blocks: [], updatedAt: '2026-12-01' },
      { id: 'linked', name: 'Studies', instrument: 'guitar', blocks: [{ id: 'study' }] },
    ],
    sessions: [{
      id: 'log', workoutId: 'keep', workoutName: 'Practice set', dateIso: '2026-12-01T10:00:00Z',
      durationSec: 30, completedBlockIds: [],
    }],
  };
  await page.addInitScript(data => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      ...data, customWorkouts: [null, data.customWorkouts[0], {
        ...data.customWorkouts[1], instrument: 'piano', blocks: [{
          id: 'study', libraryExerciseId: 'study-guitar-guide', durationMin: 5,
          widget: { type: 'study', instrument: 'guitar' },
        }],
      }],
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

for (const [action, raw] of [['restore', '{"version":2,'], ['reset', '{"version":99}']] as const) {
  test(`unreadable web data survives a page flush until an explicit ${action}`, async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    const key = 'guitarist_tools_v2_data';
    await page.addInitScript(({ key, raw }) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
    }, { key, raw });
    await gotoAppRoute(page, '#/workouts');
    const warning = page.getByRole('alert').filter({ hasText: 'Autosave is paused' });
    await expect(warning).toBeVisible();
    await page.getByRole('textbox', { name: 'Routine name' }).fill('Temporary edit');
    await expect(page.getByText('Changes auto-save locally')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    const read = () => page.evaluate(key => localStorage.getItem(key), key);
    expect(await read()).toBe(raw);

    await gotoAppRoute(page, '#/settings');
    const dialog = page.getByRole('dialog');
    if (action === 'restore') {
      const data = { version: 2, customWorkouts: [{ id: 'restored', name: 'Recovered', blocks: [] }] };
      await page.locator('input[type=file][aria-label="Import JSON"]').setInputFiles({
        name: 'backup.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ app: 'guitarist.tools', schemaVersion: 2, data })),
      });
      await dialog.getByRole('button', { name: 'Import JSON' }).click();
    } else {
      await page.getByRole('button', { name: 'Reset everything' }).click();
      await dialog.getByRole('button', { name: 'Reset everything' }).click();
    }
    await expect(warning).toHaveCount(0);
    await expect.poll(read).toContain(action === 'restore' ? 'Recovered' : 'preset-classic-daily');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(warning).toHaveCount(0);
    errors.assertClean();
  });
}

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
