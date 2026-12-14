import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function openEditor(page: Page, id = 'new') {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
  });
  await gotoAppRoute(page, '#/exercises?edit=' + id);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const choose = async (...names: string[]) => {
    for (const name of names) await button(name).click();
  };
  return { button, field, choose };
}

test('a blank exercise is silent and module badges follow attachments in all three views', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const { button } = await openEditor(page);
  const badges = page.getByRole('group', { name: 'Modules', exact: true });
  const title = '7-String Permutations - Full Neck (Continuous, 22 Frets)';
  await page.getByLabel('Exercise title').fill(title);
  await expect(badges).toHaveCount(0);
  await expect(button('Play')).toHaveCount(0);
  await page.locator('summary').filter({ hasText: 'Playback and sequence' }).click();
  await expect(page.getByLabel('Count-In · Bars')).toHaveValue('0');
  await expect(page.getByRole('checkbox', { name: /rhythmic grid/i })).toHaveCount(0);
  await button('Save').click();
  await button(title).click();
  await expect(button('Play')).toHaveCount(0);
  await button('Practice metronome').click();
  await button('Play').click();
  await expect(page.locator('[data-tick][aria-current="step"]')).toHaveCount(1);
  await button('Remove · Practice metronome').click();
  await expect(button('Pause')).toHaveCount(0);
  await expect(button('Play')).toHaveCount(0);
  await button('Practice metronome').click();
  await page.reload();
  await expect(button('Practice metronome')).toBeVisible();
  await expect(button('Play')).toHaveCount(0);
  await button('Edit').click();
  await button('Metronome').click();
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await button('Remove · Metronome').click();
  await expect(button('Pause')).toHaveCount(0);
  await expect(button('Play')).toHaveCount(0);
  await button('Tabs').click();
  await expect(button('Play')).toBeVisible();
  await expect(badges).toHaveCount(0);
  await button('Metronome').click();
  await expect(badges.locator('span')).toHaveText(['Tabs', 'Metronome']);
  await button('Remove · Metronome').click();
  await expect(badges).toHaveCount(0);
  await button('Metronome').click();
  await button('Save').first().click();
  await expect(page.getByRole('listitem').filter({ has: button(title) }).getByRole('group', { name: 'Modules' })
    .locator('span')).toHaveText(['Tabs', 'Metronome']);
  await button(title).click();
  await expect(badges.locator('span')).toHaveText(['Tabs', 'Metronome']);
  await page.setViewportSize({ width: 390, height: 844 });
  await assertLayoutAndControlGeometry(page, title);
  const heading = page.getByRole('heading', { name: title, level: 1 });
  const bottom = await heading.evaluate(el => el.getBoundingClientRect().bottom);
  expect(await badges.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(bottom);
  errors.assertClean();
});

test('canceling a template change keeps edits in an inactive module', async ({ page }) => {
  const { choose, field } = await openEditor(page);
  await choose('Melody');
  await field('Pattern').fill('6 5 4 3 2 1');
  await choose('Melody');
  const template = page.getByRole('combobox', { name: 'Template', exact: true });
  await template.selectOption('study-guitar-guide');
  const dialog = page.getByRole('dialog', { name: 'Template' });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(template).toHaveValue('');
  await choose('Melody');
  await expect(field('Pattern')).toHaveValue('6 5 4 3 2 1');
});

for (const [first, second] of [['Rhythm', 'Melody'], ['Melody', 'Rhythm']] as const) {
  test(`restoring ${first} first keeps the grid and ${second} respects a later edit`, async ({ page }) => {
    const { choose, field } = await openEditor(page);
    const grid = field('Show rhythmic grid');
    await choose('Rhythm', 'Melody');
    await expect(grid).toBeChecked();
    await choose(first, second, first);
    await expect(grid).toBeChecked();
    await grid.uncheck();
    await choose(second);
    await expect(grid).not.toBeChecked();
    await choose(first, second, second, first);
    await expect(grid).not.toBeChecked();
  });
}

