import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 450, height: 852 } });

test('exercise tempo, multipliers and nudges stay separate on narrow touch screens', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
  });
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-articulation');
  await page.getByRole('button', { name: 'Controls', exact: true }).tap();
  await page.getByRole('button', { name: 'Metronome', exact: true }).tap();
  const tempo = page.getByRole('spinbutton', { name: 'Tempo (BPM) · 1/4' });
  for (const width of [450, 320]) {
    await page.setViewportSize({ width, height: 852 });
    await expect(tempo).toBeVisible();
    const layout = await tempo.evaluate(input => {
      const row = input.closest<HTMLElement>('[class*="studioBpmRow"]')!;
      const controls = [...row.querySelectorAll('button, label')].map(el => el.getBoundingClientRect());
      const overlap = controls.some((a, i) => controls.slice(i + 1).some(b =>
        Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 &&
        Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1));
      const label = input.closest('label')!;
      return {
        overlap,
        clipped: row.scrollWidth > row.clientWidth + 1 || label.scrollWidth > label.clientWidth + 1,
        touchTargets: controls.every(box => box.width >= 44 && box.height >= 44),
      };
    });
    expect(layout, `Tempo controls at ${width}px`).toEqual({ overlap: false, clipped: false, touchTargets: true });
    await tempo.tap();
    await expect(tempo).toBeFocused();
    await tempo.fill('135');
    await tempo.press('Enter');
    await page.getByRole('button', { name: 'Increase tempo by 5 BPM', exact: true }).tap();
    await expect(tempo).toHaveValue('140');
  }
  errors.assertClean();
});
