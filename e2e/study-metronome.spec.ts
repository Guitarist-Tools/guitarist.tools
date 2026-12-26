import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({ version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' } }));
    }
  });
});

function controls(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const pulses = page.getByRole('group', { name: 'Pulse pattern' });
  const combo = (name: string) => page.getByRole('combobox', { name, exact: true });
  return { button, field, pulses, combo };
}

test('Space follows study playback, keeps the mix and respects focus and shortcut help', async ({ page }) => {
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-displacement');
  const { button, field } = controls(page);
  const practice = button('Metronome');
  await practice.click();
  await page.keyboard.down('Space');
  await expect(button('Pause')).toBeVisible();
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await expect(button('Pause')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await expect(button('Stop')).toBeVisible();

  await field('Click').press('Space');
  await expect(field('Click')).not.toBeChecked();
  await expect(button('Play')).toBeVisible();
  await page.getByRole('main').press('Shift+Space');
  await expect(button('Play')).toBeVisible();
  await page.keyboard.press('Shift+Slash');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await help.getByText('Play / Pause', { exact: true }).click();
  await page.keyboard.press('Space');
  await expect(button('Play')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('main').press('Space');
  await expect(button('Pause')).toBeVisible();
  await expect(field('Click')).not.toBeChecked();
  await expect(field('Play backing')).toBeChecked();
  await button('Stop').click();
});

test('a standalone saved metronome opens in full and keeps one transport', async ({ page }) => {
  await gotoAppRoute(page, '#/exercises');
  const { button, field, pulses, combo } = controls(page);
  await button('New exercise').click();
  await field('Exercise title').fill('Offbeat practice');
  await button('Metronome').click();
  const sound = combo('Normal');
  const tone = combo('Accent');
  await expect(tone).toHaveValue('');
  await sound.selectOption('clave-low');
  await tone.selectOption('clave-african');
  const normalBox = await sound.boundingBox();
  const accentBox = await tone.boundingBox();
  expect(normalBox!.y).toBeCloseTo(accentBox!.y, 0);
  expect(normalBox!.x + normalBox!.width).toBeLessThan(accentBox!.x);
  await combo('Note value').selectOption('eighth');
  await combo('Accent pattern').selectOption('bar');
  await pulses.first().locator('[data-tick="0"]').click();
  await expect(pulses.last().locator('[data-tick="0"]')).toHaveAttribute('data-state', 'off');
  await button('Save').first().click();
  await expect(button('Offbeat practice')).toBeVisible();
  await page.reload();
  await button('Offbeat practice').click();
  await expect(button('Metronome')).toHaveAttribute('aria-expanded', 'true');
  await expect(sound).toBeVisible();
  await expect(pulses.getByRole('button')).toHaveCount(8);
  await expect(pulses.locator('[data-tick="0"]')).toHaveAttribute('data-state', 'off');
  await expect(button('Metronome').locator('svg[aria-hidden="true"]')).toBeVisible();
  await button('Metronome').click();
  await expect(pulses).toHaveCount(0);
  await expect(sound).toHaveCount(0);
  await expect(button('Increase tempo by 5 BPM')).toBeVisible();
  await button('Metronome').click();
  await expect(sound).toHaveValue('clave-low');
  await expect(tone).toHaveValue('clave-african');
  await tone.selectOption('');
  await sound.selectOption('clave-meinl');
  await expect(tone).toHaveValue('');
  await button('Reset · Metronome').click();
  await expect(sound).toHaveValue('clave-low');
  await expect(tone).toHaveValue('clave-african');
  await expect(combo('Note value')).toHaveValue('eighth');
  await expect(combo('Accent pattern')).toHaveValue('bar');
  const secondBeat = pulses.locator('[data-tick="24"]');
  await secondBeat.click();
  await expect(secondBeat).toHaveAttribute('data-state', 'accent');
  await combo('Accent pattern').selectOption('none');
  await expect(secondBeat).toHaveAttribute('data-state', 'normal');
  await expect(pulses.locator('[data-tick="0"]')).toHaveAttribute('data-state', 'off');
  await expect(button('Remove · Metronome')).toHaveCount(0);
  await button('Increase tempo by 5 BPM').click();
  await expect(field('Tempo (BPM) · 1/4')).toHaveValue('85');
  await field('Tempo (BPM) · 1/4').fill('160');
  await button('Play').click();
  await expect(pulses.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(page.getByText('Repetitions · 2', { exact: true })).toBeVisible();
  await button('Pause').click();
  const history = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).practiceActivities);
  await expect.poll(history).toHaveLength(1);
  const [take] = await history();
  await button('Play').click();
  await expect(page.getByText('Repetitions · 3', { exact: true })).toBeVisible();
  await button('Stop').click();
  await expect(pulses.locator('[aria-current="step"]')).toHaveCount(0);
  await expect.poll(history).toMatchObject([{ id: take.id, metrics: { completedCycles: 2, bpm: 160 } }]);
});

test('saved exercise keeps group clicks and lets the player fill, mute and restore them', async ({ page }) => {
  await gotoAppRoute(page, '#/exercises');
  const { button, field, pulses, combo } = controls(page);
  const groups = page.getByRole('textbox', { name: 'Accent groups', exact: true });
  const states = () => pulses.first().getByRole('button').evaluateAll(dots => dots.map(dot => dot.dataset.state));
  const enter = async (text: string) => {
    await groups.fill(text);
    await groups.press('Enter');
  };

  await button('New exercise').click();
  await field('Exercise title').fill('Grouped quarters');
  await button('Metronome').click();
  const accent = combo('Accent pattern');
  await expect(accent.locator('option:checked')).toHaveText('Every group');
  await expect(accent.locator('option')).toHaveText([
    'Bar downbeat', 'None', 'Every group', 'Every 2 groups', 'Every 3 groups',
    'Every 4 groups', 'Every 5 groups', 'Every 6 groups',
  ]);
  await enter('3,1');
  await expect(groups).toHaveValue('3+1');
  expect(await states()).toEqual(['accent', 'off', 'off', 'accent']);
  await accent.selectOption('bar');
  const downbeat = ['accent', 'off', 'off', 'normal'];
  expect(await states()).toEqual(downbeat);
  await button('Save').first().click();
  await expect(button('Grouped quarters')).toBeVisible();

  await page.reload();
  await button('Grouped quarters').click();
  await expect(button('Metronome')).toHaveAttribute('aria-expanded', 'true');
  expect(await states()).toEqual(downbeat);
  await expect(groups).toHaveValue('3+1');
  for (const [command, state] of [['x', 'normal'], ['0', 'off']] as const) {
    await enter(command);
    expect(await states()).toEqual(Array(4).fill(state));
    await enter('3+1');
    expect(await states()).toEqual(downbeat);
  }
  await enter('1');
  await expect(groups).toHaveValue('1+1+1+1');
  expect(await states()).toEqual(['accent', 'normal', 'normal', 'normal']);
});

test('practice accessory follows 9/8 displacement without changing its saved settings', async ({ page }) => {
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-displacement');
  const { button, field, pulses, combo } = controls(page);
  await expect(pulses).toHaveCount(0);
  await button('Metronome').click();
  await expect(pulses.getByRole('button')).toHaveCount(9);
  await expect(pulses.locator('[data-state="accent"]')).toHaveCount(4);
  await combo('Note value').selectOption('sixteenth');
  await expect(pulses.getByRole('button')).toHaveCount(18);
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Controls').click();
  await assertLayoutAndControlGeometry(page, 'Exercise metronome', { maxSelectHeightPx: 50 });
  await field('Click').uncheck();
  await expect(field('Play backing')).toBeChecked();
  await field('Play backing').uncheck();
  await field('Click').check();
  await button('Metronome').click();
  await expect(pulses).toHaveCount(0);
  await expect(field('Play backing')).not.toBeChecked();
  await expect(field('Click')).toBeChecked();
  await button('Metronome').click();
  await expect(combo('Note value')).toHaveValue('sixteenth');
  await expect(button('Remove · Metronome')).toHaveCount(0);
  await button('Reset · Metronome').click();
  await expect(combo('Note value')).toHaveValue('beat');
  await expect(field('Play backing')).not.toBeChecked();
  await page.reload();
  await button('Controls').click();
  await expect(button('Metronome')).toBeVisible();
  await expect(pulses).toHaveCount(0);
});

test('opening, editing and hiding the pattern keeps a TAB exercise playing with its current mix', async ({ page }) => {
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-articulation');
  const { button, field, pulses, combo } = controls(page);
  await field('Click').uncheck();
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await button('Metronome').click();
  await combo('Note value').selectOption('eighth');
  await button('Metronome').click();
  await expect(pulses).toHaveCount(0);
  await expect(button('Pause')).toBeVisible();
  await expect(field('Click')).not.toBeChecked();
  await button('Metronome').click();
  await expect(combo('Note value')).toHaveValue('eighth');
  await button('Reset · Metronome').click();
  await expect(field('Click')).not.toBeChecked();
  await expect(button('Pause')).toBeVisible();
  await button('Stop').click();
});
