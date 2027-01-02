import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { SONGS_FOLDER_ID } from '../src/domain/tabBuilder';
import { structuredBarsToTabBars } from '../src/domain/tabModel';
import { installDesktopHarness, MOCK_SONG_JOB_ID } from './desktop-harness';
import { assertLayoutAndControlGeometry, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

async function openPractice(page: Page, theme: 'dark' | 'light') {
  await stubExternalNetwork(page);
  await initTheme(page, theme);
  const now = new Date().toISOString();
  const dates = { createdAt: now, updatedAt: now };
  const bars = structuredBarsToTabBars(Array.from({ length: 96 }, (_, index) => ({
    barNumber: index + 1, steps: 8, notes: [{ s: 5, f: 2, t: 0, d: 8 }],
  })));
  const markers = Array.from({ length: 15 }, (_, i) => ({
    id: 'm' + i, time: i / 10, color: 'info',
    label: i === 0 ? 'Intro' : i === 3 || i === 9 ? 'Chorus' : i === 6 ? 'Solo' :
      i === 12 ? 'A very long marker name that should still be readable' : i === 14 ? 'End' : 'Part ' + i,
  }));
  const sections = [
    { id: 'one', name: 'Short', startMarkerId: 'm0', endMarkerId: 'm3' },
    { id: 'two', name: 'Long', startMarkerId: 'm0', endMarkerId: 'm6' },
    { id: 'three', name: 'Chorus', startMarkerId: 'm3', endMarkerId: 'm6' },
  ];
  await installDesktopHarness(page, {
    initialDocsByDir: {
      '/Users/test/GuitaristTools': {
        practice: JSON.stringify({
          version: 2, globalRigEnabled: true,
          trackStudio: {
            songPracticeByJobId: { [MOCK_SONG_JOB_ID]: { markers, sections, markersLocked: true } },
          },
        }),
        'tab-library': JSON.stringify({
          version: 1,
          folders: [{ ...dates, id: SONGS_FOLDER_ID, name: 'Songs', parentId: null }],
          tabs: [{ ...dates, id: 'neon', title: 'Neon Riff', artist: 'Guitarist Tools Trio',
            trackName: 'Guitar', folderId: SONGS_FOLDER_ID, bpm: 120, bars }],
        }),
      },
    },
  });
  await gotoAppRoute(page, `#/track-extraction?song=${MOCK_SONG_JOB_ID}`);
  const controls = page.locator('[data-practice-controls]');
  await expect(controls.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  return controls;
}

async function checkStrip(controls: Locator, narrow: boolean) {
  const geometry = await controls.evaluate(el => {
    const groups = Array.from(el.children);
    const centers = groups.map(row => Array.from(row.children)
      .map(child => child.getBoundingClientRect()).filter(box => box.width > 0)
      .map(box => box.y + box.height / 2));
    return {
      centers,
      overflow: groups.some(row => row.scrollWidth > row.clientWidth + 1),
    };
  });
  expect(geometry.overflow).toBe(false);
  for (const row of geometry.centers) expect(Math.max(...row) - Math.min(...row)).toBeLessThanOrEqual(2);
  expect(geometry.centers[1]!).toHaveLength(3);
  const delta = geometry.centers[1]![0]! - geometry.centers[0]![0]!;
  if (narrow) expect(delta).toBeGreaterThan(28);
  else expect(Math.abs(delta)).toBeLessThanOrEqual(2);
}

for (const theme of ['dark', 'light'] as const) {
  test(`Synced Tabs keeps controls visible and separates jumps from saved loops in ${theme}`, async ({ page }, info) => {
    const controls = await openPractice(page, theme);
    const rail = page.locator('[data-practice-markers]:visible');
    const toggle = controls.getByRole('button', { name: 'Loop', exact: true });
    await expect(rail).toBeVisible();
    await checkStrip(controls, false);
    await assertLayoutAndControlGeometry(page, 'practice strip');
    await page.screenshot({ path: info.outputPath('wide.png') });
    const results = await new AxeBuilder({ page }).include('[data-practice-controls]').include('[data-practice-markers]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    await rail.getByRole('button', { name: /Jump to Chorus 0:00.300/ }).click();
    await expect(rail.locator('[aria-current]')).toHaveText('Chorus 0:00.300');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await rail.getByRole('button', { name: /Loop section · Chorus/ }).click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await rail.getByRole('button', { name: /Jump to Solo/ }).click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(controls.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    await rail.getByRole('button', { name: /Saved sections · Intro/ }).press('Enter');
    await rail.getByRole('button', { name: /Long/ }).click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('4');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('7');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    const recorder = page.getByRole('button', { name: 'Record', exact: true }).first();
    await recorder.click();
    const picker = controls.getByRole('button', { name: /Jump to section/ });
    await expect(picker).toBeVisible();
    await checkStrip(controls, true);
    await picker.press('Enter');
    await expect(controls.getByRole('button', { name: /Jump to Intro/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(picker).toBeFocused();
    await recorder.click();
    await expect(rail).toBeVisible();
    await page.getByRole('button', { name: /Expand tab view/ }).click();
    const viewport = page.locator('[data-tab-scroll-viewport]');
    await viewport.evaluate(el => { el.scrollTop = 300; window.scrollBy(0, 300); });
    await expect(controls).toBeInViewport({ ratio: 1 });
    await expect.poll(() => controls.evaluate(el => {
      const play = el.querySelector('button')!;
      const box = play.getBoundingClientRect();
      return play.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    await expect(rail).toBeInViewport();
    await page.setViewportSize({ width: 820, height: 900 });
    await expect(controls.getByRole('button', { name: /Jump to section/ })).toBeVisible();
    await checkStrip(controls, true);
    await assertLayoutAndControlGeometry(page, 'tablet practice strip');
    await page.screenshot({ path: info.outputPath('tablet.png') });
  });
}

test.describe('touch practice controls', () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });
  test('keeps the section picker above navigation and loops the current section directly', async ({ page }, info) => {
    const controls = await openPractice(page, 'light');
    const picker = controls.getByRole('button', { name: /Jump to section/ });
    await expect(controls.getByRole('button', { name: /^Speed / })).toBeVisible();
    await checkStrip(controls, true);
    await assertLayoutAndControlGeometry(page, 'mobile practice strip', { maxSelectHeightPx: 52 });
    await page.screenshot({ path: info.outputPath('phone.png') });
    await picker.tap();
    const menu = controls.getByRole('dialog', { name: /Jump to section/ });
    await checkBottomControl(menu);
    const end = menu.getByRole('button', { name: /Jump to End/ });
    await page.screenshot({ path: info.outputPath('picker.png') });
    await end.tap();
    await expect(picker).toContainText('End');
    await picker.tap();
    await menu.getByRole('button', { name: /Jump to Chorus 0:00.300/ }).tap();
    await controls.getByRole('button', { name: /Loop section · Chorus/ }).tap();
    await expect(controls.getByRole('button', { name: 'Toggle loop' })).toHaveAttribute('aria-pressed', 'true');
    await controls.getByRole('button', { name: /^Speed / }).tap();
    await controls.getByRole('slider', { name: 'Speed' }).fill('80');
    await page.keyboard.press('Escape');
    await expect(controls.getByRole('button', { name: /^Speed / })).toContainText('80%');
    await controls.getByRole('button', { name: /^Song Vol / }).tap();
    await checkBottomControl(controls.getByRole('dialog', { name: 'Song Vol' }));
    await page.keyboard.press('Escape');
    await controls.getByRole('button', { name: 'Ramp', exact: true }).tap();
    await checkBottomControl(controls.getByRole('dialog', { name: /Ramp settings/ }));
    await page.keyboard.press('Escape');
    // Songs intentionally hides the global status bar on phones. Reserve its space as well as safe insets.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--android-safe-top', '59px');
      document.documentElement.style.setProperty('--android-safe-bottom', '34px');
      document.querySelector('main')!.style.paddingBlockStart = '52px';
    });
    await picker.tap();
    await checkBottomControl(menu);
    await page.keyboard.press('Escape');
    await expect(picker).toBeFocused();
  });
});

async function checkBottomControl(menu: Locator) {
  await expect(menu).toBeVisible();
  await menu.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect.poll(() => menu.getByRole('button').last().evaluate(el => {
    const box = el.getBoundingClientRect();
    const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
    return window.scrollY === 0 && box.bottom < nav.top &&
      el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
}