test('adding modules leaves explicitly hidden shared views off', async ({ page }) => {
  const { choose, field } = await openEditor(page);
  const board = field('Show fretboard');
  const grid = field('Show rhythmic grid');
  await choose('Chord progression');
  await board.check();
  await board.uncheck();
  await choose('Scale Explorer');
  await expect(board).not.toBeChecked();
  await choose('Melody');
  await grid.check();
  await grid.uncheck();
  await choose('Rhythm');
  await expect(grid).not.toBeChecked();
});

test('Undo restores Shift and Random while fresh modules reset them', async ({ page }) => {
  const { choose, field } = await openEditor(page);
  const shift = field('Shift (steps)');
  const random = field('Random');
  await choose('Rhythm', 'Melody');
  await shift.fill('3');
  await random.check();
  await choose('Rhythm', 'Melody', 'Rhythm', 'Melody');
  await expect(shift).toHaveValue('3');
  await expect(random).toBeChecked();
  await choose('Remove · Rhythm', 'Undo', 'Remove · Melody', 'Undo');
  await expect(shift).toHaveValue('3');
  await expect(random).toBeChecked();
  await choose('Remove · Rhythm', 'Remove · Melody', 'Rhythm', 'Melody');
  await expect(shift).toHaveValue('0');
  await expect(random).not.toBeChecked();
});

test('restoring a muted metronome respects a newer Click setting', async ({ page }) => {
  const { choose, field } = await openEditor(page);
  await page.locator('summary').filter({ hasText: 'Playback and sequence' }).click();
  await choose('Metronome');
  await field('Click').uncheck();
  await choose('Metronome');
  await field('Click').check();
  await choose('Metronome');
  await expect(field('Click')).toBeChecked();
});

test('toggling the Guide Tones chord progression leaves the exercise unchanged', async ({ page }) => {
  const { choose, button } = await openEditor(page, 'study-guitar-guide');
  await choose('Chord progression', 'Chord progression', 'Cancel');
  await expect(button('New exercise')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Unsaved exercise changes' })).toHaveCount(0);
});

for (const mobile of [false, true]) {
  test.describe(mobile ? 'portrait touch' : 'desktop', () => {
    if (mobile) test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

    test('keyboard removal and Undo return focus to a reachable module button', async ({ page }) => {
      const { choose, button } = await openEditor(page);
      await choose('Rhythm', 'Melody', 'Chord progression', 'Scale Explorer', 'Metronome', 'Tabs');
      const tabs = button('Tabs');
      if (mobile) await expect(page.locator('nav[data-mobile-nav="true"]')).toBeVisible();
      const expectReachable = async () => {
        await expect(tabs).toBeFocused();
        await expect.poll(() => tabs.evaluate(el => {
          const rect = el.getBoundingClientRect();
          const nav = document.querySelector('nav[data-mobile-nav="true"]')?.getBoundingClientRect();
          const bottom = nav?.height ? nav.top : innerHeight;
          return rect.top >= 0 && rect.bottom < bottom &&
            el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        })).toBe(true);
      };
      const remove = button('Remove · Tabs');
      await remove.scrollIntoViewIfNeeded();
      await remove.press('Enter');
      await expect(tabs).toHaveAttribute('aria-pressed', 'false');
      await expectReachable();
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
      await button('Undo').press('Enter');
      await expect(tabs).toHaveAttribute('aria-pressed', 'true');
      await expectReachable();
    });
  });
}

test('only active modules survive saving and reloading an exercise', async ({ page }) => {
  const { choose, button, field } = await openEditor(page);
  const title = 'Rhythm without melody';
  await field('Exercise title').fill(title);
  await choose('Rhythm', 'Melody');
  await field('Shift (steps)').fill('3');
  await field('Pattern').fill('6 5 4 3 2 1');
  await choose('Melody', 'Save', title);
  await expect(button('Edit')).toBeVisible();
  await page.reload();
  await choose('Edit');
  await expect(button('Rhythm')).toHaveAttribute('aria-pressed', 'true');
  await expect(field('Shift (steps)')).toHaveValue('3');
  await expect(button('Melody')).toHaveAttribute('aria-pressed', 'false');
  await choose('Melody');
  await expect(field('Pattern')).toHaveValue('1 2 3 5');
});
