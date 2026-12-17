import { expect, test, type Page } from '@playwright/test';
import { emitTauriEvent, installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';
import type { StandaloneEnvironmentSummary } from '../src/audio/localModelsApi';

interface ModelHarness {
  __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
  showInventory: () => void;
  finishEngineCheck: () => void;
  finishDownload: () => void;
  failDownload: (message: string) => void;
  installed: boolean;
  downloads: string[];
  failInventory: boolean;
}

async function openSettings(page: Page, scenario: 'slow' | 'failed' | 'download' | 'retry') {
  await stubExternalNetwork(page);
  await installDesktopHarness(page);
  await gotoAppRoute(page, '#/');
  await page.evaluate(async (activeScenario) => {
    const harness = window as unknown as ModelHarness;
    const api = harness.__TAURI_INTERNALS__;
    const invoke = api.invoke;
    const inventory = (await invoke('list_local_models')) as StandaloneEnvironmentSummary;
    const demucs = inventory.models.find((m) => m.id === 'htdemucs_6s')!;
    harness.installed = activeScenario !== 'download';
    harness.downloads = [];
    harness.failInventory = activeScenario === 'retry';
    const inventoryReady = new Promise<void>((resolve) => {
      harness.showInventory = resolve;
    });
    const engineReady = new Promise<void>((resolve) => {
      harness.finishEngineCheck = resolve;
    });
    const downloadOutcome = new Promise<void>((resolve, reject) => {
      harness.finishDownload = resolve;
      harness.failDownload = (message: string) => reject(new Error(message));
    });
    api.invoke = async (cmd, args) => {
      if (cmd === 'list_local_models') {
        if (harness.failInventory) throw new Error('Could not read models');
        if (activeScenario === 'slow' || activeScenario === 'retry') await inventoryReady;
        const installedBytes = harness.installed ? demucs.installedBytes : 0;
        return {
          ...inventory,
          totalInstalledBytes: installedBytes,
          models: [{ ...demucs, installed: harness.installed, installedBytes }],
        };
      }
      if (cmd === 'get_tracks_engine_status' && activeScenario === 'slow') await engineReady;
      if (cmd === 'get_tracks_engine_status' && activeScenario === 'failed') {
        throw new Error('Engine unavailable');
      }
      if (cmd === 'download_local_model') {
        harness.downloads.push(String(args?.modelId));
        await downloadOutcome;
        harness.installed = true;
        return { ...demucs };
      }
      return invoke(cmd, args);
    };
  }, scenario);
  const nav = page.getByRole('navigation', { name: 'Primary', exact: true });
  await nav.getByRole('link', { name: 'Settings' }).click();
  const card = page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: 'Audio engines and models', exact: true }),
    })
    .last();
  return { card, nav };
}

test('Settings shows the inventory before the separation engine finishes checking', async ({ page }) => {
  const { card } = await openSettings(page, 'slow');
  await expect(card.getByRole('status').filter({ hasText: 'Checking…' })).toBeVisible();
  await page.evaluate(() => (window as unknown as ModelHarness).showInventory());
  await expect(card.getByText('Installed · 326 MB')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Remove' })).toBeEnabled();
  await expect(card.getByText('Stem separation and beat tracking · Checking…')).toBeVisible();
  await expect(
    card.getByRole('button', {
      name: 'Install separation engine',
      exact: true,
      disabled: false,
    }),
  ).toHaveCount(0);
  await page.evaluate(() => (window as unknown as ModelHarness).finishEngineCheck());
  await expect(card.getByRole('button', { name: 'Reinstall separation engine' })).toBeEnabled();
});

test('a failed engine check shows Error badge without hiding installed models or blocking Refresh', async ({
  page,
}) => {
  const { card } = await openSettings(page, 'failed');
  await expect(card.getByText('Installed · 326 MB')).toBeVisible();
  await expect(card.getByText('Stem separation and beat tracking · Error')).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as ModelHarness).installed = false;
  });
  await card.getByRole('button', { name: 'Refresh' }).click();
  await expect(card.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
  await expect(card.getByText('Installed · 326 MB')).toHaveCount(0);
});

test('retrying a failed inventory check renders alert and recovers cleanly', async ({ page }) => {
  const { card } = await openSettings(page, 'retry');
  await expect(card.getByRole('alert')).toHaveText('Could not load local models.');
  const retry = card.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as ModelHarness).failInventory = false;
  });
  await retry.click();
  await expect(card.getByRole('status')).toHaveText('Checking…');
  await page.evaluate(() => (window as unknown as ModelHarness).showInventory());
  await expect(card.getByText('Installed · 326 MB')).toBeVisible();
});

test('returning to Settings during a download preserves live progress and follows completion', async ({
  page,
}) => {
  const { card, nav } = await openSettings(page, 'download');
  const download = card.getByRole('button', { name: 'Download', exact: true });
  await download.click();
  await expect(card.getByRole('progressbar')).toBeVisible();

  await emitTauriEvent(page, 'models:download-progress', {
    id: 'htdemucs_6s',
    status: 'Downloading weights…',
    completed: 137 * 1024 * 1024,
    total: 326 * 1024 * 1024,
    percent: 42,
  });
  await expect(card.getByText('137 MB / 326 MB · 42%')).toBeVisible();

  await nav.getByRole('link', { name: 'Exercises' }).click();
  await expect(card).toBeHidden();
  await nav.getByRole('link', { name: 'Settings' }).click();

  await expect(card.getByRole('button', { name: 'Downloading…' })).toBeDisabled();
  await expect(card.getByText('137 MB / 326 MB · 42%')).toBeVisible();
  await expect(card.getByText('Connecting…')).toHaveCount(0);

  await page.evaluate(() => (window as unknown as ModelHarness).finishDownload());
  await expect(card.getByText('Installed · 326 MB')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Remove' })).toBeEnabled();
  await expect(card.getByRole('progressbar')).toHaveCount(0);
  await expect(download).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as ModelHarness).downloads)).toEqual([
    'htdemucs_6s',
  ]);
});

test('a failed model download clears progress, surfaces an error toast, and re-enables Download', async ({
  page,
}) => {
  const { card } = await openSettings(page, 'download');
  const download = card.getByRole('button', { name: 'Download', exact: true });
  await download.click();
  await expect(card.getByRole('progressbar')).toBeVisible();

  await emitTauriEvent(page, 'models:download-progress', {
    id: 'htdemucs_6s',
    status: 'Downloading weights…',
    completed: 114 * 1024 * 1024,
    total: 326 * 1024 * 1024,
    percent: 35,
  });
  await expect(card.getByText('114 MB / 326 MB · 35%')).toBeVisible();

  await page.evaluate(() => (window as unknown as ModelHarness).failDownload('Network reset'));
  await expect(page.getByText('Network reset')).toBeVisible();
  await expect(card.getByRole('progressbar')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Download', exact: true })).toBeEnabled();
});
