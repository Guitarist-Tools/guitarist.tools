import { expect, test, type Page } from '@playwright/test';
import { SONGS_FOLDER_ID, type TabLibraryState } from '../src/domain/tabBuilder';
import { structuredBarsToTabBars, type TabBar } from '../src/domain/tabModel';
import { installDesktopHarness, MOCK_SONG_JOB_ID } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

async function openSyncedTabSong(page: Page, score?: TabBar[]) {
  await stubExternalNetwork(page);
  const now = new Date().toISOString();
  const dates = { createdAt: now, updatedAt: now };
  const bars = score ?? structuredBarsToTabBars([0, 3, 5, 7].map((fret, i) => ({
    barNumber: i + 1, steps: 8,
    notes: [0, 2, 4, 6].map(t => ({ s: 6, f: fret, t, d: 2 })),
  })));
  const tab = { ...dates, bpm: 120, bars, trackName: 'Guitar' };
  const library: TabLibraryState = {
    version: 1,
    folders: [
      { ...dates, id: SONGS_FOLDER_ID, name: 'Songs', parentId: null },
      { ...dates, id: 'mesh', name: 'Meshuggah', parentId: SONGS_FOLDER_ID },
      { ...dates, id: 'opeth', name: 'Opeth', parentId: SONGS_FOLDER_ID },
      { ...dates, id: 'studies', name: 'Studies', parentId: null },
    ],
    tabs: [
      { ...tab, id: 'neon', title: 'Neon Riff', artist: 'Guitarist Tools Trio', folderId: SONGS_FOLDER_ID },
      {
        ...tab, id: 'bleed', title: 'Bleed', artist: 'Meshuggah', folderId: 'mesh', activeTrackId: 'lead',
        tracks: [
          { id: 'lead', name: 'Lead Guitar', role: 'lead', bars },
          { id: 'rhythm', name: 'Rhythm Guitar', role: 'rhythm', bars },
        ],
      },
      { ...tab, id: 'demiurge', title: 'Demiurge', artist: 'Meshuggah', folderId: 'mesh' },
      { ...tab, id: 'deliverance', title: 'Deliverance', artist: 'Opeth', folderId: 'opeth' },
      ...Array.from({ length: 24 }, (_, i) => ({
        ...tab, id: 'study-' + i, title: 'Etude ' + String(i + 1).padStart(2, '0'), artist: 'Original', folderId: 'studies',
      })),
    ],
  };
  await installDesktopHarness(page, {
    initialDocsByDir: {
      '/Users/test/GuitaristTools': {
        practice: JSON.stringify({
          version: 2,
          globalRigEnabled: true,
          trackStudio: { syncedTabScoreViewByJobId: { anotherSong: 'staff' } },
        }),
        'tab-library': JSON.stringify(library),
      },
    },
  });
  await gotoAppRoute(page, `#/track-extraction?song=${MOCK_SONG_JOB_ID}`);
  await expect(page.getByRole('heading', { name: 'Synced Tabs' })).toBeVisible();
}

const source = (page: Page) => page.getByRole('button', { name: /^Tab Source\b/ });
const search = (page: Page) => page.getByRole('combobox', { name: 'Search tabs & folders…' });
const scoreView = (page: Page, name: 'TAB' | 'Staff' | 'Both') =>
  page.getByRole('radiogroup', { name: 'Score view' }).getByRole('radio', { name, exact: true });

test('Songs Synced Tabs keeps the opening chord clear of the repeat dots when zooming', async ({ page }) => {
  await openSyncedTabSong(page, structuredBarsToTabBars([{
    steps: 16, repeatStart: true, repeatEnd: 2,
    notes: Array.from({ length: 16 }, (_, t) => [3, 4, 5].map(s => ({ s, f: 12, t, d: 1 }))).flat(),
  }]));
  await expect(scoreView(page, 'TAB')).toBeChecked();
  const bar = page.locator('[data-tab-scroll-viewport] [data-measure-bar="0"]');
  await expect(bar.locator('svg[data-repeat-barline="start"]')).toBeVisible();
  await expect(bar.locator('[data-fret-step="0"]')).toHaveCount(3);
  for (const zoom of ['100%', '110%']) {
    if (zoom === '110%') await page.getByRole('button', { name: 'Zoom in tabs' }).click();
    await expect(page.locator('[data-tab-zoom-control]')).toContainText(zoom);
    const metrics = await bar.evaluate(el => {
      const mark = el.querySelector('[data-repeat-barline="start"]')!.getBoundingClientRect();
      const lane = el.querySelector('[data-col-step="0"]')!.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(el.querySelector('[data-fret-step="0"]')!);
      const fret = text.getBoundingClientRect();
      return { gap: fret.left - mark.right, offset: Math.abs(fret.x + fret.width / 2 - lane.x - lane.width / 2) };
    });
    expect(metrics.gap).toBeGreaterThanOrEqual(4);
    expect(metrics.offset).toBeLessThan(1);
  }
});

