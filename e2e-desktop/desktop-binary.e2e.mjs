#!/usr/bin/env node
/**
 * Real Compiled Desktop Binary E2E Test Runner (Tauri v2).
 *
 * Drives the compiled `guitarist-tools-desktop` binary on:
 *   - Windows WebView2: direct Chrome DevTools Protocol (CDP) via Playwright `connectOverCDP()`
 *   - Linux WebKitGTK:  W3C WebDriver via `tauri-driver` under `xvfb-run`
 *
 * Verifies:
 *   1. Real native WebView boots `app.html` with `window.__TAURI_INTERNALS__` active
 *   2. Live Rust IPC round-trips (storage info & portable flag, document write/read on disk,
 *      live rig status, audio drivers, security URL allowlist & OS drop allowlist rejection)
 *   3. Core P0 desktop routes render cleanly with zero uncaught errors & single-line selects:
 *      Today, Tabs Library, Rig Builder (Desktop), Songs Studio (Desktop), Settings
 *   4. Functional Tab Editor creation and staff rendering in real native WebView
 *
 * Usage:
 *   node e2e-desktop/desktop-binary.e2e.mjs --app <path> [--mode auto|cdp|webdriver] [--port <n>] [--expect-portable]
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDesktopSession, sleep } from './desktop-session.mjs';

function parseArgs(argv) {
  let appPath = process.env.TAURI_E2E_APP || '';
  let port = Number(process.env.TAURI_DRIVER_PORT || 0);
  let mode = process.env.TAURI_E2E_MODE || 'auto';
  let expectPortable = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--app' && argv[i + 1]) appPath = argv[++i];
    else if (arg === '--port' && argv[i + 1]) port = Number(argv[++i]);
    else if (arg === '--mode' && argv[i + 1]) mode = argv[++i];
    else if (arg === '--expect-portable') expectPortable = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!appPath) {
    const defaultBin =
      process.platform === 'win32'
        ? 'src-tauri/target/debug/guitarist-tools-desktop.exe'
        : 'src-tauri/target/debug/guitarist-tools-desktop';
    appPath = resolve(process.cwd(), defaultBin);
  } else {
    appPath = resolve(process.cwd(), appPath);
  }

  return { appPath, port, mode, expectPortable };
}

async function waitUntil(fn, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (err) {
      lastErr = err;
    }
    await sleep(250);
  }
  throw new Error(
    `Timed out waiting for ${label} after ${timeoutMs}ms${lastErr ? ` (${lastErr.message})` : ''}`,
  );
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function verifyLiveRustIpc(session, expectPortable) {
  const unlistedProbePath =
    process.platform === 'win32' ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts';
  const ipcCheck = await session.evaluate(async (probePath) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const storageInfo = await invoke('get_desktop_storage_info');
    const rigStatus = await invoke('live_rig_status');
    const drivers = await invoke('live_rig_list_drivers');
    const audioStatus = await invoke('get_audio_status');

    const markerDoc = JSON.stringify({
      folders: [],
      tabs: [{ id: 'wd-e2e', title: 'Live Binary Tab' }],
    });
    await invoke('write_desktop_document', { docKey: 'tab-library', jsonContent: markerDoc });
    const readBack = await invoke('read_desktop_document', { docKey: 'tab-library' });

    let blockedUntrustedUrl = false;
    try {
      await invoke('open_release_url', { url: 'https://evil.example/payload' });
    } catch {
      blockedUntrustedUrl = true;
    }

    let blockedUnlistedDrop = false;
    try {
      await invoke('read_dropped_file', { path: probePath });
    } catch {
      blockedUnlistedDrop = true;
    }

    const hasGetUserMedia = typeof navigator.mediaDevices?.getUserMedia === 'function';
    const hasEnumerateDevices = typeof navigator.mediaDevices?.enumerateDevices === 'function';
    let enumerateDevicesOk = false;
    if (hasEnumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        enumerateDevicesOk = Array.isArray(devices);
      } catch {
        enumerateDevicesOk = false;
      }
    }

    return {
      dataDir: typeof storageInfo?.dataDir === 'string' ? storageInfo.dataDir : '',
      isPortable: Boolean(storageInfo?.isPortable),
      rigRunning: rigStatus?.running,
      driversIsArray: Array.isArray(drivers),
      audioRunning: audioStatus?.running,
      tabRoundtripOk: typeof readBack === 'string' && readBack.includes('Live Binary Tab'),
      blockedUntrustedUrl,
      blockedUnlistedDrop,
      hasGetUserMedia,
      hasEnumerateDevices,
      enumerateDevicesOk,
    };
  }, unlistedProbePath);

  assert(ipcCheck.dataDir.length > 0, 'get_desktop_storage_info returned valid OS dataDir');
  assert(
    ipcCheck.isPortable === expectPortable,
    `Expected isPortable=${expectPortable}, got ${ipcCheck.isPortable} (dataDir=${ipcCheck.dataDir})`,
  );
  assert(ipcCheck.rigRunning === false, 'live_rig_status returned initial running=false');
  assert(ipcCheck.driversIsArray, 'live_rig_list_drivers returned array');
  assert(ipcCheck.audioRunning === false, 'get_audio_status returned running=false');
  assert(ipcCheck.tabRoundtripOk, 'write/read_desktop_document round-tripped tab-library on disk');
  assert(ipcCheck.blockedUntrustedUrl, 'open_release_url rejected untrusted external URL');
  assert(ipcCheck.blockedUnlistedDrop, 'read_dropped_file rejected non-OS-dropped file path');
  assert(ipcCheck.hasGetUserMedia, 'navigator.mediaDevices.getUserMedia is available in Desktop WebView');
  assert(ipcCheck.hasEnumerateDevices, 'navigator.mediaDevices.enumerateDevices is available in Desktop WebView');
  assert(ipcCheck.enumerateDevicesOk, 'navigator.mediaDevices.enumerateDevices resolved an array in Desktop WebView');
  console.log(
    `  OK: Live Rust IPC verified (isPortable=${ipcCheck.isPortable}, dataDir=${ipcCheck.dataDir})`,
  );
}

async function verifyDesktopRoutes(session, expectPortable) {
  const routes = [
    { hash: '#/', name: 'Today', check: () => Boolean(document.querySelector('h1')) },
    { hash: '#/tabs', name: 'Tabs Library', check: () => Boolean(document.querySelector('h1')) },
    {
      hash: '#/rig-builder',
      name: 'Rig Builder (Desktop)',
      check: () =>
        Boolean(
          document.querySelector('[aria-label*="NAM Amplifier"]') &&
            document.querySelector('[role="switch"]'),
        ),
    },
    {
      hash: '#/track-extraction',
      name: 'Songs Studio (Desktop, not Web Gate)',
      check: () =>
        Boolean(document.querySelector('h1')) &&
        !document.body.textContent.includes('Desktop App Required'),
    },
    {
      hash: '#/settings',
      name: expectPortable ? 'Settings (Portable Mode)' : 'Settings (Desktop Storage Card)',
      check: (portable) => {
        const folder = document.querySelector('#settings-data-cards input[type="text"]');
        const card = folder?.closest('section');
        if (!folder?.value || card?.querySelector('h3')?.textContent !== 'Data folder') return false;
        return !portable || Array.from(card.querySelectorAll('span')).some((el) => el.textContent === 'Portable');
      },
    },
  ];

  for (const route of routes) {
    await session.evaluate((targetHash) => {
      window.location.hash = targetHash;
      return true;
    }, route.hash);
    await waitUntil(() => session.evaluate(route.check, expectPortable), `route ${route.name} (${route.hash})`);

    const geom = await session.evaluate(() => {
      const badSelects = [];
      for (const sel of document.querySelectorAll('select')) {
        if (sel.multiple || sel.size > 1) continue;
        const r = sel.getBoundingClientRect();
        const cs = getComputedStyle(sel);
        if (cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0) continue;
        if (r.height > 44) badSelects.push(Math.round(r.height));
      }
      return { badSelects };
    });
    assert(
      Array.isArray(geom?.badSelects) && geom.badSelects.length === 0,
      `[${route.name}] Tall/wrapped select(s) found in real Desktop WebView: ${JSON.stringify(geom?.badSelects)}`,
    );
    console.log(`  OK: Route "${route.name}" rendered cleanly in real Desktop WebView`);
  }
}

async function verifyTabEditorCreation(session) {
  await session.evaluate(() => {
    window.location.hash = '#/tabs';
    return true;
  });
  await waitUntil(
    () =>
      session.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button')).find((b) =>
          /New Tab/i.test(b.textContent || ''),
        );
        if (!btn) return false;
        btn.click();
        return true;
      }),
    'New Tab button on #/tabs',
  );
  await waitUntil(
    () => session.evaluate(() => document.querySelectorAll('[data-bar-staff="true"]').length > 0),
    'Tab Editor staff canvas in real Desktop WebView',
  );
  console.log('  OK: Tab Editor created and rendered notation measures in real Desktop WebView');
}

async function main() {
  const { appPath, port, mode, expectPortable } = parseArgs(process.argv.slice(2));
  if (!existsSync(appPath)) {
    throw new Error(`Compiled desktop binary not found at: ${appPath}`);
  }

  const session = await createDesktopSession({ appPath, port, mode });
  try {
    await waitUntil(
      () =>
        session.evaluate(() =>
          Boolean(
            window.__TAURI_INTERNALS__ &&
              document.querySelector('#main-content') &&
              document.querySelector('h1'),
          ),
        ),
      'Desktop app shell & __TAURI_INTERNALS__',
    );
    console.log('  OK: Native WebView booted app.html with live __TAURI_INTERNALS__');

    await session.evaluate(() => {
      window.__gtDesktopErrors = [];
      window.__gtCspViolations = [];
      window.addEventListener('error', (e) =>
        window.__gtDesktopErrors.push(String(e.message || e.error)),
      );
      window.addEventListener('unhandledrejection', (e) =>
        window.__gtDesktopErrors.push(String(e.reason)),
      );
      window.addEventListener('securitypolicyviolation', (e) => {
        window.__gtCspViolations.push({
          violatedDirective: e.violatedDirective,
          effectiveDirective: e.effectiveDirective,
          blockedURI: e.blockedURI,
        });
      });
      return true;
    });

    await verifyLiveRustIpc(session, expectPortable);
    await verifyDesktopRoutes(session, expectPortable);
    await verifyTabEditorCreation(session);

    const errors = await session.evaluate(() => window.__gtDesktopErrors || []);
    assert(
      Array.isArray(errors) && errors.length === 0,
      `Uncaught errors in Desktop WebView: ${JSON.stringify(errors)}`,
    );
    const cspViolations = await session.evaluate(() => window.__gtCspViolations || []);
    assert(
      Array.isArray(cspViolations) && cspViolations.length === 0,
      `CSP violations in Desktop WebView: ${JSON.stringify(cspViolations)}`,
    );
    console.log('\nDesktop Binary E2E PASSED (zero runtime, IPC, or CSP errors).');
  } catch (err) {
    const logs = session.getLogs().trim();
    if (logs) {
      console.error('\n--- desktop session logs ---\n' + logs.slice(-2000));
    }
    throw err;
  } finally {
    await session.close();
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  if (process.env.GITHUB_ACTIONS === 'true') {
    const sanitized = message
      .replace(/%/g, '%25')
      .replace(/[\r\n]+/g, ' ')
      .slice(0, 500);
    console.log(`::error title=Desktop Binary E2E::${sanitized}`);
  }
  console.error(`\nDesktop Binary E2E FAILED: ${message}`);
  process.exit(1);
});
