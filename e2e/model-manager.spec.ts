import { expect, test, type Page } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';
import type { StandaloneEnvironmentSummary } from '../src/audio/localModelsApi';

interface ModelHarness {
  __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
  showInventory: () => void;
  finishEngineCheck: () => void;
  finishDownload: () => void;
  installed: boolean;
  downloads: string[];
  failInventory: boolean;
}

async function openSettings(page: Page, scenario: 'slow' | 'failed' | 'download' | 'retry') {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/');
  await page.evaluate(async scenario => {
    const harness = window as unknown as ModelHarness;
    const api = harness.__TAURI_INTERNALS__;
    const invoke = api.invoke;
    const inventory = await invoke('list_local_models') as StandaloneEnvironmentSummary;
    const demucs = inventory.models.find(m => m.id === 'htdemucs_6s')!;
    harness.installed = scenario !== 'download';
    harness.downloads = [];
    harness.failInventory = scenario === 'retry';
    const inventoryReady = new Promise<void>(resolve => { harness.showInventory = resolve; });
    const engineReady = new Promise<void>(resolve => { harness.finishEngineCheck = resolve; });
    const downloadReady = new Promise<void>(resolve => { harness.finishDownload = resolve; });
    api.invoke = async (cmd, args) => {
      if (cmd === 'list_local_models') {
        if (harness.failInventory) throw new Error('Could not read models');
        if (scenario === 'slow' || scenario === 'retry') await inventoryReady;
        const installedBytes = harness.installed ? demucs.installedBytes : 0;
        return {
          ...inventory, totalInstalledBytes: installedBytes,
          models: [{ ...demucs, installed: harness.installed, installedBytes }],
        };
      }
      if (cmd === 'get_tracks_engine_status' && scenario === 'slow') await engineReady;
      if (cmd === 'get_tracks_engine_status' && scenario === 'failed') throw new Error('Engine unavailable');
      if (cmd === 'download_local_model') {
        harness.downloads.push(String(args?.modelId));
        await downloadReady;
        harness.installed = true;
        return { ...demucs };
      }
      return invoke(cmd, args);
    };
  }, scenario);
  const nav = page.getByRole('navigation', { name: 'Primary', exact: true });
  await nav.getByRole('link', { name: 'Settings' }).click();
  const card = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Audio engines and models', exact: true }),
  }).last();
  return { card, nav };
}

test('Settings shows the inventory before the separation engine finishes checking', async ({ page }) => {
  const { card } = await openSettings(page, 'slow');
  await expect(card.getByRole('status').filter({ hasText: 'Checking…' })).toBeVisible();
  await page.evaluate(() => (window as unknown as ModelHarness).showInventory());
  await expect(card.getByText('Installed · 326 MB')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Remove' })).toBeEnabled();
  await expect(card.getByText('Stem separation and beat tracking · Checking…')).toBeVisible();
  await expect(card.getByRole('button', {
    name: 'Install separation engine', exact: true, disabled: false,
  })).toHaveCount(0);
  await page.evaluate(() => (window as unknown as ModelHarness).finishEngineCheck());
  await expect(card.getByRole('button', { name: 'Reinstall separation engine' })).toBeEnabled();
});

test('a failed engine check does not hide installed models or block Refresh', async ({ page }) => {
  const { card } = await openSettings(page, 'failed');
  await expect(card.getByText('Installed · 326 MB')).toBeVisible();
  await page.evaluate(() => { (window as unknown as ModelHarness).installed = false; });
  await card.getByRole('button', { name: 'Refresh' }).click();
  await expect(card.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await expect(card.getByText('Installed · 326 MB')).toHaveCount(0);
});

test('retrying a failed inventory check shows the loading state again', async ({ page }) => {
  const { card } = await openSettings(page, 'retry');
  const retry = card.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await page.evaluate(() => { (window as unknown as ModelHarness).failInventory = false; });
  await retry.click();
  await expect(card.getByRole('status')).toHaveText('Checking…');
  await page.evaluate(() => (window as unknown as ModelHarness).showInventory());
  await expect(card.getByText('Installed · 326 MB')).toBeVisible();
});

test('returning to Settings during a download follows it through completion', async ({ page }) => {
  const { card, nav } = await openSettings(page, 'download');
  const download = card.getByRole('button', { name: 'Download', exact: true });
  await download.click();
  await expect(card.getByRole('progressbar')).toBeVisible();
  await nav.getByRole('link', { name: 'Exercises' }).click();
  await expect(card).toBeHidden();
  await nav.getByRole('link', { name: 'Settings' }).click();
  await expect(card.getByRole('button', { name: 'Downloading…' })).toBeDisabled();
  await page.evaluate(() => (window as unknown as ModelHarness).finishDownload());
  await expect(card.getByText('Installed · 326 MB')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Remove' })).toBeEnabled();
  await expect(download).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as ModelHarness).downloads)).toEqual(['htdemucs_6s']);
});
