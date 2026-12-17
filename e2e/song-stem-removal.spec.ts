import { expect, test, type Page } from '@playwright/test';
import {
  installDesktopHarness,
  MOCK_SONG_JOB_ID,
  MOCK_TRACKS_API_URL,
  type DesktopHarnessOptions,
} from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

const bassUrl = `${MOCK_TRACKS_API_URL}/jobs/${MOCK_SONG_JOB_ID}/stems/bass`;

async function openSong(page: Page, options: DesktopHarnessOptions = {}) {
  await stubExternalNetwork(page);
  await installDesktopHarness(page, options);
  await gotoAppRoute(page, `#/track-extraction?song=${MOCK_SONG_JOB_ID}`);
  await expect(page.getByRole('slider', { name: 'Bass volume' })).toBeVisible();
}

test('deletes only the confirmed stem and restores it on re-separation', async ({ page }) => {
  await openSong(page);
  const play = page.getByTitle('Play all stems');
  await expect(play).toBeEnabled();
  const deletes: string[] = [];
  const downloads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'DELETE') deletes.push(request.url());
    if (request.method() === 'GET' && request.url().includes('/stems/')) downloads.push(request.url());
  });

  const removeBass = page.getByRole('button', { name: 'Delete Bass stem' });
  const dialog = page.getByRole('dialog', { name: 'Delete Bass stem?' });
  const bass = page.getByRole('slider', { name: 'Bass volume' });
  const drums = page.getByRole('slider', { name: 'Drums volume' });

  await removeBass.click();
  await expect(dialog).toContainText(/original/i);
  await expect(dialog).toContainText(/re-separat/i);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(removeBass).toBeFocused();
  await expect(bass).toBeVisible();
  expect(deletes).toEqual([]);

  await removeBass.click();
  await dialog.getByRole('button', { name: 'Delete stem' }).click();
  await expect(dialog).toBeHidden();
  await expect(bass).toHaveCount(0);
  await expect(drums).toBeVisible();
  await expect(page.getByText('5 tracks', { exact: true })).toBeVisible();
  await expect(play).toBeEnabled();
  expect(deletes).toEqual([bassUrl]);
  expect(downloads).toEqual([]);

  await page.reload();
  await expect(drums).toBeVisible();
  await expect(bass).toHaveCount(0);
  await page.getByRole('button', { name: 'Re-separate', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run Separation' }).click();
  await expect(bass).toBeVisible();
  await expect(page.getByText('6 tracks', { exact: true })).toBeVisible();
  await expect(play).toBeEnabled();
  await expect(page).toHaveURL(new RegExp(`song=${MOCK_SONG_JOB_ID}$`));
});

test('keeps Rhythm Guitar and Full Guitar separate after deleting Lead Guitar', async ({ page }) => {
  await openSong(page);
  const modes = page.getByRole('radiogroup', { name: 'Guitar track mode' });
  const rhythm = modes.getByRole('radio', { name: 'Rhythm Guitar' });
  const full = modes.getByRole('radio', { name: 'Full Guitar' });
  const rhythmVolume = page.getByRole('slider', { name: 'Rhythm Guitar volume', exact: true });
  const fullVolume = page.getByRole('slider', { name: 'Guitar volume', exact: true });

  await modes.getByRole('radio', { name: 'Lead & Rhythm' }).click();
  await page.getByRole('button', { name: 'Delete Lead Guitar stem' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete Lead Guitar stem?' });
  await dialog.getByRole('button', { name: 'Delete stem' }).click();

  await expect(rhythm).toBeChecked();
  await expect(rhythmVolume).toBeVisible();
  await expect(fullVolume).toHaveCount(0);
  await full.click();
  await expect(full).toBeChecked();
  await expect(fullVolume).toBeVisible();
  await expect(rhythmVolume).toHaveCount(0);
  await rhythm.click();
  await expect(rhythm).toBeChecked();
  await expect(rhythmVolume).toBeVisible();
  await expect(fullVolume).toHaveCount(0);
  await expect(page.getByRole('slider', { name: 'Lead Guitar volume' })).toHaveCount(0);
});

test('reports a failed stem deletion without losing the track', async ({ page }) => {
  await openSong(page);
  await page.route(bassUrl, async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    await route.fulfill({ status: 409, json: { detail: 'Stem file is in use' } });
  });

  await page.getByRole('button', { name: 'Delete Bass stem' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete Bass stem?' });
  await dialog.getByRole('button', { name: 'Delete stem' }).click();
  await expect(page.getByText(/Stem file is in use/)).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Bass volume' })).toBeVisible();
});

test('protects the last playable stem', async ({ page }) => {
  await openSong(page, { initialStemIds: ['bass'] });
  await expect(page.getByRole('button', { name: 'Delete Bass stem', disabled: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Re-separate', exact: true })).toBeEnabled();
});

test('waits for a fresh song list before allowing deletion on a cached reload', async ({ page }) => {
  await openSong(page);
  const removeBass = page.getByRole('button', { name: 'Delete Bass stem' });
  await expect(removeBass).toBeEnabled();
  let finishCheck!: () => void;
  const hold = new Promise<void>((resolve) => { finishCheck = resolve; });
  await page.route(`${MOCK_TRACKS_API_URL}/health`, async (route) => {
    await hold;
    await route.fallback();
  });
  try {
    await page.reload();
    await expect(page.getByRole('slider', { name: 'Bass volume' })).toBeVisible();
    await expect(removeBass).toHaveCount(0);
  } finally {
    finishCheck();
  }
  await expect(removeBass).toBeEnabled();
});

test('disables deletion while the recorder panel uses the mixer', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined });
  });
  await openSong(page);
  const removeBass = page.getByRole('button', { name: 'Delete Bass stem' });
  await page.getByTitle('Open the right-hand audio and video recorder split panel').click();
  await expect(removeBass).toBeDisabled();
  await page.getByTitle('Close the right-hand recorder split panel').click();
  await expect(removeBass).toBeEnabled();
});
