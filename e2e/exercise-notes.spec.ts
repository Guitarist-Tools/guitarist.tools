import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createBlankRoutine, createStudyBlock } from '../src/domain/linkedWorkouts';
import { newStudy, reviseStudy } from '../src/domain/studies';
import { blankTab } from '../src/domain/studyTab';
import { attachErrorWatchers, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

const exercise = '#/exercises?tab=custom-permutations';
const description = `1234 | 3214 | 3412 | 1432 | 1342 | 1324
3124 | 3142 | 1423 | 4123 | 4132 | 1243
4213 | 4231 | 2134 | 3241 | 2143 | 4312
3421 | 2341 | 2413 | 4321 | 2431 | 2314`;

async function openScore(page: Page) {
  await stubExternalNetwork(page);
  const study = newStudy('guitar', 'custom-permutations');
  study.title = 'Permutations';
  study.cues = description;
  study.views = ['tab'];
  study.meters = Array.from({ length: 48 }, () => study.meters[0]!);
  study.tab = blankTab(study, study.title);
  for (const bar of study.tab.bars) {
    bar.columns[0]!.notes.push({ stringIndex: 0, fret: 5, midiNote: 69, durationSteps: 2 });
  }
  const row = reviseStudy(study);
  const workout = createBlankRoutine('guitar', 'Morning');
  workout.blocks.push(createStudyBlock({ ...study, revision: row.revision }));
  await page.addInitScript(({ row, workout }) => {
    const key = 'guitarist_tools_v2_data';
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' }, customWorkouts: [workout],
    }));
    localStorage.setItem('guitarist_tools_studies_fallback_v1', JSON.stringify({ studies: [row], replace: true }));
  }, { row, workout });
  await gotoAppRoute(page, exercise);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const notes = page.getByRole('textbox', { name: 'Notes', exact: true });
  await expect(button('Description')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  await expect(button('Notes')).toHaveAttribute('aria-expanded', 'false');
  return { notes, button, workout, row };
}

test('notes follow a linked exercise across playback, reload and a routine without changing its score', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  const { notes, button, workout, row } = await openScore(page);
  const sheet = page.locator('[data-tab-scroll-viewport="true"]').first();
  const top = () => sheet.evaluate(el => Math.round(el.getBoundingClientRect().top));
  const originalTop = await top();
  await button('Description').click();
  await expect.poll(top).toBeLessThan(originalTop);
  await button('Notes').click();
  await button('Play').click();
  await notes.pressSequentially('Start at 80');
  await notes.press('Enter');
  await notes.pressSequentially('Relax');
  await expect(button('Pause')).toBeVisible();
  await button('Pause').click();
  await page.reload();
  await expect(notes).toHaveValue('Start at 80\nRelax');
  await expect(button('Description')).toHaveAttribute('aria-expanded', 'false');
  await gotoAppRoute(page, '#/session/' + workout.id);
  await expect(notes).toHaveValue('Start at 80\nRelax');
  await button('Description').click();
  await expect(page.getByText(description, { exact: true })).toHaveCount(1);
  await notes.fill('Try 85 next time');
  await expect.poll(() => page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!);
    return [data.exerciseNotes?.[0]?.value, data.customWorkouts[0].blocks[0].widget.revision];
  })).toEqual(['Try 85 next time', row.revision]);
  await gotoAppRoute(page, exercise);
  await expect(notes).toHaveValue('Try 85 next time');
  await notes.clear();
  await page.reload();
  await expect(notes).toHaveValue('');
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  errors.assertClean();
});

test('opening a panel shifts full-page score cleanly without creating a nested box or resetting manual scroll', async ({ page }) => {
  const { button } = await openScore(page);
  const sheet = page.locator('[data-tab-scroll-viewport="true"]').first();
  await expect(sheet).toHaveAttribute('data-scroll-flow', 'page');
  const docTop = () => sheet.evaluate(node => Math.round(node.getBoundingClientRect().top + window.scrollY));
  const closedDocTop = await docTop();
  await button('Notes').click();
  await expect.poll(docTop).toBeGreaterThan(closedDocTop);
  const openDocTop = await docTop();
  const manual = await page.evaluate(() => {
    window.scrollTo({ top: 24, behavior: 'instant' });
    return Math.round(window.scrollY);
  });
  expect(manual).toBe(24);
  await button('Notes').click();
  await expect.poll(docTop).toBe(closedDocTop);
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(manual);
  await button('Notes').click();
  await expect.poll(docTop).toBe(openDocTop);
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(manual);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 852 } });
  test('trainer notes stay reachable when opened from the landscape header', async ({ page }) => {
    await stubExternalNetwork(page);
    await gotoAppRoute(page, '#/exercises?tab=gallop-sync');
    const button = page.getByRole('button', { name: 'Notes', exact: true });
    const notes = page.getByRole('textbox', { name: 'Notes', exact: true });
    await button.tap();
    await expect(notes).toBeInViewport({ ratio: 1 });
    expect(await notes.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
      return rect.bottom < nav.top && document.elementFromPoint(rect.left + 10, rect.bottom - 5) === el;
    })).toBe(true);
    await notes.fill('Relax the wrist.');
    await button.tap();
    await page.setViewportSize({ width: 852, height: 393 });
    await expect(page.locator('[class*="telemetryCard"]')).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(button).toBeInViewport({ ratio: 1 });
    await button.tap();
    await expect(notes).toBeInViewport({ ratio: 1 });
    await expect(notes).toHaveValue('Relax the wrist.');
  });

  test('both panels fit above the scrolling score and preserve an active loop', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    const { notes, button } = await openScore(page);
    const loopBtn = page.getByRole('button', { name: /Loop/i });
    await loopBtn.tap();
    await loopBtn.tap();
    await expect(page.locator('[data-loop-handle="start"]')).toBeVisible();
    await button('Notes').tap();
    await notes.fill('Practice the shift.');
    await expect(page.getByText(description, { exact: true })).toBeVisible();
    for (const width of [393, 320]) {
      await page.setViewportSize({ width, height: 852 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(page.locator('[data-loop-handle="start"]')).toBeVisible();
    }
    await button('Notes').tap();
    await expect(notes).toBeHidden();
    await button('Notes').tap();
    await expect(notes).toHaveValue('Practice the shift.');
    errors.assertClean();
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`expanded description and notes panels pass WCAG 2.1 AA in ${theme} mode`, async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await initTheme(page, theme);
    const { notes, button } = await openScore(page);
    await button('Notes').click();
    await expect(button('Description')).toHaveAttribute('aria-expanded', 'true');
    await expect(button('Notes')).toHaveAttribute('aria-expanded', 'true');
    await notes.fill('Keep alternate picking relaxed at 85 BPM.');
    const audit = await new AxeBuilder({ page })
      .include('#main-content')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(audit.violations).toEqual([]);
    errors.assertClean();
  });
}
