import { expect, test } from '@playwright/test';
import { newStudy, reviseStudy } from '../src/domain/studies';
import { blankTab } from '../src/domain/studyTab';
import { getDefaultTuningForStringCount } from '../src/domain/tuning';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

// Match the size and tuning of the continuous full-neck study without storing a personal score.
test('163 seven-string bars use the remaining viewport and follow the selected staff', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await stubExternalNetwork(page);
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
  await page.addInitScript(row => {
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' },
    }));
    localStorage.setItem('guitarist_tools_studies_fallback_v1', JSON.stringify({ studies: [row], replace: true }));
  }, reviseStudy(study));
  await gotoAppRoute(page, '#/exercises?tab=' + study.id);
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
