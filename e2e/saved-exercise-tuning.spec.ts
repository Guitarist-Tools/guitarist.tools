import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

test('an exercise and its Tabs module can both apply a saved seven-string tuning', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
  await page.addInitScript(() => {
    const key = 'guitarist_tools_v2_data';
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      savedTunings: [
        { id: 'seven', name: 'Low F seven',
          tuning: { stringCount: 7, presetId: 'custom', midiNotes: [58, 54, 49, 44, 39, 34, 29] } },
        { id: 'bass', name: 'Low bass',
          tuning: { instrument: 'bass', stringCount: 4, presetId: 'custom', midiNotes: [43, 38, 33, 24] } },
      ],
    }));
  });
  await gotoAppRoute(page, '#/exercises?edit=new');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tuning = page.getByRole('combobox', { name: 'Tuning preset', exact: true });
  const label = 'Low F seven · 7 strings';
  await page.getByLabel('Exercise title', { exact: true }).fill('Low F study');
  await page.locator('summary').filter({ hasText: 'Instrument and fretboard' }).click();
  await expect(tuning).toHaveValue('6-standard');
  await expect(tuning).not.toContainText('Low bass');
  await tuning.selectOption({ label });
  await expect(page.getByRole('radio', { name: '7 strings' })).toBeChecked();
  await button('Use Settings tuning').click();
  await expect(tuning).toHaveValue('6-standard');

  await button('Tabs').click();
  await button('Edit tab').click();
  const dialog = page.getByRole('dialog', { name: 'Edit tab' });
  const tabTuning = dialog.getByRole('combobox', { name: 'Tab tuning', exact: true });
  await expect(tabTuning).toHaveValue('6-standard');
  await expect(tabTuning).not.toContainText('Low bass');
  await tabTuning.selectOption({ label });
  await expect(dialog.getByLabel('String count', { exact: true })).toHaveValue('7');
  const dialogAudit = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(dialogAudit.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
  const lowF = dialog.getByRole('button', { name: /^Bar 1, step 1, string F,/ });
  await lowF.click();
  await page.keyboard.press('5');
  await expect(lowF).toHaveAccessibleName('Bar 1, step 1, string F, fret 5');
  await dialog.getByRole('button', { name: 'Apply update' }).click();
  await expect(tuning.locator('option:checked')).toHaveText(label);

  await button('Save').first().click();
  await expect(button('Low F study')).toBeVisible();
  await page.reload();
  await button('Low F study').click();
  await button('Edit').click();
  await button('Edit tab').click();
  await expect(tabTuning.locator('option:checked')).toHaveText(label);
  await expect(lowF).toHaveAccessibleName('Bar 1, step 1, string F, fret 5');
  errors.assertClean();
});
