import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PdfPageCanvas, serializePdfDocument } from '../src/domain/pdf/pdfWriter';
import { generateTabPdf } from '../src/domain/pdf/tabPdfGenerator';
import { displacedRiff } from '../src/domain/studyPatterns';
import { getTuningConfigByPresetId } from '../src/domain/tuning';
import { installDesktopHarness, type DesktopHarnessOptions } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

interface AiHarness {
  __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
  __GT_TEST_TAURI__: { getDocs: () => Record<string, string> };
  streams: { id: string; provider: string; kind: string; png: boolean; lowF: boolean; strip?: number }[];
  rejectStrip?: number;
  cancelled: string[];
  finishLate: () => void;
}

async function desktopImport(page: Page, consent: 'OpenAI' | 'Gemini', hold = false) {
  await installAiHarness(page);
  return openDesktopImport(page, consent, hold);
}

async function installAiHarness(page: Page, options?: DesktopHarnessOptions) {
  await installDesktopHarness(page, options);
  await stubExternalNetwork(page);
  await page.route(/api\.openai\.com|generativelanguage\.googleapis\.com/, route => route.abort());
}

async function openDesktopImport(page: Page, consent?: 'OpenAI' | 'Gemini', hold: boolean | number = false) {
  await gotoAppRoute(page, '#/settings#gemini');
  await page.evaluate(hold => {
    const harness = window as unknown as AiHarness;
    const api = harness.__TAURI_INTERNALS__;
    const invoke = api.invoke;
    const configured = new Set<string>();
    harness.streams = [];
    harness.cancelled = [];
    api.invoke = async (cmd, args) => {
      const provider = String(args?.provider);
      const id = String(args?.requestId);
      if (cmd === 'tab_ai_set_key') {
        if (args?.key) configured.add(provider);
        else configured.delete(provider);
        return {
          configured: configured.has(provider),
          remembered: false,
          storeAvailable: true,
          storedForSessionOnly: false,
        };
      }
      if (cmd === 'tab_ai_forget_key') {
        configured.delete(provider);
        return {
          configured: false,
          remembered: false,
          storeAvailable: true,
          storedForSessionOnly: false,
        };
      }
      if (cmd === 'tab_ai_key_status') {
        return {
          configured: configured.has(provider),
          remembered: false,
          storeAvailable: true,
          storedForSessionOnly: false,
        };
      }
      if (cmd === 'tab_ai_has_key') return configured.has(provider);
      if (cmd === 'tab_ai_cancel') {
        harness.cancelled.push(id);
        return;
      }
      if (cmd !== 'tab_ai_stream') return invoke(cmd, args);
      if (!configured.has(provider)) throw new Error('missing_key');
      const channel = args?.onChunk as { onmessage: (text: string) => void };
      const body = JSON.stringify(args?.payload);
      const header = body.includes('Copy only explicitly printed');
      const openai = provider === 'openai';
      const strip = Number(/STRIP (\d+) of /.exec(body)?.[1]) || undefined;
      const reject = strip !== undefined && strip === harness.rejectStrip;
      harness.streams.push({
        id, provider, strip, kind: header ? 'header' : 'bars',
        png: body.includes('iVBORw0KGgo'), lowF: body.includes('Line 8 = F1'),
      });
      const text = JSON.stringify(header
        ? { header: 'Tuning: F Standard', labels: [] }
        : { bpm: 113, bars: [{ steps: 8, notes: [{ s: 8, f: 2 + (strip ?? 1), t: 2, d: reject ? 7 : 4 }] }] });
      const events = openai
        ? [{ type: 'response.output_text.delta', delta: text }, { type: 'response.completed' }]
        : [{ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }];
      const sse = events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('');
      // Finish the SSE frame after the command returns, as Tauri can do.
      channel.onmessage(sse.slice(0, 33));
      const finish = () => channel.onmessage(sse.slice(33));
      if (!header && (hold === true || hold === strip)) {
        await new Promise<void>(resolve => { harness.finishLate = () => { finish(); resolve(); }; });
      } else {
        requestAnimationFrame(finish);
      }
      return { status: 200, chunks: 2 };
    };
  }, hold);

  for (const name of consent ? ['Gemini', 'OpenAI'] : ['OpenAI']) {
    const form = page.getByRole('form', { name: name + ' API key' });
    await form.locator('input[type=password]').fill('mock-' + name);
    await form.getByRole('button', { name: 'Use for this session' }).click();
    const scanCheckbox = form.getByRole('checkbox', { name: /Read tuning automatically/i });
    await expect(scanCheckbox).toBeVisible();
    if (name === consent) await scanCheckbox.check();
  }
  await page.getByRole('complementary', { name: 'Studio navigation' })
    .getByRole('link', { name: 'Tabs', exact: true }).click();
  await page.getByRole('button', { name: 'Import Tab', exact: true }).first().click();
  const modal = page.getByRole('dialog', { name: 'Import Tab' });
  await expect(modal.getByLabel('AI provider')).toHaveValue('openai');
  return modal;
}

