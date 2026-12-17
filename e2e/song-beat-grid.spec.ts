import { expect, test, type Page } from '@playwright/test';
import type { BeatGrid, BeatMap } from '../src/tracks/types';
import {
  buildDeterministicWavBuffer, installDesktopHarness, MOCK_SONG_JOB_ID, MOCK_TRACKS_API_URL,
} from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

async function openEditor(page: Page) {
  await stubExternalNetwork(page);
  await installDesktopHarness(page, { initialStemIds: ['drums', 'bass'] });
  const base = MOCK_TRACKS_API_URL + '/jobs/' + MOCK_SONG_JOB_ID;
  const saves: BeatGrid[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(base + '/stems/*', route => route.fulfill({
    contentType: 'audio/wav', body: buildDeterministicWavBuffer(120, 8),
  }));
  let map: BeatMap = {
    engine: 'test', model: 'test', analyzed_at: '', version: 1, revision: 0, duration_seconds: 8,
    median_bpm: 120, min_bpm: 120, max_bpm: 120, dominant_beats_per_bar: 4, is_variable_tempo: false,
    segments: [], overrides: { tempo_multiplier: 1, offset_ms: 0, downbeat_shift: 0 },
    beats: Array.from({ length: 16 }, (_, i) => ({
      time: i / 2, beat_in_bar: i % 4 + 1, is_downbeat: i % 4 === 0, bar_index: Math.floor(i / 4),
      beats_per_bar: 4, local_bpm: 120,
    })),
  };
  await page.route(base + '/beat-map', async route => {
    if (route.request().method() === 'PUT') {
      const { grid, revision } = route.request().postDataJSON();
      expect(revision).toBe(map.revision);
      saves.push(grid);
      map = { ...map, grid, revision: revision + 1 };
    }
    await route.fulfill({ json: map });
  });
  // The engine has separate inference tests. Here we exercise the preview/save contract.
  await page.route(base + '/beat-map/preview', async route => {
    const { grid, reanalyze } = route.request().postDataJSON() as { grid: BeatGrid; reanalyze: boolean };
    const pulses = grid.pulses.map((p, i) => reanalyze && (i === 8 || i === 9)
      ? { ...p, downbeat: i === 9 } : p);
    await route.fulfill({ json: { map: { ...map, grid: { ...grid, pulses } }, conflicts: [] } });
  });
  await gotoAppRoute(page, '#/track-extraction');
  await page.getByText('Neon Riff (Studio Session)', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Edit beat grid' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit beat grid' });
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  await expect(button('Re-analyze')).toBeEnabled();
  return { editor, button, saves, errors, base };
}

test('adjusts a beat, compares suggested barlines and persists only on Apply', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  await button('Next').click();
  const stamp = editor.getByRole('textbox', { name: 'Time', exact: true });
  await expect(stamp).toHaveValue('0:00.500');
  await button('+1 ms').click();
  await expect(stamp).toHaveValue('0:00.501');
  await button('Undo').click();
  await expect(stamp).toHaveValue('0:00.500');
  await button('Redo').click();
  await button('Make beat 1').click();
  await button('Re-analyze').click();
  await expect(editor.locator('[data-bar="9"]')).toBeVisible();
  await button('Next').click();
  await expect(editor.locator('[data-beat="8"]')).toHaveAttribute('aria-pressed', 'true');
  await editor.getByRole('button', { name: /0:04.500.*→/ }).click();
  await expect(editor.locator('[data-beat="9"]')).toHaveAttribute('aria-pressed', 'true');
  await editor.getByRole('radio', { name: 'Current' }).click();
  await expect(editor.locator('[data-bar="8"]')).toBeVisible();
  await editor.getByRole('radio', { name: 'Proposed' }).click();
  await button('Keep changes').click();
  expect(saves).toHaveLength(0);
  await button('Apply').click();
  await expect(editor).toBeHidden();
  expect(saves).toHaveLength(1);
  expect(saves[0]!.pulses[1]).toMatchObject({ pinned: true, time: 0.501, downbeat: true });
  expect(saves[0]!.pulses[9]!.downbeat).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: 'Edit beat grid' }).click();
  await expect(editor.locator('[data-bar="9"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('protects a custom meter on Back and keeps the draft after a failed save', async ({ page }) => {
  const { editor, button, saves, errors, base } = await openEditor(page);
  await editor.getByRole('combobox', { name: 'Time signature' }).selectOption('7');
  await editor.getByRole('combobox', { name: 'Note value' }).selectOption('8');
  const groups = editor.getByRole('textbox', { name: 'Accent groups' });
  await expect(groups).toHaveValue('2+2+3');
  await groups.fill('3+2+2');
  await editor.getByRole('combobox', { name: 'Detected pulse' }).selectOption('group');
  await editor.getByRole('combobox', { name: 'Click', exact: true }).selectOption('groups');
  await expect(button('Apply')).toBeEnabled();
  await page.goBack();
  await page.getByRole('button', { name: 'Keep Editing' }).click();
  await page.route(base + '/beat-map', route => route.fulfill({
    status: 409, json: { detail: 'Another window changed this grid.' },
  }), { times: 1 });
  await button('Apply').click();
  await expect(editor.getByRole('alert')).toContainText('Another window');
  await expect(groups).toHaveValue('3+2+2');
  expect(saves).toHaveLength(0);
  await button('Apply').click();
  await expect(editor).toBeHidden();
  expect(saves[0]!.meters[0]).toMatchObject({
    beats: 7, unit: 8, groups: [3, 2, 2], clicks: 'groups', pulse: 'group',
  });
  expect(errors).toEqual([]);
});

