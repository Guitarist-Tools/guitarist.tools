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