async function scannedTab(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 410;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    ctx.font = '16px sans-serif';
    ctx.fillText('Tuning: F Standard', 30, 40);
    for (let i = 0; i < 8; i++) ctx.fillRect(30, 100 + 18 * i, 660, 1);
    ctx.fillText('3', 196, 232);
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  return { name: 'scan.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') };
}

async function scannedPdf(page: Page, pages = 1) {
  const jpeg = await scannedTab(page);
  const print = await page.context().newPage();
  try {
    const image = '<img src="data:image/jpeg;base64,' + jpeg.buffer.toString('base64') + '">';
    await print.setContent('<style>body{margin:0} img{display:block} img+img{break-before:page}</style>' +
      image.repeat(pages));
    const buffer = await print.pdf({ width: '720px', height: '420px' });
    return { name: 'scan.pdf', mimeType: 'application/pdf', buffer };
  } finally {
    await print.close();
  }
}

function vectorTab() {
  const tuning = getTuningConfigByPresetId('8-f-standard')!;
  const { bytes } = generateTabPdf({
    title: 'Vector', bpm: 88, guitarTuning: tuning,
    tracks: [{ name: 'Guitar', guitarTuning: tuning, bpm: 88, bars: displacedRiff(tuning).slice(0, 2) }],
  });
  return { name: 'vector.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) };
}

const streams = (page: Page) => page.evaluate(() => (window as unknown as AiHarness).streams);
const savedTabs = (page: Page) => page.evaluate(() => {
  const docs = (window as unknown as AiHarness).__GT_TEST_TAURI__.getDocs();
  const { tabs } = JSON.parse(docs['tab-library'] ?? '{"tabs":[]}');
  return tabs.filter((tab: { sourceFileName?: string }) =>
    ['scan.jpg', 'scan.pdf', 'vector.pdf', 'flagged.pdf'].includes(tab.sourceFileName ?? ''));
});

for (const name of ['OpenAI', 'Gemini'] as const) {
  test(name + ' reads a scan only with its own consent and preserves the low string and rhythm', async ({ page }) => {
    const modal = await desktopImport(page, name);
    const provider = name.toLowerCase();
    const picker = modal.getByLabel('AI provider');
    await picker.selectOption(name === 'Gemini' ? 'openai' : 'gemini');
    await modal.locator('input[type=file]').setInputFiles(await scannedPdf(page));
    await expect(modal.getByRole('status')).toContainText('8 tab lines detected');
    expect(await streams(page)).toEqual([]);
    await picker.selectOption(provider);
    const status = modal.getByRole('status');
    await expect(status).toContainText('Page 1 · Tuning header · Read by ' + name);
    await modal.getByLabel('Tab tuning').selectOption('8-drop-e');
    await expect(status).toContainText('Suggested tuning · 8-String F Standard');
    await expect(status).toContainText('Read by ' + name);
    await modal.getByRole('button', { name: 'Use suggestion' }).click();
    await expect(modal.getByLabel('Tab tuning')).toHaveValue('8-f-standard');
    expect(await streams(page)).toMatchObject([{ provider, kind: 'header', png: true }]);
    await modal.getByRole('button', { name: 'Import and edit' }).click();
    await expect(modal).toHaveCount(0);
    expect(await streams(page)).toMatchObject([
      { provider, kind: 'header' }, { provider, kind: 'bars', lowF: true, png: true },
    ]);
    await expect.poll(() => savedTabs(page)).toMatchObject([{
      tuning: { presetId: '8-f-standard' }, bpm: 113,
      bars: [{ stepsPerBar: 8, columns: expect.arrayContaining([
        expect.objectContaining({ stepInBar: 2, notes: [expect.objectContaining({
          stringIndex: 7, fret: 3, midiNote: 32, durationSteps: 4,
        })] }),
      ]) }],
    }]);
  });
}

for (const force of [false, true]) {
  test('vector PDF ' + (force ? 'uses OpenAI when explicitly requested' : 'stays offline by default'), async ({ page }) => {
    const modal = await desktopImport(page, 'OpenAI');
    await modal.locator('input[type=file]').setInputFiles(vectorTab());
    await expect(modal.getByLabel('Tab tuning')).toHaveValue('8-f-standard');
    const override = modal.getByRole('checkbox', { name: 'Use AI even when offline PDF import is available' });
    await expect(override).not.toBeChecked();
    if (force) await override.check();
    await modal.getByRole('button', { name: 'Import and edit' }).click();
    await expect(modal).toHaveCount(0);
    expect(await streams(page)).toMatchObject(force ? [{ provider: 'openai', kind: 'bars', png: true }] : []);
    await expect.poll(async () => (await savedTabs(page))[0]?.bars.length).toBe(force ? 1 : 2);
  });
}

test.describe('PDF recovery', () => {
  test.use({ hasTouch: true });

  test('keeps the strips around a bad bar and retries only the gap after a reload', async ({ page }) => {
    await installAiHarness(page, {
      initialDocsByDir: {
        '/Users/test/GuitaristTools': { practice: JSON.stringify({ version: 2, globalRigEnabled: true }) },
      },
    });
    const modal = await openDesktopImport(page);
    const pdf = await scannedPdf(page, 3);
    await page.evaluate(() => { (window as unknown as AiHarness).rejectStrip = 2; });
    await modal.locator('input[type=file]').setInputFiles(pdf);
    await expect(modal.getByLabel('String count')).toHaveValue('8');
    await modal.getByRole('button', { name: 'Import and edit' }).click();
    await expect(modal.getByRole('button', { name: 'Retry missing strips' })).toBeEnabled();
    await expect(modal).toContainText('Invalid duration in bar 1');
    await expect(modal).not.toContainText('Verifying bars');
    expect((await streams(page)).map(s => s.strip)).toEqual([1, 2, 3]);
    expect(await savedTabs(page)).toEqual([]);

    // Verify .caution warning color is not overridden by .evidence strong and audit WCAG 2.1 AA.
    const cautionColors = await modal.locator('strong', { hasText: 'Strip 2' }).evaluate(el => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--status-warning)';
      el.parentElement!.appendChild(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return { actual: getComputedStyle(el).color, expected };
    });
    expect(cautionColors.actual).toBe(cautionColors.expected);

    const failedStateAxe = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(failedStateAxe.violations).toEqual([]);

    // Verify discard confirmation uses distinct accessible names, passes WCAG 2.1 AA, and restores focus.
    const discardBtn = modal.getByRole('button', { name: 'Discard saved progress', exact: true });
    await discardBtn.click();
    await expect(modal.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(1);
    const cancelDiscardBtn = modal.getByRole('button', { name: 'Cancel · Discard saved progress', exact: true });
    const confirmDeleteBtn = modal.getByRole('button', { name: 'Delete · Discard saved progress', exact: true });
    await expect(cancelDiscardBtn).toBeVisible();
    await expect(confirmDeleteBtn).toBeVisible();
    const confirmStateAxe = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(confirmStateAxe.violations).toEqual([]);
    await cancelDiscardBtn.click();
    await expect(discardBtn).toBeFocused();

    // Discard all in-memory state and reopen the same PDF with only OpenAI configured.
    await page.goto('about:blank');
    const reopened = await openDesktopImport(page);
    await page.setViewportSize({ width: 393, height: 852 });
    await reopened.locator('input[type=file]').setInputFiles(pdf);
    const retry = reopened.getByRole('button', { name: 'Retry missing strips' });
    await expect(retry).toBeEnabled();
    expect(await streams(page)).toEqual([]);
    await expect(page.locator('[aria-label="Active global rig"]')).toBeVisible();
    await reopened.getByRole('link').last().scrollIntoViewIfNeeded();
    await retry.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const clearance = await retry.evaluate(button => {
      const box = button.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!;
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return { clickable: button.contains(hit), above: box.bottom < nav.getBoundingClientRect().top };
    });
    expect(clearance).toEqual({ clickable: true, above: true });
    await retry.tap();
    await expect(reopened).toHaveCount(0);
    expect((await streams(page)).map(s => s.strip)).toEqual([2]);
    await expect.poll(() => savedTabs(page)).toMatchObject([{
      bars: [3, 4, 5].map(fret => ({
        columns: expect.arrayContaining([expect.objectContaining({
          notes: [expect.objectContaining({ stringIndex: 7, fret })],
        })]),
      })),
    }]);
  });
});

async function startHeldPdf(page: Page, { failSecond = false, useDetected = false } = {}) {
  await installAiHarness(page, {
    initialDocsByDir: {
      '/Users/test/GuitaristTools': { practice: JSON.stringify({ version: 2, globalRigEnabled: true }) },
    },
  });
  const modal = await openDesktopImport(page, undefined, 2);
  const pdf = await scannedPdf(page, 3);
  if (failSecond) await page.evaluate(() => { (window as unknown as AiHarness).rejectStrip = 2; });
  await modal.locator('input[type=file]').setInputFiles(pdf);
  await expect(modal.getByLabel('String count')).toHaveValue('8');
  if (!useDetected) await modal.getByLabel('Tab tuning').selectOption('8-f-standard');
  await modal.getByRole('button', { name: 'Import and edit' }).click();
  await expect.poll(async () => (await streams(page)).map(s => s.strip)).toEqual([1, 2]);
  await expect(modal).toContainText('1 of 3 strips complete');
  const status = page.getByRole('button', { name: /^Tab import\b/i });
  return { modal, status, pdf };
}

test('dismissing a running PDF import keeps it alive across routes until Open tab', async ({ page }) => {
  const { modal, status } = await startHeldPdf(page, { useDetected: true });

  // A real backdrop click covers both native light-dismiss and the pointer fallback.
  await page.mouse.click(5, 5);
  await expect(modal).toBeHidden();
  await expect(status).toBeFocused();
  await expect(status).toHaveAccessibleName(/scan\.pdf.*Strip 2.*1 of 3 strips complete/i);
  await status.click();
  await expect(modal).toContainText('1 of 3 strips complete');
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(status).toBeFocused();
  await status.click();
  await modal.getByRole('button', { name: 'Close dialog' }).click();
  await expect(modal).toBeHidden();
  await expect(status).toBeFocused();
  await expect(status).toBeVisible();

  await page.getByRole('navigation', { name: 'Primary', exact: true })
    .getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/#\/settings/);
  await expect(status).toBeVisible();
  // Granting header consent here applies to future scans only.
  await page.getByRole('form', { name: 'OpenAI API key' })
    .getByRole('checkbox', { name: /Read tuning automatically/i }).check();
  expect(await page.evaluate(() => (window as unknown as AiHarness).cancelled)).toEqual([]);
  await page.evaluate(() => (window as unknown as AiHarness).finishLate());
  await expect(status).toHaveAccessibleName(/Open tab/i);
  await expect.poll(() => savedTabs(page)).toHaveLength(1);
  expect((await streams(page)).map(s => s.strip)).toEqual([1, 2, 3]);
  await expect(page).toHaveURL(/#\/settings/);
  const [doc] = await savedTabs(page);
  expect(doc.bars).toHaveLength(3);
  await status.click();
  await expect(page).toHaveURL(url => url.hash === '#/tabs?tab=' + doc.id);
  await expect(page.getByRole('textbox', { name: 'Tab title' })).toHaveValue('scan');
  await expect(status).toBeHidden();
});

test('restoring a job avoids a duplicate request and protects an unsaved tab', async ({ page }) => {
  const { modal, status } = await startHeldPdf(page);
  await modal.getByRole('button', { name: 'Run in background' }).click();
  await page.getByRole('button', { name: 'Import Tab', exact: true }).first().click();
  await expect(modal).toContainText('1 of 3 strips complete');
  await page.keyboard.press('Escape');
  await expect(status).toBeVisible();
  await page.getByRole('button', { name: 'New Tab', exact: true }).first().click();
  const title = page.getByRole('textbox', { name: 'Tab title' });
  await title.fill('Still editing');
  await page.evaluate(() => (window as unknown as AiHarness).finishLate());
  await expect(status).toHaveAccessibleName(/Open tab/);
  expect((await streams(page)).map(s => s.strip)).toEqual([1, 2, 3]);
  await expect(title).toHaveValue('Still editing');
  await status.click();
  const guard = page.getByRole('dialog', { name: 'Unsaved tab changes' });
  await guard.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(title).toHaveValue('Still editing');
  await expect(status).toBeVisible();
});

test('resetting the library cancels hidden work and ignores its late response', async ({ page }) => {
  const { modal, status } = await startHeldPdf(page);
  const pending = (await streams(page))[1]!;
  await modal.getByRole('button', { name: 'Run in background' }).click();
  await page.getByRole('navigation', { name: 'Primary', exact: true })
    .getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reset everything', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset everything', exact: true }).click();
  await expect(status).toBeHidden();
  await expect.poll(() => page.evaluate(() => (window as unknown as AiHarness).cancelled)).toEqual([pending.id]);
  await page.evaluate(() => (window as unknown as AiHarness).finishLate());
  expect((await streams(page)).map(s => s.strip)).toEqual([1, 2]);
  expect(await savedTabs(page)).toEqual([]);
});

