#!/usr/bin/env node
/**
 * Real Compiled Desktop Binary E2E Test Runner (Tauri v2 + WebDriver / tauri-driver).
 *
 * Launches the compiled `guitarist-tools-desktop` binary through `tauri-driver`
 * (WebKitGTK on Linux under xvfb-run, Edge WebView2 on Windows) using W3C WebDriver
 * over Node's native `fetch()` with zero external runtime dependencies.
 *
 * Verifies:
 *   1. Real native WebView boots `app.html` with `window.__TAURI_INTERNALS__` active
 *   2. Live Rust IPC round-trips (storage info, document write/read, live rig status,
 *      audio drivers, security URL allowlist rejection)
 *   3. Core P0 desktop routes render cleanly with zero uncaught errors & single-line selects:
 *      Today, Tab Editor (create + render staff), Rig Builder (Desktop Live Input + hardware),
 *      Songs (Desktop studio, not Web Gate), and Settings (Desktop Storage card)
 *
 * Usage:
 *   node e2e-desktop/desktop-binary.e2e.mjs --app <path-to-desktop-binary> [--port 4444]
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

function parseArgs(argv) {
  let appPath = process.env.TAURI_E2E_APP || '';
  let port = Number(process.env.TAURI_DRIVER_PORT || 4444);

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--app' && argv[i + 1]) {
      appPath = argv[++i];
    } else if (arg === '--port' && argv[i + 1]) {
      port = Number(argv[++i]);
    }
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

  return { appPath, port };
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function waitForDriverReady(baseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/status`);
      if (res.ok) return;
    } catch {
      // Driver still starting
    }
    await sleep(250);
  }
  throw new Error(`tauri-driver did not become ready at ${baseUrl} within ${timeoutMs}ms`);
}

async function wdRequest(baseUrl, method, path, body, timeoutMs = 45_000) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok || (json && json.value && json.value.error)) {
    const detail = json?.value?.message || json?.value?.error || text || `HTTP ${res.status}`;
    throw new Error(`WebDriver ${method} ${path} failed: ${detail}`);
  }
  return json?.value;
}

async function execSync(baseUrl, sessionId, script, args = []) {
  return wdRequest(baseUrl, 'POST', `/session/${sessionId}/execute/sync`, { script, args });
}

async function execAsync(baseUrl, sessionId, script, args = []) {
  return wdRequest(baseUrl, 'POST', `/session/${sessionId}/execute/async`, { script, args });
}

async function waitUntil(fn, label, timeoutMs = 15_000) {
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

async function main() {
  const { appPath, port } = parseArgs(process.argv.slice(2));
  if (!existsSync(appPath)) {
    throw new Error(`Compiled desktop binary not found at: ${appPath}`);
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`Starting tauri-driver on ${baseUrl} for binary: ${appPath}`);

  const driverArgs = ['--port', String(port)];
  const nativeDriverPath = process.env.TAURI_NATIVE_DRIVER;
  if (nativeDriverPath) {
    driverArgs.push('--native-driver', nativeDriverPath);
  }

  const driver = spawn('tauri-driver', driverArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });

  let driverLogs = '';
  driver.stdout?.on('data', (chunk) => {
    driverLogs += chunk.toString();
  });
  driver.stderr?.on('data', (chunk) => {
    driverLogs += chunk.toString();
  });

  let sessionId = null;

  try {
    await waitForDriverReady(baseUrl);
    console.log('  OK: tauri-driver is ready');

    const session = await wdRequest(
      baseUrl,
      'POST',
      '/session',
      {
        capabilities: {
          alwaysMatch: {
            'tauri:options': {
              application: appPath,
            },
          },
        },
      },
      60_000,
    );
    sessionId = session?.sessionId;
    assert(typeof sessionId === 'string' && sessionId.length > 0, 'WebDriver returned valid sessionId');
    console.log(`  OK: Desktop WebView session established (${sessionId})`);

    // Configure script timeouts for async Rust IPC calls
    await wdRequest(baseUrl, 'POST', `/session/${sessionId}/timeouts`, {
      script: 15_000,
      implicit: 2_000,
    });

    // 1. Wait for app shell & Tauri internals to finish booting
    await waitUntil(async () => {
      return execSync(
        baseUrl,
        sessionId,
        `return Boolean(window.__TAURI_INTERNALS__ && document.querySelector('#main-content') && document.querySelector('h1'));`,
      );
    }, 'Desktop app shell & __TAURI_INTERNALS__');
    console.log('  OK: Native WebView booted app.html with live __TAURI_INTERNALS__');

    // Attach uncaught error collector in the live WebView
    await execSync(
      baseUrl,
      sessionId,
      `
        window.__gtDesktopErrors = [];
        window.addEventListener('error', (e) => window.__gtDesktopErrors.push(String(e.message || e.error)));
        window.addEventListener('unhandledrejection', (e) => window.__gtDesktopErrors.push(String(e.reason)));
        return true;
      `,
    );

    // 2. Live Rust IPC round-trip tests against the REAL compiled Rust backend
    const ipcCheck = await execAsync(
      baseUrl,
      sessionId,
      `
        const done = arguments[arguments.length - 1];
        (async () => {
          const invoke = window.__TAURI_INTERNALS__.invoke;
          const storageInfo = await invoke('get_desktop_storage_info');
          const rigStatus = await invoke('live_rig_status');
          const drivers = await invoke('live_rig_list_drivers');
          const audioStatus = await invoke('get_audio_status');

          const markerDoc = JSON.stringify({ folders: [], tabs: [{ id: 'wd-e2e', title: 'Live Binary Tab' }] });
          await invoke('write_desktop_document', { docKey: 'tab-library', jsonContent: markerDoc });
          const readBack = await invoke('read_desktop_document', { docKey: 'tab-library' });

          let blockedUntrustedUrl = false;
          try {
            await invoke('open_release_url', { url: 'https://evil.example/payload' });
          } catch {
            blockedUntrustedUrl = true;
          }

          done({
            ok: true,
            hasDataDir: Boolean(storageInfo && typeof storageInfo.dataDir === 'string' && storageInfo.dataDir.length > 0),
            rigRunning: rigStatus?.running,
            driversIsArray: Array.isArray(drivers),
            audioRunning: audioStatus?.running,
            tabRoundtripOk: typeof readBack === 'string' && readBack.includes('Live Binary Tab'),
            blockedUntrustedUrl,
          });
        })().catch((err) => done({ ok: false, error: String(err) }));
      `,
    );
    assert(ipcCheck?.ok === true, `Live Rust IPC round-trip failed: ${ipcCheck?.error}`);
    assert(ipcCheck.hasDataDir, 'get_desktop_storage_info returned valid OS dataDir');
    assert(ipcCheck.rigRunning === false, 'live_rig_status returned initial running=false');
    assert(ipcCheck.driversIsArray, 'live_rig_list_drivers returned array');
    assert(ipcCheck.audioRunning === false, 'get_audio_status returned running=false');
    assert(ipcCheck.tabRoundtripOk, 'write/read_desktop_document round-tripped tab-library on real disk');
    assert(ipcCheck.blockedUntrustedUrl, 'open_release_url rejected untrusted external URL');
    console.log('  OK: Live Rust IPC round-trips (storage, disk write/read, rig, audio, URL security) verified');

    // 3. Navigate core P0 Desktop routes & verify UI rendering + single-line selects
    const routesToCheck = [
      { hash: '#/', name: 'Today', check: `Boolean(document.querySelector('h1'))` },
      { hash: '#/tabs', name: 'Tabs Library', check: `Boolean(document.querySelector('h1'))` },
      {
        hash: '#/rig-builder',
        name: 'Rig Builder (Desktop)',
        check: `Boolean(document.querySelector('[aria-label*="NAM Amplifier"]') && document.querySelector('[role="switch"]'))`,
      },
      {
        hash: '#/track-extraction',
        name: 'Songs Studio (Desktop, not Web Gate)',
        check: `Boolean(document.querySelector('h1')) && !document.body.textContent.includes('Desktop App Required')`,
      },
      {
        hash: '#/settings',
        name: 'Settings (Desktop Storage Card)',
        check: `document.body.textContent.includes('Desktop Data Folder')`,
      },
    ];

    for (const route of routesToCheck) {
      await execSync(baseUrl, sessionId, `window.location.hash = arguments[0]; return true;`, [route.hash]);
      await waitUntil(async () => {
        return execSync(baseUrl, sessionId, `return ${route.check};`);
      }, `route ${route.name} (${route.hash})`);

      const geom = await execSync(
        baseUrl,
        sessionId,
        `
          const badSelects = [];
          for (const sel of document.querySelectorAll('select')) {
            if (sel.multiple || sel.size > 1) continue;
            const r = sel.getBoundingClientRect();
            const cs = getComputedStyle(sel);
            if (cs.display === 'none' || cs.visibility === 'hidden' || r.width === 0) continue;
            if (r.height > 44) badSelects.push(Math.round(r.height));
          }
          return { badSelects };
        `,
      );
      assert(
        Array.isArray(geom?.badSelects) && geom.badSelects.length === 0,
        `[${route.name}] Tall/wrapped select(s) found in real Desktop WebView: ${JSON.stringify(geom?.badSelects)}`,
      );
      console.log(`  OK: Route "${route.name}" rendered cleanly in real Desktop WebView`);
    }

    // 4. Functional Tab Editor test inside the real Desktop binary WebView
    await execSync(baseUrl, sessionId, `window.location.hash = '#/tabs'; return true;`);
    await waitUntil(
      () =>
        execSync(
          baseUrl,
          sessionId,
          `
            const btn = Array.from(document.querySelectorAll('button')).find((b) => /New Tab/i.test(b.textContent || ''));
            if (!btn) return false;
            btn.click();
            return true;
          `,
        ),
      'New Tab button on #/tabs',
    );
    await waitUntil(
      () =>
        execSync(
          baseUrl,
          sessionId,
          `return document.querySelectorAll('[data-bar-staff="true"]').length > 0;`,
        ),
      'Tab Editor staff canvas in real Desktop WebView',
    );
    console.log('  OK: Tab Editor created and rendered notation measures in real Desktop WebView');

    // 5. Verify zero uncaught WebView errors across the entire desktop session
    const errors = await execSync(baseUrl, sessionId, `return window.__gtDesktopErrors || [];`);
    assert(
      Array.isArray(errors) && errors.length === 0,
      `Uncaught errors in Desktop WebView: ${JSON.stringify(errors)}`,
    );
    console.log('\nDesktop Binary E2E PASSED (zero runtime or IPC errors).');
  } catch (err) {
    if (driverLogs.trim()) {
      console.error('\n--- tauri-driver logs ---\n' + driverLogs.slice(-2000));
    }
    throw err;
  } finally {
    if (sessionId) {
      await fetch(`${baseUrl}/session/${sessionId}`, { method: 'DELETE' }).catch(() => {});
    }
    driver.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(`\nDesktop Binary E2E FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