test('a synced song remembers its own score view across reloads', async ({ page }) => {
  await openSyncedTabSong(page);
  const measure = page.locator('[data-tab-scroll-viewport] [data-measure-bar="0"]');
  const staff = measure.locator('svg[data-tab-staff]');
  const strings = measure.locator('[data-tab-strings]').first();
  const savedViews = () => page.evaluate(() => {
    const docs = JSON.parse(sessionStorage.getItem('__gt_e2e_tauri_docs_v1') ?? '{}');
    const practice = JSON.parse(docs['/Users/test/GuitaristTools']?.practice ?? '{}');
    return practice.trackStudio?.syncedTabScoreViewByJobId;
  });

  await expect(scoreView(page, 'TAB')).toBeChecked();
  await expect(strings).toBeVisible();
  await expect(staff).toBeHidden();
  await scoreView(page, 'Both').click();
  await expect(staff).toBeVisible();
  await expect(strings).toBeVisible();
  await expect.poll(savedViews).toEqual({ anotherSong: 'staff', [MOCK_SONG_JOB_ID]: 'both' });
  await page.reload();
  await expect(scoreView(page, 'Both')).toBeChecked();
  await expect(staff).toBeVisible();
  await expect(strings).toBeVisible();
  await scoreView(page, 'TAB').click();
  await expect.poll(savedViews).toEqual({ anotherSong: 'staff', [MOCK_SONG_JOB_ID]: 'tab' });
});

test('browse folders and search across tracks without changing sync until confirmed', async ({ page }) => {
  await openSyncedTabSong(page);
  const trigger = source(page);
  const query = search(page);
  const offset = page.getByTitle('Reset sync offset to 0ms');
  await expect(trigger).toContainText('Neon Riff');
  await page.getByTitle('Shift tab cursor 50ms later').click();
  await expect(offset).toHaveText('+50 ms');

  await trigger.click();
  await expect(query).toBeFocused();
  await page.getByRole('treeitem', { name: /Neon Riff.*Recommended/ }).click();
  await expect(trigger).toBeFocused();
  await expect(offset).toHaveText('+50 ms');

  await trigger.click();
  const folder = page.getByRole('treeitem', { name: /^Songs \/ Meshuggah/ });
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('treeitem', { name: /^Bleed/ })).toHaveCount(2);
  await folder.click();
  await expect(query).toBeFocused();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('treeitem', { name: /Bleed/ })).toHaveCount(0);

  await query.press('ArrowRight');
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await query.press('ArrowLeft');
  await expect(folder).toHaveAttribute('aria-expanded', 'false');

  // Search includes tracks inside collapsed folders, and shows their original path.
  await expect(query).toBeFocused();
  await page.keyboard.type('msh bleed');
  const tracks = page.getByRole('listbox').getByRole('option');
  await expect(tracks).toHaveCount(2);
  await expect(tracks.first()).toContainText('Songs / Meshuggah');
  await query.press('ArrowDown');
  await expect(query).toHaveAttribute('aria-activedescendant', await tracks.last().evaluate(el => el.id));
  await query.press('ArrowUp');
  await expect(query).toHaveAttribute('aria-activedescendant', await tracks.first().evaluate(el => el.id));
  await query.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText('Neon Riff');
  await expect(offset).toHaveText('+50 ms');

  await trigger.click();
  await expect(query).toHaveValue('');
  await query.fill('nonesuch');
  await expect(page.getByText('No tabs match that search.')).toBeVisible();
  await query.fill('msh bleed rh');
  await expect(tracks).toHaveCount(1);
  await expect(tracks).toContainText('Rhythm Guitar');
  await query.press('Enter');
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText(/Bleed.*Rhythm Guitar/);
  await expect(offset).toHaveText('0 ms');
});

