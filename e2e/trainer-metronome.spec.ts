import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

for (const trainer of ['open-chords', 'barre-chords', 'strumming', 'call-response', 'gallop-sync']) {
  test(trainer + ' uses the practice pulse editor on its existing transport', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/exercises?tab=' + trainer);
    const panel = page.getByRole('button', { name: 'Practice metronome', exact: true });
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
      const start = trainer === 'call-response' ? 'Start Call & Response' : 'Start';
      await page.getByRole('button', { name: start, exact: true }).click();
      // Triplets fall between beat, eighth and sixteenth grading slots.
      await page.waitForFunction(() => {
        const dot = document.querySelector('button[data-tick][aria-current="step"]');
        return dot && Number(dot.getAttribute('data-tick')) % 6 !== 0;
      });
      await page.getByRole('button', { name: 'Stop', exact: true }).click();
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
});
