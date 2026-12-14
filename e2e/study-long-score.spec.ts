import { expect, test, type Page } from '@playwright/test';
import { newStudy, reviseStudy, type Study } from '../src/domain/studies';
import { blankTab } from '../src/domain/studyTab';
import { createEmptyBar } from '../src/domain/tabBars';
import { getDefaultTuningForStringCount } from '../src/domain/tuning';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

async function openStudy(page: Page, study: Study) {
  await stubExternalNetwork(page);
  await page.addInitScript(row => {
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
    localStorage.setItem('guitarist_tools_studies_fallback_v1', JSON.stringify({ studies: [row], replace: true }));
  }, reviseStudy(study));
  await gotoAppRoute(page, '#/exercises?tab=' + study.id);
}

function eighthNotes(length: number, bpm = 80) {
  const study = newStudy('guitar', 'custom-mixed-rows');
  study.title = 'Eighth notes';
  study.views = ['tab'];
  study.bpm = bpm;
  const tab = blankTab(study, study.title);
  tab.bars = Array.from({ length }, (_, i) => {
    const bar = createEmptyBar(i, 4, 8);
    for (const col of bar.columns) col.notes.push({ fret: 12, midiNote: 76, stringIndex: 0, durationSteps: 1 });
    return bar;
  });
  return { ...study, tab };
}

test('sparse passages fit four bars across and reserve space for markings by row', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const study = eighthNotes(16, 240);
  study.countIn = 0;
  study.tab.bars[5]!.columns[0]!.pickStroke = 'down';
  study.tab.bars[9]!.columns[0]!.isPalmMuted = true;
  study.tab.bars[13]!.columns[0]!.dynamic = 'mf';

  await page.setViewportSize({ width: 1900, height: 900 });
  await openStudy(page, study);
  const bar = (i: number) => page.locator('[data-bar-index="' + i + '"]');
  const heading = (i: number) => bar(i).locator('[class*="heading"]');
  await expect(page.locator('[data-headroom]').first().locator('button')).toHaveCount(4);
  await expect(heading(0)).toHaveCSS('height', '32px');
  for (const i of [4, 5, 8, 9, 12, 13]) await expect(heading(i)).toHaveCSS('height', '64px');

  // When the row splits, a plain bar no longer needs its neighbor's clearance.
  await page.setViewportSize({ width: 393, height: 852 });
  for (const i of [4, 8, 12]) await expect(heading(i)).toHaveCSS('height', '32px');
  for (const i of [5, 9, 13]) await expect(heading(i)).toHaveCSS('height', '64px');
  const from = page.getByLabel('Bars · From');
  await from.fill('5');
  await from.press('Enter');
  const to = page.getByLabel('Bars · To');
  await to.fill('6');
  await to.press('Enter');
  const loop = page.getByRole('checkbox', { name: 'Loop' });
  if (!(await loop.isChecked())) await loop.check();
  await expect(bar(4)).toBeInViewport();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(bar(5).locator('mark')).toBeInViewport();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  errors.assertClean();
});

// Isolate the three cases so one wide bar cannot mask another by widening the whole score.
for (const kind of ['chordName', 'annotation', 'ghosts'] as const) {
  test(`adjacent eighth notes leave room for ${kind}`, async ({ page }) => {
    const errors = attachErrorWatchers(page);
    const study = eighthNotes(12);
    const columns = study.tab.bars[0]!.columns;
    const labels = kind === 'chordName' ? ['F#m7(b5)', 'B7(#5#9)'] : ['Palm mute', 'Open tone'];
    if (kind === 'ghosts') {
      for (const col of columns) {
        col.notes = [
          { fret: 12, midiNote: 76, stringIndex: 0, ghost: true, finger: '1', durationSteps: 1 },
          { fret: 14, midiNote: 73, stringIndex: 1, ghost: true, finger: '3', durationSteps: 1 },
        ];
      }
    } else {
      labels.forEach((text, i) => { columns[i + 3]![kind] = text; });
    }
    await page.setViewportSize({ width: 1440, height: 910 });
    await openStudy(page, study);
    const bar = page.locator('[data-bar-index="0"]');
    await expect(bar.locator('[class*="heading"]')).toHaveCSS('height', kind === 'ghosts' ? '32px' : '64px');
    const runs = kind === 'ghosts'
      ? [bar.locator('[data-fret="12"]'), bar.locator('[data-fret="14"]')]
      : [bar.locator('svg text')];
    await expect(runs[0]!).toHaveText(kind === 'ghosts' ? Array(8).fill('(12)1') : labels);
    if (kind === 'ghosts') await expect(runs[1]!).toHaveText(Array(8).fill('(14)3'));
    await page.evaluate(async () => { await document.fonts.ready; });
    for (const width of [1440, 1900]) {
      await page.setViewportSize({ width, height: 910 });
      for (const run of runs) await expect.poll(() => run.evaluateAll(nodes => {
        const boxes = nodes.map(node => node.getBoundingClientRect());
        return boxes.length > 1 && boxes.every((box, i) => box.width > 0 && (!i || box.left >= boxes[i - 1]!.right));
      })).toBe(true);
    }
    errors.assertClean();
  });
}

