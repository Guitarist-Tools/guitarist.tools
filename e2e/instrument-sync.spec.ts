import { expect, test } from '@playwright/test';
import { installDesktopHarness } from './desktop-harness';
import { gotoAppRoute, stubExternalNetwork } from './helpers';

test.use({ viewport: { width: 393, height: 852 }, hasTouch: true, userAgent: 'iPhone' });

test('paired mobile sync can opt into instrument preferences and turn them off again', async ({ page }) => {
  await stubExternalNetwork(page);
  await installDesktopHarness(page, {
    initialDocsByDir: {
      '/Users/test/GuitaristTools': { practice: JSON.stringify({ version: 2, globalRigEnabled: true }) },
    },
  });
  await page.addInitScript(() => {
    localStorage.setItem('color-scheme', 'walnut');
    localStorage.setItem('color-accent', 'blue');
    localStorage.setItem('fretboard-markers', 'bars');
    type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
    const ipc = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } }).__TAURI_INTERNALS__;
    const invoke = ipc.invoke;
    const status = {
      isPaired: true,
      pairedDeviceName: 'Studio Mac',
      pairedHost: 'studio.local:49500',
      pairedClients: [],
      syncInstrumentPreferences: false,
    };
    ipc.invoke = async (cmd, args) => {
      if (cmd === 'set_sync_instrument_preferences') {
        if (typeof args?.enabled !== 'boolean') throw new Error('Expected a boolean sync preference');
        status.syncInstrumentPreferences = args.enabled;
      }
      if (cmd === 'get_device_sync_status' || cmd === 'set_sync_instrument_preferences') {
        return { ...status };
      }
      if (cmd === 'sync_progress_two_way') {
        if (status.syncInstrumentPreferences) {
          const raw = await invoke('read_desktop_document', { docKey: 'practice' });
          await invoke('write_desktop_document', {
            docKey: 'practice',
            jsonContent: JSON.stringify({
              ...JSON.parse(String(raw)),
              workspaceMode: { instrument: 'guitar', profile: 'advanced' },
              guitarTuning: { stringCount: 7, presetId: '7-bb-standard', midiNotes: [63, 58, 54, 49, 44, 39, 34] },
            }),
          });
        }
        return {
          syncedAtIso: new Date().toISOString(),
          summary: { changedInstrumentPreferences: status.syncInstrumentPreferences },
        };
      }
      return invoke(cmd, args);
    };
  });

  await gotoAppRoute(page, '#/statistics');
  await expect(page.getByRole('region', { name: 'Active global rig' })).toBeVisible();
  await expect(page.locator('nav[data-mobile-nav="true"]')).toBeVisible();
  await page.getByRole('button', { name: 'Sync (Paired)' }).tap();
  await page.getByRole('button', { name: 'Sync settings' }).tap();

  const dialog = page.getByRole('dialog', { name: 'Device sync' });
  const toggle = dialog.getByRole('switch', { name: 'Sync instrument preferences' });
  const sync = dialog.getByRole('button', { name: 'Sync now' });
  await expect(toggle).toHaveAccessibleDescription(/appearance stays local/i);
  await expect(toggle).not.toBeChecked();
  await toggle.tap();
  await expect(toggle).toBeChecked();
  await sync.tap();
  // Changing profile mounts the Advanced Statistics page and closes its predecessor's dialog.
  await expect(page.getByRole('status').filter({ hasText: 'Received (Instrument and fretboard)' }).first()).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('guitarist_tools_v2_data') || '{}')))
    .toMatchObject({ workspaceMode: { profile: 'advanced' }, guitarTuning: { presetId: '7-bb-standard' } });
  await expect(page.locator('html')).toHaveAttribute('data-preset', 'walnut');
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'blue');
  expect(await page.evaluate(() => localStorage.getItem('fretboard-markers'))).toBe('bars');
  await page.getByRole('button', { name: 'Sync (Paired)' }).tap();
  await page.getByRole('button', { name: 'Sync settings' }).tap();
  await expect(toggle).toBeChecked();
  await toggle.tap();
  await sync.tap();
  await expect(dialog.getByRole('status')).toContainText('Up to date');
  await expect(toggle).not.toBeChecked();

  await dialog.getByRole('region').evaluate(body => { body.scrollTop = body.scrollHeight; });
  const bounds = await dialog.getByRole('button').last().evaluate(button => {
    const nav = document.querySelector('nav[data-mobile-nav="true"]')!;
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      scrollY: window.scrollY,
      navTop: nav.getBoundingClientRect().top,
      bottom: box.bottom,
      tappable: button.contains(hit),
    };
  });
  expect(bounds.scrollY).toBe(0);
  expect(bounds.bottom).toBeLessThan(bounds.navTop);
  expect(bounds.tappable).toBe(true);
});
