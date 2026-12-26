import { expect, test, type Locator, type Page } from '@playwright/test';
import { createBlankTabDocument, SONGS_FOLDER_ID, type TabLibraryState } from '../src/domain/tabBuilder';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

async function drag(page: Page, source: Locator, target: Locator, cancel = false) {
  await source.hover();
  await page.mouse.down();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
}

async function openLibrary(page: Page, titles: string[]) {
  await stubExternalNetwork(page);
  const now = new Date().toISOString();
  const library: TabLibraryState = {
    version: 1,
    folders: [
      { id: SONGS_FOLDER_ID, name: 'Songs', parentId: null, createdAt: now, updatedAt: now },
      { id: 'warmups', name: 'Warmups', parentId: null, createdAt: now, updatedAt: now },
    ],
    tabs: titles.map((title) => createBlankTabDocument(title)),
  };
  await installDesktopHarness(page, {
    initialDocsByDir: { '/Users/test/GuitaristTools': { 'tab-library': JSON.stringify(library) } },
  });
  await page.addInitScript(() => {
    document.addEventListener('dragstart', (event) => event.preventDefault(), true);
  });
  await gotoAppRoute(page, '#/tabs');
}

test('desktop Tabs moves cards and folders even when native drag-and-drop is blocked', async ({ page }) => {
  await openLibrary(page, ['Daily Etude']);
  const sidebar = page.getByRole('complementary', { name: 'Folders' });
  const cards = page.getByRole('region', { name: 'Folders' });
  const warmupsRow = sidebar.getByRole('button', { name: /^Warmups\b/ });
  const warmupsCard = cards.getByRole('button', { name: /^Warmups\b/ });
  const songsCard = cards.getByRole('button', { name: /^Songs\b/ });
  const hint = page.getByText('Drag to move', { exact: true });
  const title = page.getByRole('heading', { name: 'Daily Etude' });

  await drag(page, page.getByRole('button', { name: 'Star tab · Daily Etude' }), warmupsRow);
  await expect(title).toBeVisible();
  await drag(page, hint, warmupsRow, true);
  await expect(title).toBeVisible();
  await drag(page, hint, warmupsRow);
  await expect(title).toBeHidden();
  await expect(warmupsRow).toContainText('1');

  await drag(page, warmupsCard, songsCard);
  await expect(warmupsCard).toBeHidden();
  // Wait for the debounced desktop write before checking the nested tree after reload.
  await expect.poll(() => page.evaluate(() => {
    const bridge = (window as unknown as { __GT_TEST_TAURI__: { getDocs(): Record<string, string> } }).__GT_TEST_TAURI__;
    const saved: TabLibraryState = JSON.parse(bridge.getDocs()['tab-library']!);
    return saved.folders.find((folder) => folder.id === 'warmups')?.parentId;
  })).toBe(SONGS_FOLDER_ID);
  await page.reload();
  await expect(warmupsRow).toContainText('1');
  await expect(warmupsCard).toBeHidden();

  // A folder cannot be moved into its own child.
  await drag(page, songsCard, warmupsRow);
  await expect(songsCard).toBeVisible();
  await drag(page, warmupsRow, sidebar.getByRole('button', { name: /^All Tabs\b/ }));
  await warmupsCard.click();
  const root = page.getByRole('navigation', { name: 'Location' }).getByRole('button', { name: 'Tabs', exact: true });
  await drag(page, title, root);
  await expect(title).toBeHidden();
  await root.click();
  await expect(title).toBeVisible();
});

test('Tabs scrolls back to offscreen folders while dragging from a long library', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openLibrary(page, Array.from({ length: 18 }, (_, i) => `Study ${i + 1}`));
  const last = page.getByRole('heading', { name: 'Study 18' });
  const folder = page.getByRole('complementary', { name: 'Folders' }).getByRole('button', { name: /^Warmups\b/ });
  await last.hover();
  await expect(folder).not.toBeInViewport();
  await page.mouse.down();
  await page.mouse.move(520, 8, { steps: 5 });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await folder.hover();
  await page.mouse.up();
  await expect(folder).toContainText('1');
  await expect(last).toBeHidden();
});