test('precise edits, loop and stem audition are disposable', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  await editor.getByRole('combobox', { name: 'Stems', exact: true }).selectOption('drums');
  await button('Loop').click();
  await expect(button('Loop')).toHaveAttribute('aria-pressed', 'true');
  const resize = editor.getByRole('separator', { name: 'Resize waveform' });
  const initial = Number(await resize.getAttribute('aria-valuenow'));
  await resize.press('ArrowDown');
  await expect(resize).toHaveAttribute('aria-valuenow', String(initial + 20));
  const stamp = editor.getByRole('textbox', { name: 'Time', exact: true });
  await editor.locator('[data-beat="2"]').press('Shift+ArrowRight');
  await expect(stamp).toHaveValue('0:01.010');
  await button('Previous').click();
  await stamp.fill('0:00.532');
  await stamp.press('Enter');
  await expect(stamp).toHaveValue('0:00.532');
  await button('Add boundary').click();
  await button('Cancel').click();
  await page.getByRole('button', { name: 'Discard Changes' }).click();
  await expect(editor).toBeHidden();
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('zooms about the pointer and inserts at the clicked time without moving the playhead', async ({ page }) => {
  const { editor, button, errors, saves } = await openEditor(page);
  const center = (n: number) => editor.locator('[data-beat="' + n + '"]').evaluate(el => {
    const box = el.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.bottom + 40 };
  });
  const anchor = await center(8);
  const next = await center(9);
  await page.mouse.move(anchor.x, anchor.y);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await center(9)).x).toBeGreaterThan(next.x + 5);
  expect(Math.abs((await center(8)).x - anchor.x)).toBeLessThan(2);
  await page.mouse.wheel(0, 100);
  await expect.poll(async () => Math.abs((await center(9)).x - next.x)).toBeLessThan(2);

  await page.mouse.click((anchor.x + next.x) / 2, anchor.y, { button: 'right' });
  await button('Add beat here').click();
  const time = editor.getByRole('textbox', { name: 'Time', exact: true });
  await expect(time).toHaveValue(/0:04\.2[45]\d/);
  await editor.locator('[data-beat="9"]').click({ button: 'right' });
  await editor.getByRole('dialog').getByRole('button', { name: 'Remove beat', exact: true }).click();
  await expect(editor.getByRole('dialog')).toBeHidden();
  await expect(time).toHaveValue('0:04.500');
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('right-click edits the targeted beat and meter, with undo and keyboard access', async ({ page }) => {
  const { editor, button, errors, saves } = await openEditor(page);
  const beat = editor.locator('[data-beat="13"]');
  await beat.click({ button: 'right' });
  const popup = editor.getByRole('dialog');
  await expect(popup).toHaveAccessibleName('Bar 4 · Beat 2');
  await expect(beat).toHaveAttribute('aria-pressed', 'true');
  await popup.getByRole('button', { name: '+1 ms', exact: true }).click();
  await expect(popup.getByRole('textbox', { name: 'Time' })).toHaveValue('0:06.501');
  await popup.getByRole('button', { name: 'Make beat 1' }).click();
  await popup.getByRole('combobox', { name: 'Time signature' }).selectOption('7');
  await popup.getByRole('combobox', { name: 'Note value' }).selectOption('8');
  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(editor.getByRole('textbox', { name: 'Accent groups' })).toHaveValue('2+2+3');
  await button('Undo').click();
  await expect(editor.getByRole('combobox', { name: 'Note value' })).toHaveValue('4');
  await beat.press('Shift+F10');
  await expect(popup).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Unpin' })).toBeVisible();
  await popup.getByRole('combobox', { name: 'Note value' }).selectOption('8');
  await editor.getByRole('heading', { name: 'Edit beat grid' }).click();
  await expect(popup).toBeHidden();
  await button('Apply').click();
  await expect(editor).toBeHidden();
  expect(saves[0]!.meters[0]).toMatchObject({ time: 6.501, beats: 7, unit: 8 });
  expect(saves[0]!.pulses[13]).toMatchObject({ time: 6.501, pinned: true, downbeat: true });
  expect(errors).toEqual([]);
});
