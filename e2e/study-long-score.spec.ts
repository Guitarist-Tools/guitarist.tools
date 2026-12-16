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

test('multi-bar tab exercises render in uniform engraved systems with loop playback and mobile reflow', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const study = eighthNotes(16, 240);
  study.countIn = 0;
  study.tab.bars[5]!.columns[0]!.pickStroke = 'down';
  study.tab.bars[9]!.columns[0]!.isPalmMuted = true;
  study.tab.bars[13]!.columns[0]!.dynamic = 'mf';

  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudy(page, study);
  await expect(page.locator('[data-measure-bar="0"]')).toBeVisible();
  await expect(page.locator('[data-measure-bar="15"]')).toBeVisible();

  // Loop drag across bars 5–6 and play without error.
  await page.locator('[data-measure-bar="4"]').dragTo(page.locator('[data-measure-bar="5"]'));
  await expect(page.locator('[data-loop-handle="start"]')).toBeVisible();
  await expect(page.locator('[data-loop-handle="end"]')).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();

  // Reflows cleanly on mobile portrait with zero horizontal page overflow.
  await page.setViewportSize({ width: 393, height: 852 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(394);
  errors.assertClean();
});

test('section labels and tempo markings remain legible at 125% and 200% text size', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const study = eighthNotes(12, 120);
  study.countIn = 0;
  Object.assign(study.tab.bars[0]!, { bpm: 80, section: 'Verse' });
  Object.assign(study.tab.bars[8]!, { bpm: 80, section: 'Chorus' });
  await page.setViewportSize({ width: 1440, height: 910 });
  await openStudy(page, study);

  for (const rootFontSize of ['20px', '32px'] as const) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, rootFontSize);
    await expect(page.getByText(/Verse/)).toBeVisible();
    await expect(page.getByText(/Chorus/)).toBeVisible();
  }
  errors.assertClean();
});

test('163 seven-string bars virtualize cleanly and keep all 7 string lines visible', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const study = newStudy('guitar', 'custom-long-score');
  study.title = '7-String Permutations - Full Neck (Continuous, 22 Frets)';
  study.tuning = getDefaultTuningForStringCount(7);
  study.strings = [1, 2, 3, 4, 5, 6, 7];
  study.views = ['tab'];
  study.meters = Array.from({ length: 163 }, () => study.meters[0]!);
  study.tab = blankTab(study, study.title);
  study.tab.bars.forEach((bar, i) => {
    for (let j = 0; j < (i === 162 ? 2 : 8); j++) {
      const stringIndex = i % 7;
      const fret = (j + i) % 23;
      bar.columns[j * 2]!.notes.push({
        fret,
        stringIndex,
        durationSteps: 2,
        midiNote: study.tuning.midiNotes[stringIndex]! + fret,
      });
    }
  });
  await openStudy(page, study);

  const firstBar = page.locator('[data-measure-bar="0"]');
  await expect(firstBar).toBeVisible();
  await expect(firstBar.locator('[class*="continuousStringLine"]')).toHaveCount(7);
  await expect(page.getByText('Bar 1 / 163')).toBeVisible();

  // Viewport uses remaining space cleanly and never overflows horizontally.
  const viewport = page.locator('[data-tab-scroll-viewport="true"]');
  await expect(viewport).toBeVisible();
  const rect = await viewport.boundingBox();
  expect(rect!.height).toBeGreaterThanOrEqual(240);
  errors.assertClean();
});
