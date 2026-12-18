import { expect, test, type Page } from '@playwright/test';
import { attachErrorWatchers, gotoAppRoute, stubExternalNetwork } from './helpers';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const column = (bar: number, step: number) => `[data-measure-bar="${bar}"] [data-col-step="${step}"]`;
const lane = (page: Page, bar: number, step: number) => page.locator(column(bar, step));

// A column is active for half a second. Poll on animation frames so assertion
// retries cannot back off past the very step the test is trying to observe.
const waitForPlayhead = (page: Page, bar: number, step: number) =>
  page.waitForFunction(selector => document.querySelector(selector)?.getAttribute('data-playhead') === 'true',
    column(bar, step), { polling: 'raf', timeout: 5000 });

async function openReader(page: Page, count = 6, rig = false, theme: 'manuscript' | 'studio' = 'manuscript') {
  await stubExternalNetwork(page);
  await page.addInitScript(({ count, rig, theme }) => {
    if (localStorage.getItem('guitarist_tools_v2_data')) return;
    localStorage.setItem('guitarist_tools_v2_data', JSON.stringify({
      version: 2, workspaceMode: { instrument: 'guitar', profile: 'advanced' }, globalRigEnabled: rig,
    }));
    localStorage.setItem('color-scheme', theme);
    const bars = Array.from({ length: count }, (_, index) => ({
      index, barNumber: index + 1, beats: 4, beatType: 4, stepsPerBar: 8,
      columns: Array.from({ length: 8 }, (_, stepInBar) => ({
        id: index + '-' + stepInBar, barIndex: index, stepInBar, isPalmMuted: false,
        notes: [{ stringIndex: 1, fret: stepInBar, midiNote: 59 + stepInBar, durationSteps: 1 }],
      })),
    }));
    const now = new Date().toISOString();
    const tab = {
      id: 'reader', title: 'Reading practice', bpm: 60, artist: '', folderId: null,
      tuning: { stringCount: 6, presetId: '6-standard', midiNotes: [64, 59, 55, 50, 45, 40] },
      bars, createdAt: now, updatedAt: now,
    };
    const parts = count > 10 ? {} : {
      activeTrackId: 'lead', tracks: ['lead', 'rhythm'].map(id => ({ id, name: id, role: id, bars })),
    };
    localStorage.setItem('guitarist_tools_tab_library_fallback_v1', JSON.stringify({
      version: 1, folders: [], tabs: [{ ...tab, ...parts }, { ...tab, id: 'second', title: 'Other tab', bars: bars.slice(0, 1) }],
    }));
  }, { count, rig, theme });
  await gotoAppRoute(page, '#/tabs?tab=reader&view=read');
  await expect(button(page, 'Metronome')).toBeVisible();
}

test('reader remembers the mix and tempo across parts without editing the tab', async ({ page }) => {
  const errors = attachErrorWatchers(page);
  await openReader(page);
  const score = () => page.evaluate(() => localStorage.getItem('guitarist_tools_tab_library_fallback_v1'));
  const original = await score();
  const click = page.getByRole('switch', { name: 'Click' });
  const backing = page.getByRole('switch', { name: 'Play backing' });
  const panel = button(page, 'Metronome');
  const sound = page.getByLabel('Metronome sound');
  const tempo = page.getByRole('spinbutton', { name: /Tempo/ });
  await expect(click).toBeChecked();
  await expect(backing).toBeChecked();
  await click.press('Space');
  await backing.press('Space');
  await button(page, 'Count-In').click();
  await button(page, 'Loop On').click();
  await button(page, '75%').click();
  await panel.click();
  await expect(click).not.toBeChecked();
  await tempo.fill('92');
  await tempo.press('Enter');
  await sound.selectOption('cowbell');
  await page.getByLabel('Note value').selectOption('eighth');
  await page.getByLabel('Accent pattern').selectOption('none');
  await page.locator('[data-tick="12"]').click();
  await panel.click();
  await expect(sound).toHaveCount(0);
  await expect(page.locator('[data-tick]')).toHaveCount(0);
  await expect(backing).not.toBeChecked();
  await page.getByLabel('Part', { exact: true }).selectOption('rhythm');
  await expect(tempo).toHaveValue('92');
  await expect(click).not.toBeChecked();
  await lane(page, 2, 3).click();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('guitarist_tools_v2_data')!).tabPracticeById?.reader?.settings?.metronome?.overrides,
  )).toEqual({ '4/4': { 12: 'accent' } });
  await page.reload();
  await expect(tempo).toHaveValue('92');
  await expect(page.getByText('Bar 1 / 6')).toBeVisible();
  await expect(click).not.toBeChecked();
  await expect(backing).not.toBeChecked();
  await expect(button(page, 'Count-In')).toHaveAttribute('aria-pressed', 'false');
  await expect(button(page, 'Loop')).toHaveAttribute('aria-pressed', 'false');
  await expect(button(page, '75%')).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toHaveAttribute('aria-expanded', 'false');
  await panel.click();
  await expect(sound).toHaveValue('cowbell');
  await expect(page.locator('[data-tick="12"]')).toHaveAttribute('data-state', 'accent');
  expect(await score()).toBe(original);
  await gotoAppRoute(page, '#/tabs?tab=second&view=read');
  await expect(click).toBeChecked();
  await expect(tempo).toHaveValue('60');
  await gotoAppRoute(page, '#/tabs?tab=reader&view=read');
  await panel.click();
  await button(page, 'Reset practice settings').click();
  await expect(tempo).toHaveValue('60');
  await expect(backing).toBeChecked();
  await expect(click).toBeChecked();
  await expect(button(page, 'Loop On')).toBeVisible();
  await expect(page.locator('[data-tick]')).toHaveCount(4);
  errors.assertClean();
});