test('explicit cancellation keeps validated strips and offers the saved tuning on reopen', async ({ page }) => {
  const { modal, status, pdf } = await startHeldPdf(page);
  const pending = (await streams(page))[1]!;
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as AiHarness).cancelled)).toEqual([pending.id]);
  await page.evaluate(() => (window as unknown as AiHarness).finishLate());
  await expect(modal).toBeHidden();
  await expect(status).toBeHidden();
  expect(await savedTabs(page)).toEqual([]);

  await page.goto('about:blank');
  const reopened = await openDesktopImport(page, undefined, 2);
  await reopened.locator('input[type=file]').setInputFiles(pdf);
  await expect(reopened.getByLabel('String count')).toHaveValue('8');
  const tuning = reopened.getByLabel('Tab tuning');
  await tuning.selectOption('8-drop-e');
  await expect(reopened).toContainText('Saved progress uses a different tuning');
  await expect(tuning).toHaveValue('8-drop-e');
  await reopened.getByRole('button', { name: 'Use saved tuning' }).click();
  await expect(tuning).toHaveValue('8-f-standard');
  const resume = reopened.getByRole('button', { name: 'Resume import' });
  await expect(resume).toBeEnabled();
  expect(await streams(page)).toEqual([]);
  await resume.click();
  await expect.poll(async () => (await streams(page)).map(s => s.strip)).toEqual([2]);
  await expect(reopened).toContainText(/Reusing 1 saved strip/i);
  await page.evaluate(() => (window as unknown as AiHarness).finishLate());
  await expect(reopened).toBeHidden();
  expect((await streams(page)).map(s => s.strip)).toEqual([2, 3]);
  await expect.poll(() => savedTabs(page)).toMatchObject([{
    tuning: { presetId: '8-f-standard' },
    bars: [3, 4, 5].map(fret => ({
      columns: expect.arrayContaining([expect.objectContaining({
        notes: [expect.objectContaining({ stringIndex: 7, fret, midiNote: 29 + fret })],
      })]),
    })),
  }]);
});

