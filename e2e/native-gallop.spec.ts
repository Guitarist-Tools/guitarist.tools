import { expect, test } from '@playwright/test';
import { emitTauriEvent, getTauriInvocations, installDesktopHarness } from './desktop-harness';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test('native Gallop sends Studio pulses without changing sixteenth-note grading', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises?tab=gallop-sync&pattern=reverse-gallop');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const lastPulses = async () => {
    const patches = (await getTauriInvocations(page)).filter(call => call.cmd === 'update_audio_params')
      .map(call => (call.args?.patch as { clickPulses?: number[] })?.clickPulses);
    return patches.findLast(pulses => pulses !== undefined);
  };

  await button('Practice metronome').click();
  const notes = page.getByRole('combobox', { name: 'Note value' });
  await notes.selectOption('eighth-triplet');
  await page.locator('button[data-tick="8"]').click();
  await expect.poll(async () => (await lastPulses())?.slice(0, 9)).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 3]);
  await button('Start').click();
  await expect(notes).toBeDisabled();
  await emitTauriEvent(page, 'rhythm:step', {
    slotInBar: 0, barIndex: 0, audioTime: 1, barStartTime: 1, barDurationSec: 2,
  });
  await emitTauriEvent(page, 'rhythm:attack', { audioTime: 1.01, rawAudioTime: 1.01, strength: 0.45 });
  const grid = page.getByLabel('Sixteenth-note grid');
  await expect(grid.locator('span')).toHaveCount(16);
  await expect(grid.locator('div').first()).toHaveClass(/grade_tight/);
  await emitTauriEvent(page, 'rhythm:step', {
    slotInBar: 1, barIndex: 0, audioTime: 1.125, barStartTime: 1, barDurationSec: 2,
  });
  await expect(page.locator('button[data-tick="8"]')).toHaveAttribute('aria-current', 'step');

  // A recovered stream starts again at bar zero on a new audio timeline.
  await emitTauriEvent(page, 'rhythm:recovered', { running: true, metronomePlaying: true, hal: null });
  await expect(grid.locator('div').first()).not.toHaveClass(/grade_tight/);
  await expect(page.locator('button[data-tick][aria-current="step"]')).toHaveCount(0);
  await emitTauriEvent(page, 'rhythm:step', {
    slotInBar: 0, barIndex: 0, audioTime: 8, barStartTime: 8, barDurationSec: 2,
  });
  await emitTauriEvent(page, 'rhythm:attack', { audioTime: 8.01, rawAudioTime: 8.01, strength: 0.45 });
  await expect(grid.locator('div').first()).toHaveClass(/grade_tight/);

  // The first new-tempo step reanchors the already scheduled second beat.
  // The former 120 BPM grid expected 8.5, the new 150 BPM grid expects 8.425.
  await emitTauriEvent(page, 'rhythm:step', {
    slotInBar: 1, barIndex: 0, audioTime: 8.125, barStartTime: 8.025, barDurationSec: 1.6,
  });
  await emitTauriEvent(page, 'rhythm:attack', { audioTime: 8.425, rawAudioTime: 8.425, strength: 0.45 });
  await expect(grid.locator('div').nth(4)).toHaveClass(/grade_tight/);
  await button('Stop').click();
  await page.getByRole('radiogroup', { name: 'Click Subdivision' }).getByRole('radio').first().click();
  await expect.poll(lastPulses).toEqual([]);
  await expect(button('Practice metronome')).toHaveAttribute('aria-expanded', 'false');
  await button('Practice metronome').click();
  await expect(notes).toHaveValue('half');
  errors.assertClean();
});

test('web Gallop lights triplets between sixteenth-note slots and clears the pulse on stop', async ({ page }) => {
  await stubExternalNetwork(page);
  const errors = attachErrorWatchers(page);
  await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Practice metronome').click();
  await page.getByRole('combobox', { name: 'Note value' }).selectOption('eighth-triplet');
  await button('Start').click();
  await page.waitForFunction(() => {
    const current = document.querySelector('button[data-tick][aria-current="step"]');
    return current && Number(current.getAttribute('data-tick')) % 6 !== 0;
  });
  await button('Stop').click();
  await expect(page.locator('button[data-tick][aria-current="step"]')).toHaveCount(0);
  errors.assertClean();
});