test('a selected column survives the disclosure and plays after a custom pulse edit', async ({ page }) => {
  await openReader(page);
  const panel = button(page, 'Metronome');
  await button(page, 'Count-In').click();
  await lane(page, 1, 1).click();
  await page.keyboard.press('Space');
  await waitForPlayhead(page, 1, 2);
  await button(page, 'Pause').click();
  await lane(page, 2, 3).click();
  await panel.click();
  await page.getByLabel('Note value').selectOption('eighth');
  await panel.click();
  await expect(lane(page, 2, 3)).toHaveAttribute('data-playhead', 'true');
  await button(page, 'Play').click();
  await waitForPlayhead(page, 2, 4);
  await panel.click();
  await expect(page.locator('[data-tick][aria-current="step"]')).toHaveCount(1);
  await lane(page, 4, 1).click();
  await waitForPlayhead(page, 4, 2);
  await button(page, 'Pause').click();
  await expect(page.getByText('Bar 5 / 6')).toBeVisible();
  await button(page, 'Stop').click();
  await expect(page.getByText('Bar 1 / 6')).toBeVisible();
  await panel.click();
  await page.locator('[data-measure-jump-btn]').nth(3).click();
  await expect(lane(page, 3, 0)).toHaveAttribute('data-playhead', 'true');
  await page.keyboard.press('Space');
  await expect(button(page, 'Pause')).toBeVisible();
  await button(page, 'Stop').click();
  await lane(page, 1, 2).dragTo(lane(page, 2, 6));
  await button(page, 'Go to start').click();
  await expect(lane(page, 0, 0)).toHaveAttribute('data-playhead', 'true');
  await expect(page.locator('[data-loop-handle="start"]')).toBeVisible();
  await button(page, 'Stop').click();
  await expect(page.getByText('Bar 2 / 6')).toBeVisible();
  await page.getByRole('main').press('Space');
  await waitForPlayhead(page, 1, 3);
  await button(page, 'Stop').click();
  await page.reload();
  await expect(page.getByText('Bar 1 / 6')).toBeVisible();
  await expect(page.locator('[data-loop-handle]')).toHaveCount(0);
});

async function expectResetReachable(page: Page) {
  const reset = button(page, 'Reset practice settings');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => reset.evaluate(el => {
    const panel = el.closest('[id]')!;
    panel.scrollTop = panel.scrollHeight;
    const bounds = panel.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
    const safeBottom = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
    const bottom = nav.width > nav.height ? nav.top : window.innerHeight - safeBottom;
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return window.scrollY === 0 && rect.top >= bounds.top && rect.bottom <= bounds.bottom &&
      rect.bottom < bottom && el.contains(hit);
  })).toBe(true);
}

test.describe('phone reader', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });

  for (const theme of ['manuscript', 'studio'] as const) {
    test(`both panels stay usable on a multipart tab after rotation (${theme})`, async ({ page }) => {
      const errors = attachErrorWatchers(page);
      await openReader(page, 6, true, theme);
      await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Reading practice' })).toBeVisible();
      await expect(page.getByLabel('Part', { exact: true })).toBeVisible();
      await page.getByText('Click', { exact: true }).tap();
      await button(page, 'Metronome').tap();
      await button(page, 'Controls').tap();
      await expectResetReachable(page);
      await page.setViewportSize({ width: 852, height: 393 });
      await page.evaluate(() => document.documentElement.style.setProperty('--safe-bottom', '21px'));
      await expectResetReachable(page);
      await button(page, 'Hide').tap();
      await button(page, 'Controls').tap();
      await expectResetReachable(page);
      await button(page, 'Reset practice settings').tap();
      await expect(page.getByRole('switch', { name: 'Click' })).toBeChecked();
      errors.assertClean();
    });
  }

  test('keeps the last control above navigation and returns from bar 300', async ({ page }) => {
    const errors = attachErrorWatchers(page);
    await openReader(page, 300, true);
    await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Reading practice' })).toBeVisible();
    const panel = button(page, 'Metronome');
    await page.getByText('Click', { exact: true }).tap();
    await panel.tap();
    await button(page, 'Controls').tap();
    await expectResetReachable(page);
    await button(page, 'Reset practice settings').tap();
    await button(page, 'Hide').tap();
    await panel.tap();
    const viewport = page.locator('[data-tab-scroll-viewport]');
    await viewport.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await lane(page, 299, 2).tap();
    await expect(page.getByText('Bar 300 / 300')).toBeVisible();
    await button(page, 'Go to start').tap();
    await expect(lane(page, 0, 0)).toBeInViewport();
    await expect(page.getByText('Bar 1 / 300')).toBeVisible();
    for (const width of [393, 320]) {
      await page.setViewportSize({ width, height: 852 });
      const toolbar = page.locator('[data-study-toolbar] [role="toolbar"]');
      await expect.poll(() => toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    errors.assertClean();
  });
});
