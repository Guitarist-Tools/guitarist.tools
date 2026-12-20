import { expect, test, type Locator, type Page } from '@playwright/test';
import type { BeatGrid, BeatMap } from '../src/tracks/types';
import {
  buildDeterministicWavBuffer, installDesktopHarness, MOCK_SONG_JOB_ID, MOCK_TRACKS_API_URL,
} from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

async function openEditor(page: Page, scenario?: 'unchanged' | 'conflict') {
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
    if (route.request().method() === 'PATCH') {
      const overrides = { ...map.overrides, ...route.request().postDataJSON() };
      map = { ...map, overrides, revision: (map.revision ?? 0) + 1 };
    }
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
    const pulses = grid.pulses.map((p, i) => {
      if (!reanalyze || scenario === 'unchanged' || p.pinned) return p;
      if (grid.rebuild_bars) return i === 12 ? { ...p, downbeat: true } : p;
      return i === 8 || i === 9 ? { ...p, downbeat: i === 9 } : p;
    });
    const conflict = scenario === 'conflict' && grid.meters[0]?.beats === 5 && grid.pulses[4]?.pinned;
    const rebuilding = !reanalyze && grid.rebuild_bars;
    const lastStart = pulses.map(p => p.downbeat).lastIndexOf(true);
    const beats = rebuilding ? map.beats.map((beat, i) => ({
      ...beat, unmeasured: i >= lastStart, is_downbeat: pulses[i]?.downbeat,
    })) : map.beats;
    await route.fulfill({ json: {
      example_used: !!grid.rebuild_bars && reanalyze,
      map: { ...map, beats, grid: { ...grid, pulses, rebuild_bars: rebuilding } },
      conflicts: conflict ? ['Conflicting pin'] : [],
    } });
  });
  await gotoAppRoute(page, '#/track-extraction');
  await page.getByText('Neon Riff (Studio Session)', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Edit beat grid' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit beat grid' });
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  await expect(button('Re-analyze')).toBeEnabled();
  return {
    editor, button, saves, errors, base,
    changeInAnotherWindow: () => {
      map = { ...map, revision: 1, overrides: { ...map.overrides, offset_ms: 40 } };
    },
  };
}

function watchAudioClock(page: Page) {
  return page.evaluateHandle(() => {
    const starts: number[] = [];
    const clicks: number[] = [];
    const play = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const buffer = this.buffer;
      if (buffer && buffer.duration > 7) starts.push((args[0] ?? 0) - (args[1] ?? 0));
      // Ignore the one-frame unlock buffer and the song stems.
      if (buffer?.numberOfChannels === 1 && buffer.sampleRate === 48_000 &&
          [2400, 2880, 4800].includes(buffer.length)) clicks.push(args[0] ?? 0);
      play.apply(this, args);
    };
    return { starts, clicks };
  });
}

