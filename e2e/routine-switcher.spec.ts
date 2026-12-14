import { expect, test, type Page } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page, hasTouch }) => {
  await stubExternalNetwork(page);
  await page.addInitScript((globalRigEnabled) => {
    const key = 'guitarist_tools_v2_data';
    if (localStorage.getItem(key)) return;
    const customWorkouts = Array.from({ length: 52 }, (_, i) => ({
      id: `routine-${i}`,
      name: ['Fundamentals', 'Repertoire'][i] ?? `Study ${i - 1}`,
      description: '',
      instrument: 'guitar',
      updatedAt: new Date(Date.now() - i * 60_000).toISOString(),
      blocks: [{
        id: `block-${i}`, exerciseId: `exercise-${i}`, mode: 'timer', category: 'custom',
        title: ['7-String Permutations', 'Practice the bridge'][i] ?? 'Alternate picking',
        durationMin: [20, 3][i] ?? 10, defaultBpm: 80, subdivision: 1, beatsPerBar: 4, cues: [],
        widget: i === 1 ? { type: 'song', songTitle: 'Corcovado', artist: 'Jobim' } : { type: 'timer' },
      }],
    }));
    localStorage.setItem(key, JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' }, globalRigEnabled,
      activeTodayWorkoutId: 'routine-0', customWorkouts,
      sessions: [{
        id: 'session', workoutId: 'routine-1', workoutName: 'Repertoire',
        dateIso: new Date().toISOString(), durationSec: 180, completedBlockIds: ['block-1'],
      }],
    }));
  }, hasTouch);
  await gotoAppRoute(page, '#/workouts');
});

function switcher(page: Page) {
  const region = page.getByRole('region', { name: 'Saved Routines' });
  return {
    toggle: page.getByRole('button', { name: /Routines/ }),
    name: page.getByRole('textbox', { name: 'Routine name' }),
    search: region.getByRole('searchbox', { name: 'Search routines, exercises or songs' }),
    sort: region.getByRole('combobox', { name: 'Sort routines' }),
    results: region.getByRole('button').filter({ hasText: /Fundamentals|Repertoire|Study \d+/ }),
    region,
  };
}

test('keyboard search finds exercise and song matches without changing Today', async ({ page }) => {
  const { toggle, name, search, results, region } = switcher(page);
  await expect(name).toHaveValue('Fundamentals');
  await toggle.press('Enter');
  await expect(search).toBeFocused();
  await search.fill('no such routine');
  await expect(region.getByText('No matching routines')).toBeVisible();
  await search.fill('corcovado');
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('Repertoire');
  await search.press('ArrowDown');
  await expect(results).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(name).toHaveValue('Fundamentals');

  await toggle.press('Enter');
  await search.fill('Jobim');
  await search.press('Enter');
  await expect(region).toBeHidden();
  await expect(name).toHaveValue('Repertoire');
  await expect(page.getByRole('button', { name: 'Use Today' })).toBeVisible();

  await toggle.click();
  await search.fill('permutations');
  await expect(results).toContainText('7-String Permutations');
  await expect(results.locator('mark')).toHaveText('Permutations');
  await search.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(name).toHaveValue('Fundamentals');
  await expect(page.getByText('Active Today', { exact: true })).toBeVisible();
});

test('sorting and pinning surface routines independently of the active editor', async ({ page }) => {
  const { toggle, sort, results, region, name } = switcher(page);
  await toggle.click();
  await expect(results).toHaveCount(52);
  await expect(results.first()).toContainText('Repertoire');
  await sort.selectOption('name');
  await expect(results.first()).toContainText('Fundamentals');
  await sort.selectOption('short');
  await expect(results.first()).toContainText('Repertoire');
  await sort.selectOption('long');
  await expect(results.first()).toContainText('Fundamentals');
  await sort.selectOption('recent');
  const readRoutines = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).customWorkouts);
  const before = await readRoutines();
  await region.getByRole('button', { name: 'Pin Study 30', exact: true }).click();
  await expect(results.first()).toContainText('Study 30');
  await page.reload();
  await expect(name).toHaveValue('Fundamentals');
  await toggle.click();
  await expect(results.first()).toContainText('Study 30');
  expect(await readRoutines()).toEqual(before);
  await region.getByRole('button', { name: 'Unpin Study 30', exact: true }).click();
  await expect(results.first()).toContainText('Repertoire');
});

test('Today finds a song by artist and opens the routine without changing the active plan', async ({ page }) => {
  await gotoAppRoute(page, '#/');
  const search = page.getByRole('searchbox', { name: 'Search routines, exercises or songs' });
  await search.fill('jobim');
  await expect(page.getByText(/Practice the bridge · Corcovado · Jobim/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Edit.*Study 2/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Edit.*Repertoire/ }).click();
  await expect(switcher(page).name).toHaveValue('Repertoire');
  await expect(page.getByRole('button', { name: 'Use Today' })).toBeVisible();
});

test('closing the switcher preserves the exercise filter and scope', async ({ page }) => {
  const palette = page.getByRole('searchbox', { name: 'Search exercises', exact: true });
  await palette.fill('displacement');
  const { toggle, search } = switcher(page);
  await toggle.click();
  await expect(palette).toBeHidden();
  await search.fill('repertoire');
  await search.press('Enter');
  await expect(palette).toHaveValue('displacement');
  await expect(page.getByRole('button', { name: /Add · Rhythmic Displacement/ })).toBeVisible();
});

test.describe('phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

  test('the last routine and pin stay reachable above the bottom navigation', async ({ page }) => {
    const { toggle, sort, results, region, name } = switcher(page);
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Builder', level: 1 })).toBeVisible();
    await toggle.tap();
    await sort.selectOption('name');
    const last = results.last();
    await expect(last).toContainText('Study 50');

    // Only scroll the results, so the page header and rig stay at their original positions.
    await last.evaluate(button => {
      let list = button.parentElement;
      while (list && !/auto|scroll/.test(getComputedStyle(list).overflowY)) list = list.parentElement;
      if (!list || list.scrollHeight <= list.clientHeight) throw new Error('Expected a scrollable routine list');
      list.scrollTop = list.scrollHeight;
    });
    const pin = region.getByRole('button', { name: 'Pin Study 50', exact: true });
    for (const target of [last, pin]) {
      await expect.poll(() => target.evaluate(button => {
        const rect = button.getBoundingClientRect();
        const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return window.scrollY === 0 && rect.top >= 0 && rect.bottom < nav.top && button.contains(hit);
      })).toBe(true);
    }
    await last.tap();
    await expect(name).toHaveValue('Study 50');
  });
});
