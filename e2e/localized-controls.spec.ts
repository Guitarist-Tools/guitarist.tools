import { expect, test } from '@playwright/test';
import { de } from '../src/i18n/locales/de';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubExternalNetwork(page);
  await page.addInitScript(() => localStorage.setItem('gt_language', 'de'));
});

test('Tabs localizes folder actions and keeps the folder name', async ({ page }) => {
  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: de['tabs.newFolder'] }).first().click();
  await page.getByRole('textbox', { name: de['ui.folderName'] }).fill('Tour 2026');
  await page.getByRole('button', { name: de['ui.createFolder'] }).click();
  await page.getByRole('button', { name: `${de['tabs.folderActions']} · Tour 2026` }).click();
  await expect(page.getByText(de['ui.rename'], { exact: true })).toBeVisible();
  await expect(page.getByText(de['common.delete'], { exact: true })).toBeVisible();
});

test('Builder localizes exercise options while preserving drill IDs', async ({ page }) => {
  await gotoAppRoute(page, '#/workouts');
  await page.getByRole('button', { name: de['builder.configure'] }).first().click();
  const editor = page.getByRole('dialog');
  const type = editor.getByRole('combobox', { name: de['builder.exerciseType'] });
  await type.selectOption('legato');
  const pattern = editor.getByRole('combobox', { name: de['builder.pattern'] });
  await pattern.selectOption({ label: de['builder.legato.trill-34'] });
  await expect(pattern).toHaveValue('trill-34');
  await type.selectOption('bending');
  await expect(editor.getByRole('group', { name: de['builder.strings'] })).toBeVisible();
});

test('Songs localizes marker controls and keeps custom marker names', async ({ page }) => {
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/track-extraction');
  await page.getByText('Neon Riff (Studio Session)').first().click();
  const panel = page.getByRole('region', { name: de['markers.panel'] });
  await panel.getByRole('button', { name: de['markers.marker'], exact: true }).click();
  const edit = de['markers.edit'].replace('{name}', `${de['markers.marker']} 1`);
  await panel.getByRole('button', { name: edit }).click();
  const name = panel.getByRole('textbox', { name: de['markers.name'] });
  await name.fill('Solo A');
  await name.press('Enter');
  await expect(panel.getByText('Solo A', { exact: true })).toBeVisible();
});
