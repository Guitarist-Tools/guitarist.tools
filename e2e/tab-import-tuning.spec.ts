import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PdfPageCanvas, serializePdfDocument } from '../src/domain/pdf/pdfWriter';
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
  const status = modal.getByRole('status');
  await expect(status).toContainText('Suggested tuning · 8-String F Standard');
  await expect(status).toContainText('Page 1 · Tuning header');
  await expect(status).toContainText('Bars · 2 · Rhythm estimated from note spacing.');
  await expect(status).not.toContainText('%');
  await input.setInputFiles(score('7-bb-standard'));
  await expect(modal.getByLabel('Tab tuning')).toHaveValue('7-bb-standard');
  await modal.getByLabel('Tab tuning').selectOption('7-drop-a');
  await expect(status).toContainText('disagree');
  await expect(status).toContainText('Suggested tuning · 7-String Bb Standard');
  const conflictAxe = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(conflictAxe.violations).toEqual([]);
  await modal.getByRole('button', { name: 'Use suggestion' }).click();
  await expect(modal.getByLabel('Tab tuning')).toHaveValue('7-bb-standard');
  await expect(status).not.toContainText('disagree');
  const detectedAxe = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(detectedAxe.violations).toEqual([]);
  await expect(modal.getByRole('button', { name: /7-bb-standard\.pdf \d+ KB/ })).toBeVisible();
  await modal.getByLabel('Tab tuning').selectOption('7-drop-a');
  await input.setInputFiles(score('7-bb-standard'));
  await expect(modal.getByRole('status')).toContainText('disagree');
  await expect(modal.getByLabel('Tab tuning')).toHaveValue('7-drop-a');
  await modal.getByRole('button', { name: 'Import and edit' }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByLabel('Tab tuning').first()).toHaveValue('7-drop-a');
});

test('distinguishes string labels, uncertain bar timing and a conflicting header', async ({ page }) => {
  const modal = await openImport(page);
  const status = modal.getByRole('status');
  const input = modal.locator('input[type=file]');
  const upload = (pages: PdfPageCanvas[]) => input.setInputFiles({
    name: 'examples.pdf', mimeType: 'application/pdf',
    buffer: Buffer.from(serializePdfDocument(pages, { title: 'Examples', creator: 'Test', producer: 'Test' })),
  });
  const labels = new PdfPageCanvas();
  ['G', 'D', 'A', 'E', 'B'].forEach((pitch, i) => {
    labels.drawText(pitch + '|---0---|', 20, 100 + i * 12, { font: 'F4', size: 9 });
  });
  await upload([new PdfPageCanvas(), labels]);
  await expect(status).toContainText('Page 2 · String labels');
  await expect(modal.getByLabel('Tab tuning')).toHaveValue('5-bass-standard');

  const sparse = new PdfPageCanvas();
  for (let i = 0; i < 7; i++) sparse.drawLine(50, 100 + i * 10, 550, 100 + i * 10, { width: 0.6 });
  sparse.drawText('0', 120, 162, { font: 'F2', size: 8 });
  sparse.drawText('6', 220, 152, { font: 'F2', size: 8 });
  await upload([sparse]);
  await expect(status).toContainText('7 tab lines detected');
  await expect(status).not.toContainText('Suggested tuning');
  await expect(status).toContainText('Check timing in bars 1');
  await expect(status).toContainText('Check the layout on pages 1');
  const cautionAxe = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(cautionAxe.violations).toEqual([]);

  const cover = new PdfPageCanvas();
  cover.drawText('Tuning: F Standard', 20, 50, { font: 'F1', size: 12 });
  await upload([cover, sparse]);
  await expect(status).toContainText('Page 1 · Tuning header · 8-String F Standard');
  await expect(status).toContainText('7 tab lines detected');
  await expect(status).toContainText('disagree');
  await expect(modal.getByLabel('String count')).toHaveValue('7');
  await expect(modal.getByRole('button', { name: 'Use suggestion' })).toHaveCount(0);

  // Switching to a conflicting string count keeps the tuning conflict without a misleading offline fallback hint.
  await modal.getByLabel('String count').selectOption('6');
  await expect(status).toContainText('disagree');
  await expect(status).not.toContainText('Set an API key in Settings');
});

test.describe('portrait tab import', () => {
  test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  test('the last import control is reachable after detection', async ({ page }) => {
    const modal = await openImport(page);
    await modal.getByRole('link').last().scrollIntoViewIfNeeded();
    await modal.locator('input[type=file]').setInputFiles(score('8-f-standard'));
    await expect(modal.getByRole('status')).toBeInViewport({ ratio: 1 });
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
