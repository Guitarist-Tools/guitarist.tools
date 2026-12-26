import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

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

async function expectContainedResults(page: Page) {
  // Last Played adds an absolute screen-reader label to every row.
  await expect(switcher(page).results).toHaveCount(52);
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollHeight - document.body.offsetHeight,
  )).toBeLessThanOrEqual(1);
}

async function expectLastRowReachable(page: Page, landscapeInset = 0) {
  const { region, results } = switcher(page);
  await expect(results.last()).toContainText('Study 50');
  await expect(region.getByRole('button', { name: 'Pin Study 50', exact: true })).toHaveCount(1);
  await expect.poll(() => region.getByRole('list').evaluate((list, inset) => {
    // Scroll only the results, even if the banner just moved the list.
    if (list.scrollHeight <= list.clientHeight) return false;
    list.scrollTop = list.scrollHeight;
    const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
    const portrait = nav.width > nav.height;
    if (portrait && window.scrollY !== 0) return false;
    const bottom = portrait ? nav.top : window.innerHeight - inset;
    const buttons = list.querySelectorAll('li:last-child button');
    return buttons.length === 2 && Array.from(buttons).every(button => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return rect.top >= list.getBoundingClientRect().top && rect.bottom < bottom && button.contains(hit);
    });
  }, landscapeInset)).toBe(true);
}

for (const theme of ['dark', 'light'] as const) {
  test(`keyboard focus stays visible when a pin moves to the top in ${theme} mode`, async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await initTheme(page, theme);
    await page.reload();
    const { toggle, search, region, results } = switcher(page);
    await toggle.press('Enter');
    await search.press('ArrowUp');
    await page.keyboard.press('Tab');
    await expect(region.getByRole('button', { name: 'Pin Study 50' })).toBeFocused();
    await page.keyboard.press('Enter');
    const pinned = region.getByRole('button', { name: 'Unpin Study 50' });
    await expect(results.first()).toContainText('Study 50');
    await expect(pinned).toBeFocused();
    await expect(pinned).toBeInViewport({ ratio: 1 });
    await expect(pinned).toHaveCSS('outline-style', 'solid');
    await expect.poll(() => pinned.evaluate(button => {
      const style = getComputedStyle(button);
      return style.outlineColor === style.color && style.outlineColor !== style.backgroundColor;
    })).toBe(true);
    errors.assertClean();
    const audit = await new AxeBuilder({ page })
      .include('#main-content')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(audit.violations).toEqual([]);
  });
}

test('browse routines beside the editor after opening a routine link', async ({ page }) => {
  await gotoAppRoute(page, '#/workouts?id=routine-0');
  const { toggle, name, region, results, sort } = switcher(page);
  await toggle.click();
  await sort.selectOption('name');
  const repertoire = results.filter({ hasText: 'Repertoire' });
  const fundamentals = results.filter({ hasText: 'Fundamentals' });
  await repertoire.click();
  await expect(page).toHaveURL(/\/workouts$/);
  await expect(name).toHaveValue('Repertoire');
  await expect(page.getByText('Practice the bridge', { exact: true })).toBeVisible();
  await expect(repertoire).toHaveAttribute('aria-current', 'true');
  await expect(fundamentals).toContainText('Today');
  await expect(sort).toHaveValue('name');

  await fundamentals.click();
  await expect(name).toHaveValue('Fundamentals');
  await expect(page.getByText('7-String Permutations', { exact: true })).toBeVisible();
  await expect(fundamentals).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await expect(region).toBeHidden();
  await expect(toggle).toBeFocused();
});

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
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('Jobim');
  await expect(name).toHaveValue('Repertoire');
  await expect(page.getByRole('button', { name: 'Use Today' })).toBeVisible();

  await search.fill('permutations');
  await expect(results).toContainText('7-String Permutations');
  await expect(results.locator('mark')).toHaveText('Permutations');
  await search.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(results).toBeFocused();
  await expect(name).toHaveValue('Fundamentals');
  await expect(page.getByText('Active Today', { exact: true })).toBeVisible();
  await toggle.click();
  await expect(region).toBeHidden();
});

test('sorting and pinning surface routines independently of the active editor', async ({ page }) => {
  const { toggle, sort, results, region, name } = switcher(page);
  await toggle.click();
  await expectContainedResults(page);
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

test('closing the switcher keeps quick add ready on the selected routine', async ({ page }) => {
  const quickAdd = page.getByRole('combobox', { name: 'Quick add exercise, tab, or song…' });
  await quickAdd.fill('displacement');
  const { toggle, search, region } = switcher(page);
  await toggle.click();
  await search.fill('repertoire');
  await search.press('Enter');
  await region.getByRole('button', { name: 'Close' }).click();
  await expect(region).toBeHidden();
  await expect(quickAdd).toBeVisible();
  await quickAdd.click();
  await expect(page.getByRole('option', { name: /Rhythmic Displacement/ })).toBeVisible();
});

test('selection reveals the editor when a narrow window only fits the list', async ({ page }) => {
  const { toggle, region, results, name } = switcher(page);
  await toggle.click();
  await page.setViewportSize({ width: 820, height: 900 });
  await expect(name).toBeHidden();
  await results.first().click();
  await expect(region).toBeHidden();
  await expect(name).toHaveValue('Repertoire');
});

test.describe('phone', () => {
  // Keep the mocked update check interceptable after reloading in WebKit.
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });

  test('the last routine and pin stay reachable above the bottom navigation', async ({ page }) => {
    const { toggle, sort, results, name } = switcher(page);
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Builder', level: 1 })).toBeVisible();
    await toggle.tap();
    await expectContainedResults(page);
    await sort.selectOption('name');
    await expectLastRowReachable(page);
    await results.last().tap();
    await expect(name).toHaveValue('Study 50');
  });

  test('a late update banner leaves the last row above the nav without a page scroll', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    const { promise: ready, resolve: showUpdate } = Promise.withResolvers<void>();
    await page.route('**/releases/latest', async route => {
      await ready;
      await route.fulfill({ json: { tag_name: 'v99.1.0' } });
    });
    await page.reload();
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    const { toggle, sort } = switcher(page);
    await toggle.tap();
    await sort.selectOption('name');
    await expectLastRowReachable(page);
    showUpdate();
    await expect(page.locator('[data-update-banner]')).toBeVisible();
    await expectLastRowReachable(page);
    errors.assertClean();
  });

  for (const [width, height] of [[852, 393], [568, 320]] as const) {
    test(`landscape keeps results and pins above the safe inset at ${width}×${height}`, async ({ page }) => {
      const errors = attachErrorWatchers(page);
      await page.setViewportSize({ width, height });
      if (width === 852) {
        await page.route('**/releases/latest', route => route.fulfill({ json: { tag_name: 'v99.1.0' } }));
        await page.reload();
        await expect(page.locator('[data-update-banner]')).toBeVisible();
      }
      await page.evaluate(() => document.documentElement.style.setProperty('--android-safe-bottom', '21px'));
      await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
      const { toggle, region, results, name } = switcher(page);
      await toggle.tap();
      await expectContainedResults(page);
      await expectLastRowReachable(page, 21);
      // At the page's scroll limit a rounding error can shrink the list on every frame.
      const drift = await region.getByRole('list').evaluate(async list => {
        const height = list.getBoundingClientRect().height;
        for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
        return Math.abs(list.getBoundingClientRect().height - height);
      });
      expect(drift).toBeLessThan(1);
      await results.last().tap();
      await expect(name).toHaveValue('Study 50');
      errors.assertClean();
    });
  }
});
