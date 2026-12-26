import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 2, globalRigEnabled: true, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
    // Run the real scheduler with a silent output in every browser.
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) return args[0];
      return Reflect.apply(connect, this, args);
    } as typeof AudioNode.prototype.connect;
  });
});

function controls(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const toggle = page.getByRole('switch', { name: 'Tempo ramp', exact: true });
  const tempo = field('Tempo (BPM) · 1/4');
  return { button, field, toggle, tempo };
}

test('an Exercise saves a ramp, advances on the audio clock and resets the temporary settings', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const { button, field, toggle, tempo } = controls(page);
  await gotoAppRoute(page, '#/exercises');
  await button('New exercise').click();
  await field('Exercise title').fill('Ramp practice');
  await button('Metronome').click();
  await expect(toggle).not.toBeChecked();
  const normal = page.getByRole('combobox', { name: 'Normal', exact: true });
  const accent = page.getByRole('combobox', { name: 'Accent', exact: true });
  await normal.selectOption('clave-low');
  await accent.selectOption('clave-african');
  await toggle.check();
  await field('Start (BPM)').fill('180');
  await field('Target (BPM)').fill('300');
  await field('Increase by (BPM)').fill('50');
  await field('Every').fill('1');
  await field('Ramp interval').selectOption('loops');
  await button('Save').first().click();
  await expect(button('Ramp practice')).toBeVisible();
  await page.reload();
  await button('Ramp practice').click();
  await expect(toggle).toBeChecked();
  await expect(normal).toHaveValue('clave-low');
  await expect(accent).toHaveValue('clave-african');
  await expect(tempo).toHaveValue('180');
  await expect(field('Ramp interval')).toHaveValue('loops');
  await expect(field('Increase by (BPM)')).toHaveValue('50');
  await expect(field('Every')).toHaveValue('1');
  await expect(page.getByText('0:03 to target', { exact: true })).toBeVisible();
  await button('Play').click();
  await expect(toggle).toBeDisabled();
  await expect(tempo).toHaveValue('230');
  await button('Pause').click();
  await expect(tempo).toHaveValue('230');
  await button('Play').click();
  await expect(tempo).toHaveValue('300');
  await expect(page.getByText('Target reached (300 BPM)')).toBeVisible();
  await button('Stop').click();
  await expect(tempo).toHaveValue('180');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).practiceActivities))
    .toMatchObject([{ metrics: { bpm: 300, usedSpeedRamp: true } }]);
  const steps = field('Start at ramp step');
  await steps.press('ArrowRight');
  await expect(tempo).toHaveValue('230');
  await button('Play').click();
  await expect(tempo).toHaveValue('280');
  await button('Stop').click();
  await field('Start (BPM)').fill('60');
  await expect(tempo).toHaveValue('60');
  await field('Start (BPM)').fill('');
  await field('Start (BPM)').pressSequentially('400');
  await field('Start (BPM)').press('Enter');
  await expect(tempo).toHaveValue('399');
  await expect(field('Target (BPM)')).toHaveValue('400');
  await field('Ramp interval').selectOption('bars');
  await button('Reset · Metronome').click();
  await expect(tempo).toHaveValue('180');
  await expect(field('Ramp interval')).toHaveValue('loops');
  await toggle.uncheck();
  await expect(field('Start (BPM)')).toHaveCount(0);
  await expect(tempo).toBeEnabled();
  errors.assertClean();
});

test.describe('phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
  test('temporary ramp settings and step selector stay above the fixed navigation', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    const { button, field, toggle } = controls(page);
    await gotoAppRoute(page, '#/exercises?tab=study-guitar-displacement');
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await button('Controls').tap();
    await button('Metronome').tap();
    await page.getByRole('combobox', { name: 'Normal', exact: true }).selectOption('clave-low');
    await page.getByRole('combobox', { name: 'Accent', exact: true }).selectOption('clave-african');
    await toggle.check();
    await field('Start (BPM)').fill('60');
    await field('Target (BPM)').fill('120');
    await page.evaluate(() => window.scrollTo(0, 0));
    const slider = field('Start at ramp step');
    await expect.poll(() => slider.evaluate(el => {
      const drawer = el.closest('[data-study-controls-drawer="true"]')!;
      drawer.scrollTop = drawer.scrollHeight;
      const viewport = drawer.getBoundingClientRect();
      const bounds = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
      const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      return window.scrollY === 0 && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom &&
        bounds.bottom < nav.top && el.contains(hit) && drawer.scrollWidth <= drawer.clientWidth + 1;
    })).toBe(true);
    await slider.tap();
    await expect(slider).toHaveAttribute('aria-valuetext', '90 BPM');
    await button('Reset · Metronome').tap();
    await expect(toggle).not.toBeChecked();
    await page.setViewportSize({ width: 320, height: 760 });
    const normal = page.getByRole('combobox', { name: 'Normal', exact: true });
    const accent = page.getByRole('combobox', { name: 'Accent', exact: true });
    await expect(accent).toHaveValue('');
    await accent.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await accent.boundingBox())!.y > (await normal.boundingBox())!.y).toBe(true);
    await expect(accent).toBeInViewport({ ratio: 1 });
    errors.assertClean();
  });
});