test.describe('Background PDF import on phones', () => {
  test.use({ hasTouch: true });

  test('the status stays reachable above navigation and opens a failed strip for review', async ({ page }) => {
    const { modal, status } = await startHeldPdf(page, { failSecond: true });
    await page.setViewportSize({ width: 393, height: 852 });
    await modal.getByRole('button', { name: 'Run in background' }).tap();
    await expect(modal).toBeHidden();
    await expect(status).toHaveAccessibleName(/scan\.pdf.*Strip 2.*1 of 3 strips complete/i);
    await page.evaluate(() => (window as unknown as AiHarness).finishLate());
    await expect(status).toHaveAccessibleName(/Needs attention/i);
    await expect(page.locator('[aria-label="Active global rig"]')).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await status.evaluate(button => {
      const box = button.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!;
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return button.contains(hit) && box.bottom < nav.getBoundingClientRect().top;
    })).toBe(true);
    await status.tap();
    await expect(modal).toContainText('2 of 3 strips complete');
    await expect(modal).toContainText('Invalid duration in bar 1');
    await expect(modal.getByRole('button', { name: 'Retry missing strips' })).toBeEnabled();
    expect((await streams(page)).map(s => s.strip)).toEqual([1, 2, 3]);
    expect(await savedTabs(page)).toEqual([]);
  });

  test('phone landscape deduplicates safe-area padding across GlobalRigBar, TabImportStatus, and main', async ({ page }) => {
    const { modal, status } = await startHeldPdf(page, { failSecond: true });
    await page.setViewportSize({ width: 852, height: 393 });
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--safe-top', '20px');
    });
    await modal.getByRole('button', { name: 'Run in background' }).tap();
    await expect(modal).toBeHidden();
    await expect(status).toBeVisible();

    const landscapeMetrics = await page.evaluate(() => {
      const rig = document.querySelector('[aria-label="Active global rig"]');
      const banner = document.querySelector('[data-tab-import]');
      const main = document.getElementById('main-content');
      const rail = document.querySelector('nav[data-mobile-nav="true"]');
      if (!rig || !banner || !main || !rail) return null;
      const rigRect = rig.getBoundingClientRect();
      const bannerRect = banner.getBoundingClientRect();
      const mainRect = main.getBoundingClientRect();
      const railRect = rail.getBoundingClientRect();
      return {
        bannerPaddingTop: parseFloat(getComputedStyle(banner).paddingTop),
        mainPaddingTop: parseFloat(getComputedStyle(main).paddingTop),
        bannerBelowRig: bannerRect.top >= rigRect.bottom - 1,
        mainBelowBanner: mainRect.top >= bannerRect.bottom - 1,
        bannerClearOfRail: bannerRect.left >= railRect.right - 1,
      };
    });
    expect(landscapeMetrics).not.toBeNull();
    expect(landscapeMetrics!.bannerPaddingTop).toBe(0);
    expect(landscapeMetrics!.mainPaddingTop).toBeLessThanOrEqual(10);
    expect(landscapeMetrics!.bannerBelowRig).toBe(true);
    expect(landscapeMetrics!.mainBelowBanner).toBe(true);
    expect(landscapeMetrics!.bannerClearOfRail).toBe(true);

    // Transition to attention and verify WCAG 2.1 AA on the status banner
    await page.evaluate(() => (window as unknown as AiHarness).finishLate());
    await expect(status).toHaveAccessibleName(/Needs attention/i);
    const bannerAxe = await new AxeBuilder({ page })
      .include('[data-tab-import]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(bannerAxe.violations).toEqual([]);
  });
});