test('suggests a fixed click, saves adjustments per song and restores the original grid', async ({ page }) => {
  const { button, saves, errors } = await openEditor(page);
  await button('Cancel').click();
  const mode = (name: string) => page.getByRole('radio', { name, exact: true });
  const tempo = page.getByRole('textbox', { name: 'Tempo BPM' });
  const first = page.getByRole('textbox', { name: 'First downbeat' });
  const meter = page.getByRole('combobox', { name: 'Time signature' });
  const unit = page.getByRole('combobox', { name: 'Note value' });
  const suggestion = page.getByRole('button', { name: /Suggested · 120 BPM · 0:00.000/ });
  await expect(mode('Detected')).toBeChecked();
  await mode('Fixed').click();
  await expect(tempo).toHaveValue('120');
  await expect(first).toHaveValue('0:00.000');
  await expect(suggestion).toBeDisabled();
  await tempo.fill('0');
  await expect(tempo).toHaveAttribute('aria-invalid', 'true');
  await tempo.press('Escape');
  await expect(tempo).toHaveValue('120');
  await tempo.fill('126.25');
  await tempo.press('Enter');
  await first.fill('0.396');
  await first.press('Enter');
  await first.press('ArrowUp');
  await expect(first).toHaveValue('0:00.397');
  await page.getByRole('button', { name: 'Move first downbeat 10 ms earlier' }).click();
  await expect(first).toHaveValue('0:00.387');
  await first.fill('0:08.000');
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await first.press('Enter');
  await expect(first).toHaveValue('0:00.387');
  await meter.selectOption('7');
  await unit.selectOption('8');
  await expect(page.getByText('Bar 1 · 7/8', { exact: true })).toBeVisible();
  await mode('Detected').click();
  await expect(page.getByText('Bar 1 · 4/4', { exact: true })).toBeVisible();
  await expect(tempo).toBeHidden();
  await mode('Fixed').click();
  await expect(tempo).toHaveValue('126.25');
  await expect(first).toHaveValue('0:00.387');

  await expect.poll(() => page.evaluate(id => {
    const docs = JSON.parse(sessionStorage.getItem('__gt_e2e_tauri_docs_v1') ?? '{}');
    const practice = JSON.parse(docs['/Users/test/GuitaristTools']?.practice ?? '{}');
    return practice.trackStudio?.fixedMetronomeByJobId?.[id];
  }, MOCK_SONG_JOB_ID)).toEqual({ enabled: true, bpm: 126.25, firstDownbeat: 0.387, beatsPerBar: 7, beatUnit: 8 });
  await page.reload();
  await expect(mode('Fixed')).toBeChecked();
  await expect(tempo).toHaveValue('126.25');
  await expect(first).toHaveValue('0:00.387');
  await suggestion.click();
  await expect(tempo).toHaveValue('120');
  await expect(first).toHaveValue('0:00.000');
  await expect(meter).toHaveValue('7');
  await expect(unit).toHaveValue('8');
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('allows manual Fixed mode before beat detection, without inventing a suggestion', async ({ page }) => {
  const { base } = await openEditor(page);
  await page.route(base + '/beat-map', route => route.fulfill({ status: 404 }));
  await page.reload();
  await page.getByRole('radio', { name: 'Fixed' }).click();
  await expect(page.getByRole('textbox', { name: 'Tempo BPM' })).toHaveValue('120');
  await expect(page.getByRole('textbox', { name: 'First downbeat' })).toHaveValue('0:00.000');
  await expect(page.getByRole('button', { name: /Suggested/ })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Detected' }).click();
  await expect(page.getByRole('button', { name: 'Detect Beats', exact: true })).toBeVisible();
});

test('plays the fixed tempo from the chosen downbeat without overwriting an edited grid', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  await button('Pin').click();
  await button('Apply').click();
  await expect(editor).toBeHidden();
  await expect(page.getByRole('radio', { name: 'Edited' })).toBeChecked();
  await page.getByRole('radio', { name: 'Fixed' }).click();
  const mixer = (name: string) => page.getByRole('button', { name, exact: true });
  const first = page.getByRole('textbox', { name: 'First downbeat' });
  const tempo = page.getByRole('textbox', { name: 'Tempo BPM' });
  await tempo.fill('150');
  await tempo.press('Enter');
  await first.fill('0:00.320');
  await first.press('Enter');
  await mixer('Smart Metronome').click();
  await mixer('Count-In').click();
  const clock = await watchAudioClock(page);
  await mixer('Play').click();
  await expect.poll(() => clock.evaluate(({ starts, clicks }) => {
    const origin = starts[0]!;
    return [0.32, 0.72, 1.12].every(at => clicks.some(t => Math.abs(t - origin - at) < 0.002));
  })).toBe(true);
  await mixer('Pause').click();
  await mixer('Use playhead').click();
  await expect(first).toHaveValue(/^0:0[1-7]\./);
  await page.getByRole('radio', { name: 'Edited' }).click();
  await mixer('Edit beat grid').click();
  await expect(editor.locator('[data-beat="0"]')).toHaveAccessibleDescription('Pinned');
  expect(saves).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('keeps grid instructions in help and marks only pinned beats', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  const trigger = button('Beat grid help');
  const help = editor.getByRole('dialog', { name: 'Beat grid help' });
  const first = editor.locator('[data-beat="0"]');
  await expect(editor).not.toContainText(/Scroll to zoom|until the next meter|Pin beat one in a few bars|◆ Pinned/,
    { useInnerText: true });
  await expect(editor.getByRole('checkbox', { name: 'This bar only' })).toHaveAccessibleDescription(/until the next meter/);
  await expect(first).not.toHaveAttribute('title', /Pinned/);

  await trigger.click();
  await expect(help).toContainText('Scroll to zoom');
  await expect(help).toContainText('◆ Pinned');
  await expect(help).toContainText('until the next meter');
  await expect(help).not.toContainText('Pin beat one in a few bars');
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await expect(editor).toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(help).toBeVisible();
  await trigger.click();
  await expect(help).toBeHidden();
  await trigger.click();
  await help.getByRole('button', { name: 'Close' }).click();
  await expect(trigger).toBeFocused();
  await expect(help).toBeHidden();
  await expect(button('Undo')).toBeDisabled();

  await button('Pin').click();
  await expect(first).toContainText('◆');
  await expect(first).toHaveAttribute('title', /Pinned/);
  await expect(first).toHaveAccessibleDescription('Pinned');
  await button('Undo').click();
  await expect(first).not.toContainText('◆');
  await expect(button('Apply')).toBeDisabled();
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('nudges the song and click by 20 ms against the audio clock without editing beats', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  const back = button('Nudge playback back 20 ms');
  const forward = button('Nudge playback forward 20 ms');
  await forward.click();
  await expect(editor.getByText(/^0:00\.020\s*\//)).toBeVisible();
  await back.click();
  await expect(editor.getByText(/^0:00\.000\s*\//)).toBeVisible();

  // Compare the scheduled audio, independent of slow frames and test-runner latency.
  const clock = await watchAudioClock(page);
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await forward.click();
  await forward.click();
  await back.click();
  const { starts } = await clock.jsonValue();
  expect(starts).toHaveLength(8);
  for (const [i, shift] of [0, -0.02, -0.04, -0.02].entries()) {
    expect(starts[i * 2]).toBeCloseTo(starts[0]! + shift, 5);
    expect(starts[i * 2 + 1]).toBeCloseTo(starts[i * 2]!, 5);
  }
  await expect.poll(() => clock.evaluate(({ starts, clicks }) =>
    clicks.some(time => Math.abs(time - starts.at(-1)! - Math.round((time - starts.at(-1)!) * 2) / 2) < 0.001)
  )).toBe(true);
  await button('Pause').click();
  await expect(editor.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('0:00.000');
  await expect(button('Undo')).toBeDisabled();
  await expect(button('Apply')).toBeDisabled();
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('shares song volume with the mixer while playing without changing the click or grid', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  const slider = editor.getByRole('slider', { name: 'Song Vol', exact: true });
  const volume = editor.getByRole('textbox', { name: 'Song volume percentage', exact: true });
  const click = editor.getByRole('slider', { name: 'Click volume' });
  const reset = button('Reset song volume to 100%');
  await volume.fill('170');
  await volume.press('Enter');
  await expect(slider).toHaveValue('150');
  await reset.click();
  await expect(volume).toHaveValue('100');
  await expect(reset).toBeDisabled();

  await click.fill('12');
  await slider.fill('22');
  await expect(volume).toHaveValue('22');
  await button('Loop').click();
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await volume.fill('17');
  await volume.press('Enter');
  await expect(slider).toHaveValue('17');
  await button('Mute song master volume').click();
  await expect(volume).toHaveValue('0');
  await expect(click).toHaveValue('12');
  await button('Unmute song master volume').click();
  await expect(slider).toHaveValue('17');
  await expect(click).toHaveValue('12');
  await expect(button('Pause')).toBeVisible();
  await button('Stop').click();
  await expect(button('Undo')).toBeDisabled();
  await expect(button('Apply')).toBeDisabled();
  await button('Cancel').click();
  await expect(editor).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Song volume percentage', exact: true })).toHaveValue('17');
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('shares click volume with Smart Metronome independently of grid edits', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  const slider = editor.getByRole('slider', { name: 'Click volume' });
  const volume = editor.getByRole('textbox', { name: 'Metronome volume percentage' });
  await slider.fill('42');
  await expect(volume).toHaveValue('42');
  await volume.fill('220');
  await volume.press('Enter');
  await expect(slider).toHaveValue('200');
  await button('Reset metronome volume to default').click();
  await expect(slider).toHaveValue('100');
  await slider.fill('55');
  await expect(button('Undo')).toBeDisabled();
  await expect(button('Apply')).toBeDisabled();
  await button('Cancel').click();
  await expect(editor).toBeHidden();
  const studioVolume = page.getByRole('textbox', { name: 'Metronome volume percentage' });
  await expect(studioVolume).toHaveValue('55');
  await studioVolume.fill('36');
  await studioVolume.press('Enter');
  await page.getByRole('button', { name: 'Edit beat grid' }).click();
  await expect(slider).toHaveValue('36');
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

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

test('flushes pending grid adjustments when leaving the song', async ({ page }) => {
  const { button, base } = await openEditor(page);
  await button('Cancel').click();
  await page.getByText('Adjust Beat Grid', { exact: true }).click();
  const patch = page.waitForRequest(r => r.url() === base + '/beat-map' && r.method() === 'PATCH');
  // Leave before the debounce delay, even on a slow test worker.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.getByRole('button', { name: 'Shift Beat 1', exact: true }).dispatchEvent('click');
  await page.getByRole('button', { name: 'Back to Songs', exact: true }).dispatchEvent('click');
  expect((await patch).postDataJSON()).toEqual({ downbeat_shift: 1 });
});

test('keeps timing changes from another window when applying a local beat shift', async ({ page }) => {
  const { editor, button, changeInAnotherWindow, saves } = await openEditor(page);
  await button('Cancel').click();
  changeInAnotherWindow();
  await page.getByText('Adjust Beat Grid', { exact: true }).click();
  await page.getByRole('button', { name: 'Shift Beat 1', exact: true }).click();
  await page.getByRole('button', { name: 'Edit beat grid' }).click();
  await expect(editor.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('0:00.040');
  await button('Pin').click();
  await button('Apply').click();
  await expect(editor).toBeHidden();
  expect(saves[0]!.pulses[0]).toMatchObject({ downbeat: false, time: 0.04 });
  expect(saves[0]!.pulses[1]).toMatchObject({ downbeat: true, time: 0.54 });
});

test('reopens the current server revision only after discarding a conflicted draft', async ({ page }) => {
  const { editor, button, base, changeInAnotherWindow, saves } = await openEditor(page);
  await button('Pin').click();
  await expect(button('Apply')).toBeEnabled();
  changeInAnotherWindow();
  await page.route(base + '/beat-map', route => route.fulfill({
    status: 409, json: { detail: 'Another window changed this grid.' },
  }), { times: 1 });
  await button('Apply').click();
  await expect(editor.getByRole('alert')).toContainText('Another window');
  await expect(button('Unpin')).toBeVisible();
  await button('Cancel').click();
  await page.getByRole('button', { name: 'Discard Changes' }).click();
  await page.getByRole('button', { name: 'Edit beat grid' }).click();
  await expect(editor.getByRole('textbox', { name: 'Time', exact: true })).toHaveValue('0:00.040');
  await button('Pin').click();
  await button('Apply').click();
  await expect(editor).toBeHidden();
  expect(saves[0]!.pulses[0]).toMatchObject({ pinned: true, time: 0.04 });
});

test('accepts comma groups without losing focus or overwriting manual accents on a format change', async ({ page }) => {
  const { editor, button } = await openEditor(page);
  await editor.getByRole('combobox', { name: 'Time signature' }).selectOption('7');
  const groups = editor.getByRole('textbox', { name: 'Accent groups', exact: true });
  await groups.fill('3,2,2');
  await expect(groups).toBeFocused();
  await expect(groups).toHaveValue('3,2,2');
  await expect(button('Pulse 4, Accent')).toBeVisible();
  await groups.press('Enter');
  await expect(groups).toHaveValue('3+2+2');
  await button('Pulse 2, Normal').click();
  await groups.fill('3,2+2');
  await groups.blur();
  await expect(button('Pulse 2, Accent')).toBeVisible();
  await groups.fill('3,,4');
  await expect(groups).toHaveAccessibleDescription('Use positive numbers that add up to 7.');
  await groups.press('Escape');
  await expect(groups).toHaveValue('3+2+2');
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

test('seeks outside a playing loop and can replace it with a later loop', async ({ page }) => {
  const { editor, button, errors } = await openEditor(page);
  const point = (n: number) => editor.locator('[data-beat="' + n + '"]').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.bottom + 40 };
  });
  const later = await point(10);
  const end = await point(14);
  await button('Loop').click(); // 0–2 seconds
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await page.mouse.click(later.x, later.y);
  await expect(button('Loop')).toHaveAttribute('aria-pressed', 'false');
  await expect(editor.getByText(/^0:0[56]\.\d{3}\s*\//)).toBeVisible({ timeout: 1800 });

  await button('Loop').click();
  await expect(editor.getByRole('textbox', { name: 'Loop end B' })).toHaveValue('0:02.000');
  await page.keyboard.down('Shift');
  await page.mouse.move(later.x, later.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(editor.getByRole('textbox', { name: 'Loop start A' })).toHaveValue('0:05.000');
  await expect(editor.getByText(/^0:0[56]\.\d{3}\s*\//)).toBeVisible({ timeout: 1800 });
  await button('Stop').click();
  expect(errors).toEqual([]);
});

test('snaps the loop during a reverse drag and lets the musician edit both ends', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  const start = editor.getByRole('textbox', { name: 'Loop start A' });
  const end = editor.getByRole('textbox', { name: 'Loop end B' });
  const point = (n: number) => editor.locator('[data-beat="' + n + '"]').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2 + 5, y: rect.bottom + 40 };
  });
  const left = await point(2);
  const right = await point(13);
  await page.keyboard.down('Shift');
  await page.mouse.move(right.x, right.y);
  await page.mouse.down();
  await page.mouse.move(left.x, left.y, { steps: 5 });
  await expect(start).toHaveValue('0:01.000');
  await expect(end).toHaveValue('0:06.500');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(button('Loop')).toHaveAttribute('aria-pressed', 'true');
  await start.press('ArrowDown');
  await expect(start).toHaveValue('0:00.500');
  await end.fill('6');
  await end.press('Enter');
  await expect(end).toHaveValue('0:06.000');
  await editor.getByRole('checkbox', { name: 'Use loop as example' }).uncheck();
  const request = page.waitForRequest(req => req.url().endsWith('/beat-map/preview') && req.postDataJSON().reanalyze);
  await button('Re-analyze').click();
  expect((await request).postDataJSON()).not.toHaveProperty('example_start');
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('drags loop handles independently without moving beats or adding undo steps', async ({ page }) => {
  const { editor, button, saves, errors } = await openEditor(page);
  const start = editor.getByRole('textbox', { name: 'Loop start A' });
  const end = editor.getByRole('textbox', { name: 'Loop end B' });
  const handleA = editor.getByRole('slider', { name: 'Loop start A' });
  const handleB = editor.getByRole('slider', { name: 'Loop end B' });
  const beatLabels = () => editor.locator('[data-beat]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('aria-label')));
  const before = await beatLabels();
  await start.fill('2');
  await start.press('Enter');
  await end.fill('6');
  await end.press('Enter');

  const drag = async (handle: Locator, beat: number, a: string, b: string) => {
    await handle.hover();
    const grip = await handle.boundingBox();
    const target = await editor.locator('[data-beat="' + beat + '"]').boundingBox();
    await page.mouse.down();
    // Aim slightly past a beat so an unsnapped edge would have a different timestamp.
    await page.mouse.move(target!.x + target!.width / 2 + 5, grip!.y + grip!.height / 2, { steps: 5 });
    await expect(start).toHaveValue(a);
    await expect(end).toHaveValue(b);
    await page.mouse.up();
    await expect(start).toHaveValue(a);
    await expect(end).toHaveValue(b);
  };

  await drag(handleA, 5, '0:02.500', '0:06.000');
  await drag(handleB, 9, '0:02.500', '0:04.500');
  // Pull A past B. The last legal start is one beat before B.
  await drag(handleA, 11, '0:04.000', '0:04.500');
  await handleA.press('ArrowLeft');
  await handleB.press('ArrowRight');
  await handleB.press('Delete'); // A loop handle never edits the selected beat.
  await expect(start).toHaveValue('0:03.500');
  await expect(end).toHaveValue('0:05.000');
  await expect(button('Loop')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Undo')).toBeDisabled();
  await expect(button('Apply')).toBeDisabled();
  expect(await beatLabels()).toEqual(before);
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('rebuilds barlines from a loop without changing the pulse or saving the example', async ({ page }) => {
  const { editor, button, saves, errors, base } = await openEditor(page);
  const popup = editor.getByRole('dialog');
  const rightClick = (n: number) => editor.locator('[data-beat="' + n + '"]').click({ button: 'right' });
  const end = editor.getByRole('textbox', { name: 'Loop end B' });
  await end.fill('0:06.000');
  await end.press('Enter');
  await rightClick(0);
  await popup.getByRole('button', { name: 'Clear bars…' }).click();
  await popup.getByRole('button', { name: 'Clear all bars' }).click();
  await expect(editor.locator('[data-bar]')).toHaveCount(0);
  await expect(editor.locator('[data-beat]')).toHaveCount(16);
  await button('Undo').click();
  await expect(editor.locator('[data-bar]')).toHaveCount(4);
  await rightClick(0);
  await popup.getByRole('button', { name: 'Clear bars…' }).click();
  await popup.getByRole('button', { name: /Start bars here/ }).click();
  await expect(editor.locator('[data-bar]')).toHaveCount(1);
  await expect(editor.locator('[data-beat="0"]')).toHaveText('◆1');
  await expect(editor.locator('[data-beat="1"]')).toHaveText('·');
  for (const n of [4, 8]) {
    await rightClick(n);
    await popup.getByRole('button', { name: 'Pin beat 1' }).click();
    await expect(popup.getByRole('checkbox', { name: 'This bar only' })).toBeChecked();
    if (n === 8) {
      await popup.getByRole('combobox', { name: 'Time signature' }).selectOption('3');
      await popup.getByRole('combobox', { name: 'Note value' }).selectOption('8');
    }
    await page.keyboard.press('Escape');
  }
  await expect(editor.getByRole('checkbox', { name: 'Use loop as example' })).toBeChecked();
  const request = page.waitForRequest(req => req.url() === base + '/beat-map/preview' && req.postDataJSON().reanalyze);
  await button('Re-analyze').click();
  const payload = (await request).postDataJSON();
  expect(payload).toMatchObject({ example_start: 0, example_end: 6, grid: { rebuild_bars: true } });
  expect(payload.grid.meters).toMatchObject([{ time: 4, beats: 3, unit: 8, one_bar: true }]);
  await expect(editor.getByText('Based on your loop')).toBeVisible();
  await expect(editor.locator('[data-bar="12"]')).toBeVisible();
  await button('Keep changes').click();
  await button('Undo').click();
  await expect(editor.locator('[data-bar="12"]')).toHaveCount(0);
  await button('Redo').click();
  expect(saves).toHaveLength(0);
  await button('Apply').click();
  await expect(editor).toBeHidden();
  expect(saves[0]!.pulses.filter(p => p.pinned).map(p => p.time)).toEqual([0, 2, 4]);
  expect(saves[0]!.pulses.map(p => p.time)).toEqual(Array.from({ length: 16 }, (_, n) => n / 2));
  expect(saves[0]).toMatchObject({ rebuild_bars: false });
  expect(saves[0]).not.toHaveProperty('example_start');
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

test('a meter conflict stays visible above a tall waveform and keeps the draft editable', async ({ page }) => {
  const { editor, button, errors, saves } = await openEditor(page, 'conflict');
  const resize = editor.getByRole('separator', { name: 'Resize waveform' });
  for (let i = 0; i < 24; i++) await resize.press('ArrowDown');
  await editor.getByRole('combobox', { name: 'Time signature' }).selectOption('5');
  await editor.getByRole('combobox', { name: 'Note value' }).selectOption('8');
  await editor.locator('[data-beat="4"]').click({ button: 'right' });
  await editor.getByRole('dialog').getByRole('button', { name: 'Pin', exact: true }).click();
  await page.keyboard.press('Escape');
  const alert = editor.getByRole('alert');
  await expect(alert).toContainText('5/8');
  await expect(alert).toContainText('0:02.000');
  await expect(alert).toBeInViewport();
  await expect(button('Re-analyze')).toBeDisabled();
  await expect(button('Apply')).toBeDisabled();
  await expect(button('Undo')).toBeEnabled();
  await button('Go to meter').click();
  await expect(button('Clear meter here')).toBeInViewport();
  await button('Go to pinned beat').click();
  await expect(button('Unpin')).toBeInViewport();
  await button('Go to meter').click();
  await button('Clear meter here').click();
  await expect(alert).toBeHidden();
  await expect(button('Re-analyze')).toBeEnabled();
  await expect(editor.locator('[data-beat="4"]')).toContainText('◆');
  await button('Re-analyze').click();
  await button('Back to editing').click();
  await expect(button('Undo')).toBeEnabled();
  await expect(editor.locator('[data-beat="4"]')).toContainText('◆');
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('reviews an interpolated start by time across both views, Keep and Undo', async ({ page }) => {
  const { editor, button, base, saves, errors } = await openEditor(page);
  const map: BeatMap = await page.evaluate(async url => (await fetch(url)).json(), base + '/beat-map');
  await page.route(base + '/beat-map/preview', route => {
    const { grid } = route.request().postDataJSON() as { grid: BeatGrid };
    const pulses = [...grid.pulses];
    pulses.splice(3, 0, { time: 1.25, downbeat: true, pinned: false, source_time: null });
    const beats = [...map.beats];
    beats.splice(3, 0, { ...beats[0]!, time: 1.25, beats_per_bar: 2 });
    return route.fulfill({ json: { map: { ...map, grid: { ...grid, pulses }, beats }, conflicts: [] } });
  }, { times: 1 });
  await button('Re-analyze').click();
  await editor.getByRole('button', { name: /0:01.250.*→/ }).click();
  const selected = editor.locator('[data-beat][aria-pressed="true"]');
  await expect(selected).toHaveAttribute('aria-label', /0:01.250/);
  await editor.getByRole('radio', { name: 'Current' }).click();
  await expect(selected).toHaveCount(0);
  await expect(button('Keep changes')).toBeDisabled();
  await editor.getByRole('radio', { name: 'Proposed' }).click();
  await expect(selected).toHaveAttribute('aria-label', /0:01.250/);
  await button('Keep changes').click();
  const time = editor.getByRole('textbox', { name: 'Time', exact: true });
  await expect(time).toHaveValue('0:01.250');
  await button('Undo').click();
  await expect(time).toHaveValue('0:00.000');
  await button('Redo').click();
  await expect(time).toHaveValue('0:01.250');
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('an empty proposal preserves right-click, undo, redo and Apply', async ({ page }) => {
  const { editor, button, errors, saves } = await openEditor(page, 'unchanged');
  await button('Pin').click();
  await button('Loop').click();
  await button('Re-analyze').click();
  await expect(editor.getByText('No barline changes suggested.')).toBeVisible();
  await expect(editor.getByText(/^Loop not used/)).toBeVisible();
  await expect(button('Keep changes')).toHaveCount(0);
  await expect(button('Apply')).toBeEnabled();
  await button('Undo').click();
  await expect(button('Pin')).toBeEnabled();
  await button('Redo').click();
  await editor.locator('[data-beat="0"]').click({ button: 'right' });
  await expect(editor.getByRole('dialog').getByRole('button', { name: 'Unpin' })).toBeVisible();
  await page.keyboard.press('Escape');
  await button('Apply').click();
  await expect(editor).toBeHidden();
  expect(saves[0]!.pulses[0]!.pinned).toBe(true);
  expect(errors).toEqual([]);
});

test('a failed or delayed analysis cannot trap the editor or replace a newer edit', async ({ page }) => {
  const { editor, button, base, errors, saves } = await openEditor(page);
  const path = base + '/beat-map/preview';
  await button('Pin').click();
  await expect(button('Re-analyze')).toBeEnabled();
  await page.route(path, route => route.fulfill({ status: 503, json: { detail: 'Engine offline' } }), { times: 1 });
  await button('Re-analyze').click();
  await expect(editor.getByRole('alert')).toContainText('Engine offline');
  await expect(button('Undo')).toBeEnabled();
  await expect(button('Apply')).toBeEnabled();
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  await page.route(path, async route => { await delay; await route.fallback(); }, { times: 1 });
  const started = page.waitForRequest(req => req.url() === path && req.postDataJSON().reanalyze);
  await button('Re-analyze').click();
  await started;
  await expect(editor.getByText('Checking barlines…')).toBeVisible();
  try {
    await button('+1 ms').click();
  } finally {
    release();
  }
  await expect(button('Apply')).toBeEnabled();
  await expect(button('Keep changes')).toHaveCount(0);
  await expect(editor.getByRole('textbox', { name: 'Time' })).toHaveValue('0:00.001');
  expect(saves).toHaveLength(0);
  expect(errors).toEqual([]);
});
