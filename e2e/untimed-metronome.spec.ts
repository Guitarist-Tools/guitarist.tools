import { expect, test } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

for (const [trainer, preview] of [
  ['bending', 'Hear Target'],
  ['legato', 'Hear Pattern'],
  ['bass-patterns', 'Hear Bass Line'],
] as const) {
  test(`${trainer} keeps a temporary Studio click separate from reference playback`, async ({ page }) => {
    await stubExternalNetwork(page);
    const errors = attachErrorWatchers(page);
    if (trainer === 'bass-patterns') {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoAppRoute(page, '#/settings');
      await page.getByRole('radio', { name: 'Bass', exact: true }).click();
    }
    await gotoAppRoute(page, '#/exercises?tab=' + trainer);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const practice = button('Metronome');
    const meter = page.getByRole('combobox', { name: 'Time signature' });
    const tempo = page.getByRole('slider', { name: 'Tempo slider in BPM' });
    await expect(practice).toHaveAttribute('aria-expanded', 'false');
    await practice.click();
    const originalMeter = await meter.inputValue();
    const originalTempo = await tempo.inputValue();
    await expect(page.getByRole('button', { name: /tempo by/i })).toHaveText(['−5', '+5']);
    await expect(page.getByRole('button', { name: 'Halve tempo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Double tempo' })).toBeVisible();
    await meter.selectOption('7/8');
    await tempo.press('ArrowRight');
    await expect(tempo).toHaveValue(String(Number(originalTempo) + 1));
    if (trainer === 'bass-patterns') await assertLayoutAndControlGeometry(page, 'Mobile bass metronome');

    const pulse = page.getByRole('group', { name: 'Pulse pattern' }).getByRole('button').first();
    await pulse.press('Space');
    await expect(button('Start')).toBeVisible();
    await page.locator('main h1').focus();
    await page.keyboard.press('Space');
    await expect(button('Stop')).toBeVisible();
    await button(preview).click();
    await expect(button('Start')).toBeVisible();
    if (trainer === 'bass-patterns') await expect(button('Stop Preview')).toBeVisible();
    await button('Start').click();
    await expect(button(preview)).toBeVisible();

    await practice.click();
    await expect(tempo).toHaveCount(0);
    await practice.click();
    await expect(button('Start')).toBeVisible();
    await expect(meter).toHaveValue('7/8');
    await gotoAppRoute(page, '#/tools?tool=metronome');
    await expect(meter).toHaveValue(originalMeter);
    await expect(tempo).toHaveValue(originalTempo);
    errors.assertClean();
  });
}
