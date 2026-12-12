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
  await button('Stop').click();
  await page.getByRole('radiogroup', { name: 'Click Subdivision' }).getByRole('radio').first().click();
  await expect.poll(lastPulses).toEqual([]);
  errors.assertClean();
});
