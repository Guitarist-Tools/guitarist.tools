import { expect, test, type Page } from '@playwright/test';
import { generateTabPdf } from '../src/domain/pdf/tabPdfGenerator';
import { displacedRiff } from '../src/domain/studyPatterns';
import { getTuningConfigByPresetId } from '../src/domain/tuning';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

function score(preset: string) {
  const tuning = getTuningConfigByPresetId(preset)!;
  const bars = displacedRiff(tuning).slice(0, 2);
  const { bytes } = generateTabPdf({
    title: 'Displaced pedal', guitarTuning: tuning, bpm: 88,
    tracks: [{ name: 'Guitar', bars, guitarTuning: tuning, bpm: 88 }],
  });
  return { name: preset + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) };
}

async function openImport(page: Page) {
  await stubExternalNetwork(page);
  await gotoAppRoute(page, '#/tabs');
  const actions = page.getByRole('button', { name: 'Tab library actions' });
  if (page.viewportSize()!.width <= 900) {
    await actions.click();
    await page.getByText('Import Tab', { exact: true }).first().click();
  } else {
    await page.getByRole('button', { name: 'Import Tab', exact: true }).first().click();
  }
  return page.getByRole('dialog', { name: 'Import Tab' });
}

test('reads actual PDF tuning and respects manual override on replacement', async ({ page }) => {
  const modal = await openImport(page);
  const input = modal.locator('input[type=file]');
  await input.setInputFiles(score('8-f-standard'));
  await expect(modal.getByLabel('String count')).toHaveValue('8');
  await expect(modal.getByLabel('Tab tuning')).toHaveValue('8-f-standard');
  await expect(modal.getByRole('status')).toContainText('Printed tuning');
  await input.setInputFiles(score('7-bb-standard'));
  await expect(modal.getByLabel('Tab tuning')).toHaveValue('7-bb-standard');
  await modal.getByLabel('Tab tuning').selectOption('7-drop-a');
  await expect(modal.getByRole('status')).toContainText('disagree');
  await input.setInputFiles(score('7-bb-standard'));
  await expect(modal.getByRole('status')).toContainText('disagree');
  await expect(modal.getByLabel('Tab tuning')).toHaveValue('7-drop-a');
  await modal.getByRole('button', { name: 'Import and edit' }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByLabel('Tab tuning').first()).toHaveValue('7-drop-a');
});

test.describe('portrait tab import', () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  test('the last import control is reachable after detection', async ({ page }) => {
    const modal = await openImport(page);
    await modal.locator('input[type=file]').setInputFiles(score('8-f-standard'));
    await expect(modal.getByLabel('Tab tuning')).toHaveValue('8-f-standard');
    const submit = modal.getByRole('button', { name: 'Import and edit' });
    await modal.getByRole('link').last().scrollIntoViewIfNeeded();
    await expect(submit).toBeEnabled();
    const clearance = await submit.evaluate(el => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!;
      return { clickable: el.contains(hit), above: box.bottom < nav.getBoundingClientRect().top };
    });
    expect(clearance).toEqual({ clickable: true, above: true });
  });
});