test('cancelling an import discards a late successful stream', async ({ page }) => {
  const modal = await desktopImport(page, 'Gemini', true);
  await modal.locator('input[type=file]').setInputFiles(await scannedTab(page));
  await modal.getByRole('button', { name: 'Import and edit' }).click();
  await expect.poll(() => streams(page)).toMatchObject([{ provider: 'openai', kind: 'bars' }]);
  const [request] = await streams(page);
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as AiHarness).cancelled)).toEqual([request!.id]);
  await page.evaluate(() => (window as unknown as AiHarness).finishLate());
  await expect(modal).toHaveCount(0);
  await expect(page).toHaveURL(/#\/tabs$/);
  await expect(page.getByRole('textbox', { name: 'Tab title' })).toHaveCount(0);
  expect(await savedTabs(page)).toEqual([]);
});

test('flagged vector PDF offers opt-in Retry with AI without uploading automatically (#127)', async ({
  page,
}) => {
  const modal = await desktopImport(page, 'OpenAI');
  const sparse = new PdfPageCanvas();
  for (let i = 0; i < 8; i++) sparse.drawLine(50, 100 + i * 10, 550, 100 + i * 10, { width: 0.6 });
  sparse.drawText('0', 120, 172, { font: 'F2', size: 8 });
  sparse.drawText('3', 220, 162, { font: 'F2', size: 8 });
  const flaggedPdf = {
    name: 'flagged.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(
      serializePdfDocument([sparse], { title: 'Flagged', creator: 'Test', producer: 'Test' }),
    ),
  };

  await modal.locator('input[type=file]').setInputFiles(flaggedPdf);
  const status = modal.getByRole('status');
  await expect(status).toContainText('Check timing in bars 1');
  await expect(status).toContainText('Check the layout on pages 1');

  // Automatic uploads stay off until the user opts in
  expect(await streams(page)).toEqual([]);
  const retryBtn = modal.getByRole('button', { name: 'Retry with AI', exact: true });
  await expect(retryBtn).toBeVisible();
  await expect(retryBtn).toBeEnabled();

  // Selecting Offline only hides Retry with AI
  await modal.getByLabel('AI provider').selectOption('offline');
  await expect(retryBtn).toHaveCount(0);
  await modal.getByLabel('AI provider').selectOption('openai');
  await expect(retryBtn).toBeVisible();

  // Clicking Retry with AI explicitly sends the PDF to the chosen AI provider and imports
  await retryBtn.click();
  await expect(modal).toHaveCount(0);
  expect(await streams(page)).toMatchObject([{ provider: 'openai', kind: 'bars', png: true }]);
  await expect.poll(async () => (await savedTabs(page))[0]?.sourceFileName).toBe('flagged.pdf');
});

