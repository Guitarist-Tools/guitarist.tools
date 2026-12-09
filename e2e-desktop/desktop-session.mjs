/**
 * Session transport abstraction for real compiled Tauri Desktop Binary E2E tests.
 *
 * - Windows (`mode = 'cdp'`): Launches the compiled `.exe` directly with
 *   `--remote-debugging-port=<port>` (forwarded programmatically into WebView2's
 *   `CoreWebView2EnvironmentOptions` in debug builds by `src-tauri/src/webview_debug.rs`,
 *   bypassing WebView2 150+ elevated-runner env-var stripping and `msedgedriver` drift)
 *   and attaches Playwright via `chromium.connectOverCDP()`.
 * - Linux (`mode = 'webdriver'`): Launches `tauri-driver` + W3C WebDriver over Node `fetch()`
 *   against WebKitGTK (`xvfb-run`).
 */

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';

export async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

function allocateFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close(() => {
        if (port > 0) resolvePort(port);
        else reject(new Error('Failed to allocate an ephemeral loopback port'));
      });
    });
  });
}

function terminateChildTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  child.kill('SIGTERM');
}

async function waitForHttpOk(url, label, timeoutMs, getAbortReason) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const abortReason = getAbortReason?.();
    if (abortReason) {
      throw new Error(`Target process failed while waiting for ${label} (${url}): ${abortReason}`);
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3_000) });
      if (res.ok) return res;
    } catch {
      // Still booting
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label} at ${url} after ${timeoutMs}ms`);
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

async function createCdpSession({ appPath, port }) {
  const cdpPort = port > 0 ? port : await allocateFreePort();
  const cdpUrl = `http://127.0.0.1:${cdpPort}`;
  const debugFlag = `--remote-debugging-port=${cdpPort}`;
  console.log(`Launching desktop binary directly with WebView2 CDP on ${cdpUrl}: ${appPath}`);

  const appProc = spawn(appPath, [debugFlag], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: debugFlag,
    },
  });

  let logs = '';
  let spawnError = null;
  appProc.on('error', (err) => {
    spawnError = err instanceof Error ? err.message : String(err);
  });
  appProc.stdout?.on('data', (chunk) => {
    logs += chunk.toString();
  });
  appProc.stderr?.on('data', (chunk) => {
    logs += chunk.toString();
  });

  let browser = null;
  const cleanup = async () => {
    if (browser) {
      await browser.close().catch(() => {});
      browser = null;
    }
    terminateChildTree(appProc);
  };

  try {
    await waitForHttpOk(
      `${cdpUrl}/json/version`,
      'WebView2 CDP endpoint',
      45_000,
      () =>
        spawnError ??
        (appProc.exitCode !== null ? `exited with code ${appProc.exitCode}` : null),
    );
    console.log(`  OK: WebView2 CDP endpoint active on ${cdpUrl}`);

    const { chromium } = await import('@playwright/test');
    browser = await chromium.connectOverCDP(cdpUrl, { timeout: 30_000 });

    const page = await waitForFirstCdpPage(browser, 20_000);
    console.log(`  OK: Attached to live WebView2 page (${page.url()})`);

    return {
      evaluate: async (fn, arg) => (arg === undefined ? page.evaluate(fn) : page.evaluate(fn, arg)),
      getLogs: () => logs,
      close: cleanup,
    };
  } catch (err) {
    await cleanup();
    const tail = logs.trim().slice(-2000);
    if (tail) {
      console.error('\n--- desktop app logs ---\n' + tail);
    }
    throw err;
  }
}

async function waitForFirstCdpPage(browser, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const ctx of browser.contexts()) {
      const pages = ctx.pages();
      if (pages.length > 0) {
        return pages[0];
      }
    }
    await sleep(250);
  }
  throw new Error(`No WebView2 page appeared in CDP browser contexts within ${timeoutMs}ms`);
}

async function createWebDriverSession({ appPath, port }) {
  const wdPort = port > 0 ? port : 4444;
  const baseUrl = `http://127.0.0.1:${wdPort}`;
  console.log(`Starting tauri-driver on ${baseUrl} for binary: ${appPath}`);

  const driverArgs = ['--port', String(wdPort)];
  const nativeDriverPath = process.env.TAURI_NATIVE_DRIVER;
  if (nativeDriverPath) {
    driverArgs.push('--native-driver', nativeDriverPath);
  }

  const driver = spawn('tauri-driver', driverArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });

  let logs = '';
  let spawnError = null;
  driver.on('error', (err) => {
    spawnError = err instanceof Error ? err.message : String(err);
  });
  driver.stdout?.on('data', (chunk) => {
    logs += chunk.toString();
  });
  driver.stderr?.on('data', (chunk) => {
    logs += chunk.toString();
  });

  let sessionId = null;
  const cleanup = async () => {
    if (sessionId) {
      await fetch(`${baseUrl}/session/${sessionId}`, { method: 'DELETE' }).catch(() => {});
      sessionId = null;
    }
    terminateChildTree(driver);
  };

  try {
    await waitForHttpOk(
      `${baseUrl}/status`,
      'tauri-driver',
      20_000,
      () =>
        spawnError ??
        (driver.exitCode !== null ? `exited with code ${driver.exitCode}` : null),
    );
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
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new Error('WebDriver returned invalid sessionId');
    }
    console.log(`  OK: Desktop WebView session established (${sessionId})`);

    await wdRequest(baseUrl, 'POST', `/session/${sessionId}/timeouts`, {
      script: 15_000,
      implicit: 2_000,
    });

    return {
      evaluate: async (fn, arg) => {
        const hasArg = arg !== undefined;
        const script = `
          const done = arguments[arguments.length - 1];
          const fn = ${fn.toString()};
          Promise.resolve()
            .then(() => (${hasArg ? 'fn(arguments[0])' : 'fn()'}))
            .then((val) => done({ ok: true, val }))
            .catch((err) => done({ ok: false, err: String(err && err.stack ? err.stack : err) }));
        `;
        const res = await wdRequest(baseUrl, 'POST', `/session/${sessionId}/execute/async`, {
          script,
          args: hasArg ? [arg] : [],
        });
        if (!res || res.ok !== true) {
          throw new Error(res?.err || 'WebDriver script evaluation failed');
        }
        return res.val;
      },
      getLogs: () => logs,
      close: cleanup,
    };
  } catch (err) {
    await cleanup();
    const tail = logs.trim().slice(-2000);
    if (tail) {
      console.error('\n--- tauri-driver logs ---\n' + tail);
    }
    throw err;
  }
}

export async function createDesktopSession({ appPath, port = 0, mode = 'auto' }) {
  const resolvedMode = mode === 'auto' ? (process.platform === 'win32' ? 'cdp' : 'webdriver') : mode;
  if (resolvedMode === 'cdp') {
    return createCdpSession({ appPath, port });
  }
  if (resolvedMode === 'webdriver') {
    return createWebDriverSession({ appPath, port });
  }
  throw new Error(`Unsupported desktop E2E mode "${resolvedMode}". Expected auto, cdp, or webdriver.`);
}