test.describe('Phone TAB picker', () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

  test('the score view is available with the picker closed and survives expansion', async ({ page }) => {
    await openSyncedTabSong(page);
    await expect(source(page)).toBeHidden();
    await scoreView(page, 'Staff').tap();
    const measure = page.locator('[data-tab-scroll-viewport] [data-measure-bar="0"]');
    await expect(measure.locator('svg[data-tab-staff]')).toBeVisible();
    await expect(measure.locator('[data-tab-strings]')).toHaveCount(0);
    const beat = measure.locator('[data-col-step="2"]');
    await beat.tap();
    await expect(beat).toHaveAttribute('data-playhead', 'true');
    await page.getByRole('button', { name: 'Expand tab view' }).tap();
    await expect(scoreView(page, 'Staff')).toBeChecked();
    await scoreView(page, 'Both').tap();
    await expect(measure.locator('svg[data-tab-staff]')).toBeVisible();
    await expect(measure.locator('[data-tab-strings]')).toHaveCount(6);
    await expect(beat).toHaveAttribute('data-playhead', 'true');
  });

  test('the last search result clears mobile navigation and accepts a tap', async ({ page }) => {
    await openSyncedTabSong(page);
    // Songs keeps its own header in place of the global rig bar on phones.
    await expect(page.getByRole('heading', { name: /Neon Riff/ })).toBeVisible();
    await page.getByRole('button', { name: /Tab source, zoom/ }).tap();
    await source(page).tap();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await search(page).fill('etude');
    const results = page.getByRole('listbox').getByRole('option');
    await expect(results).toHaveCount(24);
    const last = results.last();
    await expect(last).toContainText('Etude 24');
    await last.scrollIntoViewIfNeeded();
    await expect.poll(() => last.evaluate(el => {
      const nav = document.querySelector('nav[data-mobile-nav="true"]')!.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        scrollY: window.scrollY,
        aboveNav: rect.top >= 0 && rect.bottom < nav.top,
        tappable: el.contains(hit),
      };
    })).toEqual({ scrollY: 0, aboveNav: true, tappable: true });
    await last.tap();
    await expect(source(page)).toContainText('Etude 24');
  });
});

test('a delayed Re-Sync cannot replace a newer result for the same TAB', async ({ page }) => {
  await openSyncedTabSong(page);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const url = '**/jobs/*/sync-tab';
  await page.route(url, async route => {
    const { force } = route.request().postDataJSON();
    if (force) await pending;
    await route.fulfill({ json: {
      alignment_mode: 'measure_locked', stem_used: 'guitar', confidence: force ? 0.45 : 0.92,
      audio_duration_sec: 1.5,
      bars: [0, 1, 2, 3].map(i => ({ bar_index: i, start_sec: i * 0.375, end_sec: (i + 1) * 0.375 })),
    } });
  });
  const start = page.waitForRequest(url);
  await page.getByRole('button', { name: 'Re-Sync', exact: true }).click();
  expect((await start).postDataJSON().force).toBe(true);
  for (const title of ['Demiurge', 'Neon Riff']) {
    await source(page).click();
    await search(page).fill(title);
    await page.getByRole('listbox').getByRole('option').click();
    await expect(source(page)).toContainText(title);
    await expect(page.getByText(/Measure-locked · 92%/)).toBeVisible();
  }
  const finished = page.waitForResponse(url);
  release();
  await (await finished).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByText(/Measure-locked · 92%/)).toBeVisible();
});