test('remembered desktop key hydrates on cold start directly from Tabs without visiting Settings (#130)', async ({
  page,
}) => {
  await installDesktopHarness(page);
  await stubExternalNetwork(page);
  await page.route(/api\.openai\.com|generativelanguage\.googleapis\.com/, route => route.abort());

  // Save a remembered OpenAI key in the OS credential store mock.
  await gotoAppRoute(page, '#/settings#gemini');
  const openaiForm = page.getByRole('form', { name: 'OpenAI API key' });
  await openaiForm.getByRole('checkbox', { name: /Remember on this device/i }).check();
  await openaiForm.locator('input[type=password]').fill('sk-cold-start-130');
  await openaiForm.getByRole('button', { name: 'Save on this device' }).click();
  await expect(openaiForm).toContainText('Remembered on this device');

  // Install a stream handler for the next cold-start page load that relies on OS-store hydration.
  await page.addInitScript(() => {
    const harness = window as unknown as AiHarness;
    const api = harness.__TAURI_INTERNALS__;
    const baseInvoke = api.invoke;
    harness.streams = [];
    harness.cancelled = [];
    api.invoke = async (cmd, args) => {
      if (cmd !== 'tab_ai_stream') return baseInvoke(cmd, args);
      const provider = String(args?.provider ?? '');
      const hasKey = await baseInvoke('tab_ai_has_key', { provider });
      if (!hasKey) throw new Error('missing_key');
      const channel = args?.onChunk as { onmessage: (text: string) => void };
      const body = JSON.stringify(args?.payload);
      harness.streams.push({
        id: String(args?.requestId ?? ''),
        provider,
        kind: 'bars',
        png: body.includes('iVBORw0KGgo'),
        lowF: body.includes('Line 8 = F1'),
      });
      const text = JSON.stringify({
        bpm: 120,
        bars: [{ steps: 8, notes: [{ s: 8, f: 3, t: 2, d: 4 }] }],
      });
      const sse = [
        { type: 'response.output_text.delta', delta: text },
        { type: 'response.completed' },
      ]
        .map(event => 'data: ' + JSON.stringify(event) + '\n\n')
        .join('');
      requestAnimationFrame(() => channel.onmessage(sse));
      return { status: 200, chunks: 1 };
    };
  });

  // Cold-start reload straight onto #/tabs (never visiting Settings after reload).
  await page.goto('about:blank');
  await gotoAppRoute(page, '#/tabs');
  await page.getByRole('button', { name: 'Import Tab', exact: true }).first().click();
  const modal = page.getByRole('dialog', { name: 'Import Tab' });
  await expect(modal.getByLabel('AI provider')).toHaveValue('openai');

  await modal.locator('input[type=file]').setInputFiles(await scannedTab(page));
  await modal.getByRole('button', { name: 'Import and edit' }).click();
  await expect(modal).toHaveCount(0);
  expect(await streams(page)).toMatchObject([{ provider: 'openai', kind: 'bars', png: true }]);
  await expect.poll(async () => (await savedTabs(page))[0]?.sourceFileName).toBe('scan.jpg');
});
