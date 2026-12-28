import { expect, test, type Page } from '@playwright/test';
import { assertLayoutAndControlGeometry, attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function openSettings(page: Page) {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings');
  const amount = page.getByRole('textbox', { name: 'Tempo nudge amount' });
  const unit = page.getByRole('combobox', { name: 'Tempo nudge unit' });
  await expect(amount).toHaveValue('5');
  await expect(unit).toHaveValue('bpm');
  return { amount, unit };
}

test('the same tempo nudge survives reload and a switch from Classic Studio to an Advanced exercise', async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 1000 });
  const errors = attachErrorWatchers(page);
  const { amount, unit } = await openSettings(page);
  await expect(page.getByRole('radio', { name: 'Classic', exact: true })).toBeChecked();
  await unit.selectOption({ label: 'Percentage' });
  await amount.fill('7');
  await amount.press('Enter');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('guitarist_tools_v2_data') ?? '{}').exercisePrefs?.tools?.tempoNudge,
  )).toEqual({ unit: 'percent', value: 7 });
  await page.reload();
  await expect(amount).toHaveValue('7');
  await expect(unit).toHaveValue('percent');

  await gotoAppRoute(page, '#/tools?tool=metronome');
  const slider = page.getByRole('slider', { name: 'Tempo slider in BPM' });
  const increase = page.getByRole('button', { name: 'Increase tempo by 7 percent' });
  await expect(slider).toHaveValue('120');
  await expect(increase).toHaveText('+7%');
  await increase.click();
  await expect(slider).toHaveValue('128');

  await gotoAppRoute(page, '#/settings');
  const advanced = page.getByRole('radio', { name: 'Advanced', exact: true });
  await advanced.click();
  await expect(advanced).toBeChecked();
  await gotoAppRoute(page, '#/exercises?tab=study-guitar-articulation');
  const tempo = page.getByRole('spinbutton', { name: 'Tempo (BPM) · 1/4' });
  await expect(tempo).toHaveValue('80');
  await expect(page.getByRole('button', { name: 'Tempo', exact: true })).toHaveAttribute('aria-expanded', 'true');
  const strip = page.getByRole('group', { name: 'Metronome tempo' });
  await expect(strip.getByRole('button')).toHaveText(['−7%', '+7%', '÷2', '×2']);
  await expect(page.getByRole('slider', { name: 'Speed' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Metronome', exact: true }).click();
  const bounds = await strip.getByRole('button').evaluateAll(buttons => buttons.map(b => b.getBoundingClientRect()));
  expect(bounds.at(-1)!.right - bounds[0]!.left).toBeLessThan(200);
  expect(bounds.at(-1)!.top).toBe(bounds[0]!.top);
  await page.getByRole('button', { name: '75%', exact: true }).click();
  await expect(tempo).toHaveValue('60');
  await increase.click();
  await expect(tempo).toHaveValue('64');
  await expect(page.locator('[data-study-sticky-host]')).not.toContainText(/\d+ BPM/);
  errors.assertClean();
});

test.describe('phone settings', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  test('the tempo nudge fields clear navigation and apply a custom BPM step', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await page.addInitScript(() => {
      const key = 'guitarist_tools_v2_data';
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 2, globalRigEnabled: true }));
    });
    const { amount, unit } = await openSettings(page);
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await assertLayoutAndControlGeometry(page, 'Tempo nudge settings', { maxSelectHeightPx: 50 });
    await unit.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    for (const control of [amount, unit]) {
      await expect.poll(() => control.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.bottom < nav.top && rect.height >= 44 && el.contains(hit);
      })).toBe(true);
    }
    await amount.tap();
    await amount.fill('12');
    await amount.blur();
    await gotoAppRoute(page, '#/tools?tool=metronome');
    await page.getByRole('button', { name: 'Decrease tempo by 12 BPM' }).tap();
    await expect(page.getByRole('slider', { name: 'Tempo slider in BPM' })).toHaveValue('108');
    errors.assertClean();
  });
});