test('Bar mode follows the song by measure, then restores note-level seeking on pause', async ({ page }) => {
  await openSyncedTabSong(page);
  await gotoAppRoute(page, '#/settings');
  const mode = page.getByRole('radiogroup', { name: 'TAB playback cursor' });
  await expect(mode.getByRole('radio', { name: 'Note' })).toBeChecked();
  await mode.getByRole('radio', { name: 'Bar' }).click();
  await expect.poll(() => page.evaluate(() => {
    const docs = JSON.parse(sessionStorage.getItem('__gt_e2e_tauri_docs_v1') ?? '{}');
    return JSON.parse(docs['/Users/test/GuitaristTools']?.practice ?? '{}').exercisePrefs?.tabPlayer?.playbackCursor;
  })).toBe('bar');
  await page.route('**/jobs/*/sync-tab', route => route.fulfill({ json: {
    alignment_mode: 'measure_locked', confidence: 0.9, stem_used: 'guitar', audio_duration_sec: 1.5,
    bars: [0.6, 1.2, 1.35, 1.5].map((end_sec, bar_index, ends) => ({
      bar_index, start_sec: ends[bar_index - 1] ?? 0, end_sec,
    })),
  } }));
  await gotoAppRoute(page, `#/track-extraction?song=${MOCK_SONG_JOB_ID}`);
  await expect(page.getByText(/Measure-locked/)).toBeVisible();
  const controls = page.locator('[data-practice-controls]');
  const first = page.locator('[data-measure-bar="0"]');
  const step = first.locator('[data-col-step="2"]');
  const countIn = page.getByRole('button', { name: 'Count-In', exact: true });
  if (await countIn.getAttribute('aria-pressed') === 'true') await countIn.click();
  await controls.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(first).toHaveAttribute('data-bar-playhead', 'true');
  await expect(page.locator('[data-col-step][data-playhead], [data-fret-step][data-playhead]')).toHaveCount(0);
  await expect(page.locator('[data-measure-bar="1"]')).toHaveAttribute('data-bar-playhead', 'true');
  await controls.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.locator('[data-bar-playhead]')).toHaveCount(0);
  await expect(page.locator('[data-col-step][data-playhead]')).toHaveCount(1);
  await step.click();
  await expect(step).toHaveAttribute('data-playhead', 'true');
});

test('bar timing pins follow the selected repeat across re-sync and reload', async ({ page }) => {
  const bars = structuredBarsToTabBars(Array.from({ length: 5 }, (_, i) => ({
    barNumber: i + 1, steps: 8, repeatStart: i === 1, repeatEnd: i === 2 ? 2 : undefined,
    notes: [0, 4].map(t => ({ s: 5, f: 3, t, d: 2 })),
  })));
  await openSyncedTabSong(page, bars);
  const played = [0, 1, 2, 1, 2, 3, 4];
  await page.route('**/jobs/*/sync-tab', route => route.fulfill({
    json: {
      alignment_mode: 'tempo_onsets', strategy: 'tempo_onsets', confidence: 0.8,
      audio_duration_sec: 1.5, stem_used: 'guitar',
      bars: played.map((bar_index, i) => ({ bar_index, start_sec: i * 0.2 - 0.05, end_sec: i * 0.2 + 0.15 })),
    },
  }));
  const resync = page.getByRole('button', { name: 'Re-Sync', exact: true });
  await resync.click();
  await expect(page.getByText(/Tempo \+ onsets/)).toBeVisible();
  const timing = page.getByRole('button', { name: /^Bar timing/ });
  const editor = page.getByRole('dialog', { name: 'Bar timing' });
  const choice = editor.getByRole('combobox', { name: 'Bar and pass' });
  const time = editor.getByRole('spinbutton');
  const setStart = editor.getByRole('button', { name: 'Set bar start at playhead' });
  await timing.click();
  await choice.selectOption({ label: 'Bar 2 · Pass 1' });
  await time.fill('0');
  await setStart.click();
  await expect(page.getByText('Bar 2 / 5 · Pass 1 of 2')).toBeVisible();
  await timing.click();
  await choice.selectOption({ label: 'Bar 2 · Pass 2' });
  await expect(setStart).toBeDisabled();
  await time.fill('0.425');
  await setStart.click();
  await expect(timing).toContainText('(2)');
  await resync.click();
  await expect(resync).toBeEnabled();
  const savedPins = () => page.evaluate(() => {
    const docs = JSON.parse(sessionStorage.getItem('__gt_e2e_tauri_docs_v1') ?? '{}');
    const data = JSON.parse(docs['/Users/test/GuitaristTools']?.practice ?? '{}');
    return Object.values(data.trackStudio?.syncedTabPins ?? {}).flat();
  });
  await expect.poll(savedPins).toMatchObject([{ time: 0, pass: 1 }, { time: 0.425, pass: 2 }]);
  await page.reload();
  await expect(timing).toContainText('(2)');
  await expect(page.getByText('Bar 2 / 5 · Pass 1 of 2')).toBeVisible();
  await page.getByTitle('Shift tab cursor 50ms later').click();
  await timing.click();
  await expect(editor.getByText('0:00.425', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: /Remove Bar 2 · Pass 2/ }).click();
  await expect.poll(savedPins).toMatchObject([{ time: 0, pass: 1 }]);
  await expect(page.getByTitle('Reset sync offset to 0ms')).toHaveText('+50 ms');
  await timing.click();
  await editor.getByRole('button', { name: 'Reset timing for this TAB' }).click();
  await expect.poll(savedPins).toEqual([]);
});
