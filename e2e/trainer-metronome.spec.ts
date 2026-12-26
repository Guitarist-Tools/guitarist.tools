import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

for (const trainer of ['open-chords', 'barre-chords', 'strumming', 'call-response', 'gallop-sync']) {
  test(trainer + ' uses the practice pulse editor on its existing transport', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/exercises?tab=' + trainer);
    const panel = page.getByRole('button', { name: 'Metronome', exact: true });
    await panel.click();
    await page.getByRole('combobox', { name: 'Note value' }).selectOption('eighth-triplet');
    const pulses = page.getByRole('group', { name: 'Pulse pattern' });
    await expect(pulses).toBeVisible();
    await expect(pulses.getByRole('button').first()).toHaveAttribute('data-tick', '0');
    await expect(pulses.getByRole('button').nth(1)).toHaveAttribute('data-tick', '8');
    await pulses.getByRole('button').nth(1).click();
    await panel.click();
    await expect(pulses).toHaveCount(0);
    await panel.click();
    await expect(page.getByRole('combobox', { name: 'Note value' })).toHaveValue('eighth-triplet');
    if (trainer !== 'gallop-sync') {
      const start = page.getByRole('button', { name: 'Start Call & Response', exact: true });
      if (trainer === 'call-response') {
        await page.getByRole('main').press('Space');
        await expect(start).toBeVisible();
        await start.click();
        await expect(page.getByRole('combobox', { name: 'Normal', exact: true })).toBeDisabled();
        await expect(page.getByRole('combobox', { name: 'Accent', exact: true })).toBeDisabled();
      } else {
        await page.keyboard.press('Space');
      }
      // Triplets fall between beat, eighth and sixteenth grading slots.
      await page.waitForFunction(() => {
        const dot = document.querySelector('button[data-tick][aria-current="step"]');
        return dot && Number(dot.getAttribute('data-tick')) % 6 !== 0;
      });
      if (trainer === 'call-response') {
        await expect(page.getByRole('button', { name: 'Tap Hit (Space)' })).toBeVisible({ timeout: 15000 });
        await page.keyboard.press('Space');
        await expect(page.locator('[class*="slotLiveHit"]').first()).toBeVisible();
        await page.getByRole('button', { name: 'Stop', exact: true }).click();
      } else {
        await page.keyboard.press('Space');
        await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
      }
      await expect(pulses.locator('[aria-current="step"]')).toHaveCount(0);
    }
    errors.assertClean();
  });
}

test('Classic warm-ups can use the Studio editor on their existing metronome', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/exercises?tab=caged-shapes');
  const pattern = page.getByRole('button', { name: 'Pulse pattern', exact: true });
  await pattern.click();
  await page.getByRole('combobox', { name: 'Note value' }).selectOption('dotted-eighth');
  await expect(page.getByRole('group', { name: 'Pulse pattern' })).toHaveCount(1);
  await pattern.click();
  await expect(page.getByRole('group', { name: 'Pulse pattern' })).toHaveCount(0);
  await pattern.click();
  const note = page.getByRole('combobox', { name: 'Note value' });
  await expect(note).toHaveValue('dotted-eighth');
  await page.getByRole('button', { name: 'Reset · Metronome' }).click();
  await expect(note).not.toHaveValue('dotted-eighth');
  await expect(pattern).toHaveAttribute('aria-expanded', 'true');
});

test('TrainerMetronome does not mutate Gallop radios on open and restores focus on Reset', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
  const panel = page.getByRole('button', { name: 'Metronome', exact: true });
  const radios = page.getByRole('radiogroup', { name: 'Click Subdivision' }).getByRole('radio');
  await expect(panel.locator('svg[aria-hidden="true"]')).toBeVisible();
  const sound = page.getByRole('combobox', { name: 'Normal', exact: true });
  const accent = page.getByRole('combobox', { name: 'Accent', exact: true });
  await sound.selectOption('synth');
  await accent.selectOption('clave-african');
  // Opening and closing without editing preserves the active Gallop subdivision radio.
  await panel.click();
  await expect(sound).toHaveCount(1);
  await expect(accent).toHaveValue('clave-african');
  await expect(radios.locator('xpath=self::*[@aria-checked="true"]')).toHaveCount(1);
  await panel.click();
  await expect(radios.locator('xpath=self::*[@aria-checked="true"]')).toHaveCount(1);

  // Editing activates the custom pattern and shows the Reset button. Reset restores radio & focus.
  await panel.click();
  await page.getByRole('combobox', { name: 'Note value' }).selectOption('eighth-triplet');
  await sound.selectOption('cowbell');
  await accent.selectOption('');
  await expect(sound).toHaveValue('cowbell');
  await expect(accent).toHaveValue('');
  await expect(radios.locator('xpath=self::*[@aria-checked="true"]')).toHaveCount(0);
  const resetBtn = page.getByRole('button', { name: 'Reset · Metronome', exact: true });
  await expect(resetBtn).toBeVisible();
  await resetBtn.click();
  await expect(sound).toHaveValue('synth');
  await expect(accent).toHaveValue('clave-african');
  await expect(resetBtn).toHaveCount(0);
  await expect(panel).toBeFocused();
  await expect(panel).toHaveAttribute('aria-expanded', 'true');
  await expect(radios.locator('xpath=self::*[@aria-checked="true"]')).toHaveCount(1);
  errors.assertClean();
});