test('plain and marked headings fit without playhead overlap at 125% and 200% text size', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const study = eighthNotes(12, 120);
  study.countIn = 0;
  Object.assign(study.tab.bars[0]!, { bpm: 80, section: 'Verse' });
  Object.assign(study.tab.bars[8]!, { bpm: 80, section: 'Chorus' });
  study.tab.bars[8]!.columns[0]!.pickStroke = 'down';
  await page.setViewportSize({ width: 1440, height: 910 });
  await openStudy(page, study);

  const plainBar = page.locator('[data-bar-index="0"]');
  const markedBar = page.locator('[data-bar-index="8"]');
  await expect(plainBar.locator('xpath=ancestor::div[@data-headroom]')).toHaveAttribute('data-headroom', 'false');
  await expect(markedBar.locator('xpath=ancestor::div[@data-headroom]')).toHaveAttribute('data-headroom', 'true');

  const loop = page.getByRole('checkbox', { name: 'Loop' });
  if (!(await loop.isChecked())) await loop.check();

  const assertBarLayout = async (barLocator: ReturnType<Page['locator']>, expectedText: string) => {
    const heading = barLocator.locator('[class*="heading"]');
    await expect(heading).toContainText(expectedText);
    await expect.poll(() => heading.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    await expect.poll(() => barLocator.evaluate(el => {
      const labels = el.parentElement!.querySelectorAll('[class*="labels"] > span');
      const strings = el.querySelectorAll('[class*="string"]');
      return labels.length === 6 && strings.length === 6 && [...labels].every((label, i) => {
        const rect = label.getBoundingClientRect();
        return Math.abs(rect.top + rect.height / 2 - strings[i]!.getBoundingClientRect().top) <= 1;
      });
    })).toBe(true);
    await barLocator.click();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(barLocator.locator('mark')).toBeVisible();
    await expect.poll(() => barLocator.evaluate(el => {
      const headingEl = el.querySelector<HTMLElement>('[class*="heading"]');
      const markEl = el.querySelector<HTMLElement>('mark');
      if (!headingEl || !markEl) return false;
      const range = document.createRange();
      range.selectNodeContents(headingEl);
      return markEl.getBoundingClientRect().top >= range.getBoundingClientRect().bottom;
    })).toBe(true);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
  };

  for (const rootFontSize of ['20px', '24px', '32px'] as const) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, rootFontSize);
    await assertBarLayout(plainBar, '80 BPM · Verse');
    await assertBarLayout(markedBar, '80 BPM · Chorus');
  }
  errors.assertClean();
});

// Match the size and tuning of the continuous full-neck study without storing a personal score.
test('163 seven-string bars use the remaining viewport and follow the selected staff', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const study = newStudy('guitar', 'custom-long-score');
  study.title = '7-String Permutations - Full Neck (Continuous, 22 Frets)';
  study.tuning = getDefaultTuningForStringCount(7);
  study.strings = [1,2,3,4,5,6,7];
  study.views = ['tab'];
  study.meters = Array.from({ length: 163 }, () => study.meters[0]!);
  study.tab = blankTab(study, study.title);
  study.tab.bars.forEach((bar, i) => {
    for (let j = 0; j < (i === 162 ? 2 : 8); j++) {
      const stringIndex = i % 7;
      const fret = (j + i) % 23;
      bar.columns[j * 2]!.notes.push({ fret, stringIndex, durationSteps: 2,
        midiNote: study.tuning.midiNotes[stringIndex]! + fret });
    }
  });
  await openStudy(page, study);
  await expect(page.locator('[data-fret]')).toHaveCount(1298);

  // WebKit can round subpixel backgrounds away on a 1x display.
  const zoom = await page.addStyleTag({ content: 'body { zoom: 85%; }' });
  try {
    const strings = page.locator('[data-bar-index="0"] [class*="string"]');
    await expect(strings).toHaveCount(7);
    const heights = await strings.evaluateAll(lines =>
      lines.map(line => line.getBoundingClientRect().height * devicePixelRatio));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(1);
  } finally {
    await zoom.evaluate(style => style.remove());
  }

  const sheet = page.locator('[class*="sheet"]').first();
  for (const [width, height] of [[1680, 1200], [1280, 820], [390, 844], [844, 390], [1280, 900]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => sheet.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el.scrollHeight > el.clientHeight && rect.width <= innerWidth
        && rect.bottom >= innerHeight - 115
        && (rect.bottom <= innerHeight || rect.height <= 273);
    })).toBe(true);
  }
  await page.locator('[data-bar-index="9"]').click();
  const to = page.getByLabel('Bars · To');
  await to.selectText();
  await to.pressSequentially('16');
  await expect(to).toHaveValue('16');
  // Draft does not commit mid-typing; commits cleanly on Enter.
  await expect(page.locator('[data-bar-index][aria-pressed=true]')).toHaveCount(1);
  await to.press('Enter');
  await expect(page.locator('[data-bar-index][aria-pressed=true]')).toHaveCount(7);
  await page.getByRole('button', { name: 'Clear selection' }).click();
  const from = page.getByLabel('Bars · From');
  await expect(from).toBeFocused();
  await from.fill('155');
  await from.press('Enter');
  const current = page.locator('[data-bar-index="154"]');
  await expect(current).toHaveAttribute('aria-current', 'true');
  await expect(current).toHaveAttribute('tabindex', '0');
  await expect(current).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeInViewport();
  errors.assertClean();
});
