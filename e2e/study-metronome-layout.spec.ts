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
  const tempo = page.getByRole('spinbutton', { name: 'Tempo (BPM) · 1/4' });
  await expect(tempo).toBeVisible();
  await expect(page.locator('[data-study-controls-drawer] input[type="range"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Metronome', exact: true }).tap();
  for (const width of [450, 393, 320]) {
    await page.setViewportSize({ width, height: 852 });
    await expect(tempo).toBeVisible();
    const layout = await tempo.evaluate(input => {
      const row = input.closest<HTMLElement>('[class*="tempoStrip"]')!;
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
    await expect(page.getByRole('button', { name: 'Log 140', exact: true })).toBeVisible();
  }
  errors.assertClean();
});

test('an expanded exercise keeps pattern Reset reachable above the fixed navigation with the rig visible', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, globalRigEnabled: true, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
  });
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-displacement');
  await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Controls').tap();
  await button('Metronome').tap();
  await page.getByRole('combobox', { name: 'Note value', exact: true }).selectOption('sixteenth');
  const reset = button('Reset · Metronome');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => reset.evaluate(el => {
    const drawer = el.closest('[data-study-controls-drawer="true"]')!;
    drawer.scrollTop = drawer.scrollHeight;
    const viewport = drawer.getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    return window.scrollY === 0 && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom &&
      bounds.bottom < nav.top && el.contains(hit);
  })).toBe(true);
  await reset.tap();
  await expect(page.getByRole('combobox', { name: 'Note value', exact: true })).toHaveValue('beat');
});
