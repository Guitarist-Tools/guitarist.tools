import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { SONGS_FOLDER_ID } from '../src/domain/tabBuilder';
import { structuredBarsToTabBars } from '../src/domain/tabModel';
import { installDesktopHarness, MOCK_SONG_JOB_ID, MOCK_TRACKS_API_URL } from './desktop-harness';
import { assertLayoutAndControlGeometry, gotoAppRoute, initTheme, stubExternalNetwork } from './helpers';

const labels = ['Intro', 'Chorus', 'Solo', 'Chorus'];

async function openSong(page: Page, theme: 'light' | 'dark', empty = false) {
  await stubExternalNetwork(page);
  await initTheme(page, theme);
  const now = new Date().toISOString();
  const dates = { createdAt: now, updatedAt: now };
  const bars = structuredBarsToTabBars(labels.map((section, i) => ({
    barNumber: i + 1, steps: 8, section, notes: [{ s: 5, f: 2, t: 0, d: 8 }],
  })));
  const markers = [...labels, 'End'].map((label, i) => ({
    id: 'saved-' + i, label, color: 'accent', time: Math.min(1.5, i * 0.375 + 0.05),
  }));
  markers.push({ id: 'custom', label: 'Chorus', color: 'warning', time: 0.24 });
  const sections = labels.map((name, i) => ({
    id: 'section-' + i, name, startMarkerId: 'saved-' + i, endMarkerId: 'saved-' + (i + 1),
    bestCleanSpeedPct: 90, verifiedTakeAtIso: now,
  }));
  sections.push({ ...sections[0]!, id: 'custom-loop', name: 'Long overlapping loop', endMarkerId: 'saved-2' });
  await installDesktopHarness(page, {
    initialDocsByDir: {
      '/Users/test/GuitaristTools': {
        practice: JSON.stringify({
          version: 2, globalRigEnabled: true,
          trackStudio: {
            songPracticeByJobId: empty ? {} : {
              [MOCK_SONG_JOB_ID]: { markers, sections, markersLocked: false },
            },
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
  // The harness decodes a 1.5 s file. Give each chapter a distinct span within it.
  await page.route(`${MOCK_TRACKS_API_URL}/jobs/${MOCK_SONG_JOB_ID}/sync-tab`, route => route.fulfill({
    json: {
      strategy: 'measure_locked', stem_used: 'guitar', confidence: 0.92,
      offset_sec: 0, audio_duration_sec: 1.5, alignment_mode: 'measure_locked',
      bars: labels.map((_, i) => ({ bar_index: i, start_sec: i * 0.375, end_sec: (i + 1) * 0.375 })),
    },
  }));
  await gotoAppRoute(page, `#/track-extraction?song=${MOCK_SONG_JOB_ID}`);
  return page.getByRole('region', { name: 'Markers and practice sections' });
}

for (const theme of ['dark', 'light'] as const) {
  test(`TAB marker review preserves standalone markers and overlapping loops in ${theme}`, async ({ page }, info) => {
    const panel = await openSong(page, theme);
    const refresh = panel.getByRole('button', { name: 'Re-detect markers from TAB' });
    await expect(refresh).toBeEnabled();
    await panel.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: info.outputPath('markers.png') });
    await assertLayoutAndControlGeometry(page, 'marker details');
    const columns = await panel.getByRole('listitem').evaluateAll(rows => rows.map(row => {
      const time = row.querySelector('[class*="markerTime"]')!.getBoundingClientRect();
      const loop = row.querySelector('[class*="sectionActivateBtn"]')?.getBoundingClientRect();
      return { time: time.x, loop: loop?.x };
    }));
    expect(new Set(columns.map(r => r.time)).size).toBe(1);
    expect(new Set(columns.map(r => r.loop).filter(Boolean)).size).toBe(1);
    const pins = page.locator('button[class*="markerPin"]');
    await expect(pins).toHaveCount(6);
    expect(await pins.evaluateAll(elements => elements.every(el =>
      !el.textContent && el.getBoundingClientRect().top >=
        el.closest('[class*="waveformTrack"]')!.getBoundingClientRect().top + 22,
    ))).toBe(true);
    const audit = await new AxeBuilder({ page }).include('[aria-label="Markers and practice sections"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(audit.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

    await refresh.click();
    const review = page.getByRole('dialog', { name: 'Re-detect markers from TAB' });
    await expect(review).toContainText('Neon Riff · Guitar');
    await expect(review).toContainText('Long overlapping loop');
    await expect(review.getByRole('checkbox', { name: /Chorus/ })).toHaveCount(2);
    await expect(review.getByRole('checkbox', { name: /Chorus/ }).first()).not.toBeChecked();
    await review.screenshot({ path: info.outputPath('review.png') });
    await review.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel.getByText('0:00.050', { exact: true })).toBeVisible();

    await refresh.click();
    await review.getByRole('checkbox', { name: /Chorus.*0:00.425/ }).check();
    await review.getByRole('checkbox', { name: /Chorus.*0:01.175/ }).check();
    await review.getByRole('button', { name: 'Apply selected changes' }).click();
    await expect(panel.getByText('0:00.000', { exact: true })).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(panel.getByText('0:00.240', { exact: true })).toBeVisible();
    await expect(panel.getByText('0:00.375', { exact: true })).toBeVisible();
    await expect(panel.getByText('0:01.125', { exact: true })).toBeVisible();
    await expect(panel.getByRole('listitem')).toHaveCount(6);
    await expect(panel.getByText('90% ✓', { exact: true })).toHaveCount(5);
    await refresh.click();
    await expect(review).toContainText('No changes suggested.');
    await expect(review.getByRole('button', { name: 'Apply selected changes' })).toHaveCount(0);
    await review.getByRole('button', { name: 'Close', exact: true }).click();
    await page.setViewportSize({ width: 820, height: 900 });
    await assertLayoutAndControlGeometry(page, 'tablet marker details');
  });
}

test.describe('touch marker review', () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } });
  test('first import keeps Apply reachable and supports selective additions', async ({ page }, info) => {
    const panel = await openSong(page, 'light', true);
    await page.getByText('Loop, Speed Ramp & Markers').first().tap();
    await panel.getByRole('button', { name: 'Use tab sections' }).tap();
    const review = page.getByRole('dialog', { name: 'Use tab sections' });
    const apply = review.getByRole('button', { name: 'Apply selected changes' });
    await review.getByRole('checkbox', { name: /Solo.*New/ }).uncheck();
    await review.getByRole('region').evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await apply.evaluate(el => {
      const box = el.getBoundingClientRect();
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
      return box.bottom < nav.top &&
        el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    await page.screenshot({ path: info.outputPath('phone-review.png') });
    await apply.tap();
    await expect(panel.getByRole('listitem')).toHaveCount(4);
    await expect(panel.getByRole('button', { name: /^Loop ·/ })).toHaveCount(2);
    await expect(panel.getByText('Solo', { exact: true })).toHaveCount(0);
    await panel.screenshot({ path: info.outputPath('phone-markers.png') });
    await assertLayoutAndControlGeometry(page, 'phone marker details', { maxSelectHeightPx: 52 });
  });
});
