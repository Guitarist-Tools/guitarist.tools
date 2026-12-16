import { expect, test, type Locator } from '@playwright/test';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

const lowF = [29, 34, 39, 44, 49, 54, 58];

function selectedPitches(group: Locator) {
  return group.locator('select').evaluateAll(selects =>
    selects.map(select => Number((select as HTMLSelectElement).value)));
}

test('save the low seven strings of F standard and reuse the tuning in Import Tab', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings');
  const preset = page.getByRole('combobox', { name: 'Tuning preset' });
  const name = page.getByRole('textbox', { name: 'Tuning name' });
  const pitches = page.getByRole('group', { name: 'Open string pitches' });
  const radio = (count: number) => page.getByRole('radio', { name: count + ' strings', exact: true });
  const button = (label: string) => page.getByRole('button', { name: label, exact: true });
  await radio(8).click();
  await preset.selectOption('8-f-standard');
  await preset.selectOption('custom');
  await name.fill('Low F');
  await radio(7).click();
  await expect(name).toHaveValue('Low F');
  expect(await selectedPitches(pitches)).toEqual(lowF);
  await radio(8).click();
  expect(await selectedPitches(pitches)).toEqual([...lowF, 63]);
  await radio(7).click();
  const lowest = pitches.getByLabel('String 7 pitch');
  await lowest.selectOption({ label: 'E1' });
  await button('Raise string 7 by a semitone').click();
  await expect(lowest).toHaveValue('29');
  await button('Save and apply').click();
  const label = 'Low F · 7 strings';
  await expect(preset.locator('option:checked')).toHaveText(label);
  await radio(6).click();
  await expect.poll(() => page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('guitarist_tools_v2_data') ?? '{}');
    return [data.guitarTuning?.stringCount, data.savedTunings?.[0]?.name];
  })).toEqual([6, 'Low F']);

  await page.reload();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Tabs', exact: true }).click();
  await button('Import Tab').first().click();
  const modal = page.getByRole('dialog', { name: 'Import Tab' });
  const count = modal.getByLabel('String count');
  const tuning = modal.getByLabel('Tab tuning');
  await expect(count).toHaveValue('6');
  await tuning.selectOption({ label });
  await expect(count).toHaveValue('7');
  await count.selectOption('8');
  await tuning.selectOption({ label });
  await expect(count).toHaveValue('7');
  await expect(tuning.locator('option:checked')).toHaveText(label);
  await modal.getByRole('button', { name: 'Customize individual string pitches' }).click();
  const popover = modal.getByRole('dialog', { name: /Custom Per-String/ });
  await expect(popover).toBeVisible();
  expect(await selectedPitches(popover)).toEqual(lowF);
});

test('editing and deleting a saved name keeps the selected pitches', async ({ page }) => {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/settings');
  const preset = page.getByRole('combobox', { name: 'Tuning preset' });
  const name = page.getByRole('textbox', { name: 'Tuning name' });
  const card = page.locator('section').filter({ has: preset }).last();
  const button = (label: string) => card.getByRole('button', { name: label, exact: true });
  const lowest = page.getByLabel('String 6 pitch');
  await preset.selectOption('custom');
  await name.fill('   ');
  await expect(button('Save and apply')).toBeDisabled();
  await lowest.selectOption('29');
  await name.fill('Low strings');
  await button('Save and apply').click();
  await button('Edit').click();
  await name.fill('Low strings II');
  await lowest.selectOption('30');
  await button('Update tuning').click();
  await expect(preset.locator('option:checked')).toHaveText('Low strings II · 6 strings');
  await preset.selectOption('custom');
  await name.fill('Copy');
  await expect(button('Save and apply')).toBeDisabled();
  await lowest.selectOption('31');
  await name.fill('low STRINGS ii');
  await expect(button('Save and apply')).toBeDisabled();
  await button('Cancel').click();
  await expect(lowest).toHaveValue('30');
  await button('Edit').click();
  await button('Delete').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(preset).not.toContainText('Low strings II');
  await expect(lowest).toHaveValue('30');
});

test.describe('portrait custom tuning', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });

  test('the last string control stays above the bottom navigation', async ({ page }) => {
    await stubExternalNetwork(page);
    await page.addInitScript(() => localStorage.setItem('guitarist_tools_v2_data',
      JSON.stringify({ version: 2, globalRigEnabled: true })));
    await gotoAppRoute(page, '#/tabs');
    await expect(page.locator('[aria-label="Active global rig"]')).toBeVisible();
    await page.getByRole('button', { name: 'Tab library actions' }).tap();
    await page.getByText('Import Tab', { exact: true }).first().tap();
    const modal = page.getByRole('dialog', { name: 'Import Tab' });
    await modal.getByLabel('String count').selectOption('8');
    await modal.getByLabel('Tab tuning').selectOption('custom');
    const popover = modal.getByRole('dialog', { name: /Custom Per-String/ });
    await popover.evaluate(el => el.scrollTop = el.scrollHeight);
    const last = popover.getByRole('button').last();
    await expect(last).toBeInViewport({ ratio: 1 });
    expect(await last.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!;
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return window.scrollY === 0 && button.contains(hit) && rect.bottom < nav.getBoundingClientRect().top;
    })).toBe(true);
    await last.tap();
    await expect(popover.getByLabel('String 1 pitch')).toHaveValue('65');
  });
});
