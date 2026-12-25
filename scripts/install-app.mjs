#!/usr/bin/env node
/**
 * Cross-platform local desktop app builder & installer for guitarist.tools.
 *
 * Detects the current OS (macOS, Windows, Linux), builds the native Tauri release
 * bundle for this platform, and installs it into the OS applications location:
 *   - macOS:   builds `.app` and installs to `/Applications/Guitarist Tools.app`
 *              (falls back to `~/Applications` if `/Applications` is not writable)
 *   - Windows: builds NSIS `.exe` installer and launches it
 *   - Linux:   builds `.AppImage` and installs to `~/.local/bin/guitarist-tools`
 *              with a desktop launcher entry in `~/.local/share/applications/`
 *
 * Usage:
 *   npm run install [-- --skip-build] [-- --open] [-- --dry-run]
 */

import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withCargoEnv } from './cargo-env.mjs';

// Critical safety guard: npm invokes a script named "install" automatically during
// `npm install` / `npm ci`. Only execute when explicitly invoked via `npm run install`
// (or directly via `node scripts/install-app.mjs`).
const npmCmd = process.env.npm_command;
if (npmCmd && npmCmd !== 'run-script' && npmCmd !== 'run') {
  process.exit(0);
}

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TAURI_CONF_PATH = resolve(ROOT_DIR, 'src-tauri/tauri.conf.json');
const TAURI_DEV_CONF_PATH = resolve(ROOT_DIR, 'src-tauri/tauri.dev.conf.json');
const RELEASE_BUNDLE_DIR = resolve(ROOT_DIR, 'src-tauri/target/release/bundle');
const FAST_BUNDLE_DIR = resolve(ROOT_DIR, 'src-tauri/target/release-local/bundle');

function parseArgs(argv) {
  let skipBuild = false;
  let skipSidecars = false;
  let nativeCpu = false;
  let devMode = false;
  let fastBuild = false;
  let dataDir = null;
  let openAfter = false;
  let dryRun = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--skip-build') skipBuild = true;
    else if (arg === '--skip-sidecars') skipSidecars = true;
    else if (arg === '--native-cpu') nativeCpu = true;
    else if (arg === '--dev') devMode = true;
    else if (arg === '--fast') fastBuild = true;
    else if (arg === '--data-dir') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--data-dir requires a directory path.');
      }
      dataDir = next;
      i += 1;
    } else if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length);
      if (!value) throw new Error('--data-dir requires a directory path.');
      dataDir = value;
    } else if (arg === '--open' || arg === '--launch') openAfter = true;
    else if (arg === '--dry-run' || arg === '-n') dryRun = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else throw new Error(`Unknown flag: ${arg}. Run with --help for usage.`);
  }

  if (devMode) {
    fastBuild = true;
  }

  return { skipBuild, skipSidecars, nativeCpu, devMode, fastBuild, dataDir, openAfter, dryRun, help };
}

function printHelp() {
  console.log(
    `
Guitarist Tools — Platform App Installer

Builds the native Tauri desktop app for the current OS (${process.platform}) and installs it.

Usage:
  npm run install [-- [options]]
  npm run install:app [-- [options]]
  npm run install:dev [-- [options]]

Options:
  --dev            Build side-by-side "Guitarist Tools Dev" (tools.guitarist.studio.dev, auto-updater off, implies --fast)
  --fast           Use the fast release-local Cargo profile (opt-level=3, lto=false, incremental=true)
  --data-dir PATH  Seed storage-config.json for the target app identifier to use PATH
  --skip-build     Install an already-built release bundle without running tauri build
  --skip-sidecars  Skip staging bundled ffmpeg/ffprobe sidecars
  --native-cpu     Optimize the local Rust build for this machine's CPU (-C target-cpu=native)
  --open           Launch the installed app after installation completes
  --dry-run, -n    Preview every step without building or modifying installed files
  --help, -h       Show this help message

Tip: Override the data directory for a single launch without editing storage-config.json:
  GUITARIST_TOOLS_DATA_DIR=/path/to/copy open -a "Guitarist Tools Dev"
`.trim(),
  );
}

function runCmd(cmd, args, { dryRun = false, allowFail = false, extraEnv = {} } = {}) {
  const rendered = [cmd, ...args.map((a) => (a.includes(' ') ? `"${a}"` : a))].join(' ');
  if (dryRun) {
    console.log(`  [dry-run] $ ${rendered}`);
    return true;
  }
  console.log(`  $ ${rendered}`);
  try {
    execFileSync(cmd, args, {
      cwd: ROOT_DIR,
      env: withCargoEnv(extraEnv),
      stdio: 'inherit',
    });
    return true;
  } catch (err) {
    if (allowFail) return false;
    throw err;
  }
}

function findNewestByExtension(dir, ext) {
  if (!existsSync(dir)) return null;
  const matches = readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith(ext.toLowerCase()))
    .map((name) => {
      const fullPath = join(dir, name);
      return { fullPath, mtimeMs: statSync(fullPath).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return matches[0]?.fullPath ?? null;
}

function expandUserPath(rawPath) {
  const trimmed = rawPath.trim();
  if (trimmed === '~') return homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return resolve(homedir(), trimmed.slice(2));
  }
  return resolve(trimmed);
}

function resolveOsConfigDir(identifier) {
  if (process.platform === 'darwin') {
    return resolve(homedir(), 'Library', 'Application Support', identifier);
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || resolve(homedir(), 'AppData', 'Roaming');
    return resolve(appData, identifier);
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || resolve(homedir(), '.config');
  return resolve(xdgConfig, identifier);
}

function seedStorageConfig(tauriConf, dataDir, dryRun) {
  const identifier = tauriConf.identifier || 'tools.guitarist.studio';
  const resolvedDataDir = expandUserPath(dataDir);
  const configDir = resolveOsConfigDir(identifier);
  const configPath = join(configDir, 'storage-config.json');
  const payload = `${JSON.stringify({ customDataDir: resolvedDataDir }, null, 2)}\n`;

  console.log(`\nConfiguring data directory for "${identifier}" -> ${resolvedDataDir}...`);
  if (dryRun) {
    console.log(`  [dry-run] write ${configPath}: ${JSON.stringify({ customDataDir: resolvedDataDir })}`);
    return;
  }
  mkdirSync(configDir, { recursive: true });
  writeFileSync(configPath, payload, 'utf8');
  console.log(`  Wrote ${configPath}`);
}

function readTauriConfig(devMode = false) {
  const base = JSON.parse(readFileSync(TAURI_CONF_PATH, 'utf8'));
  if (!devMode) return base;
  const overlay = JSON.parse(readFileSync(TAURI_DEV_CONF_PATH, 'utf8'));
  return {
    ...base,
    ...overlay,
    app: { ...(base.app ?? {}), ...(overlay.app ?? {}) },
    bundle: { ...(base.bundle ?? {}), ...(overlay.bundle ?? {}) },
  };
}

function resolveBundleDir(opts) {
  return opts.fastBuild ? FAST_BUNDLE_DIR : RELEASE_BUNDLE_DIR;
}

function runTauriBuild(bundles, opts) {
  if (!opts.skipSidecars) {
    console.log('\n0. Staging bundled standalone sidecars (FFmpeg, FFprobe)...');
    runCmd('node', ['scripts/fetch-sidecars.mjs'], { dryRun: opts.dryRun });
  }
  const profileLabel = opts.fastBuild ? 'release-local' : 'release';
  console.log(`\n1. Building native Tauri ${profileLabel} bundle (${bundles}) for ${process.platform}...`);
  const extraEnv = opts.nativeCpu ? { GUITARIST_NATIVE_CPU: '1' } : {};
  const args = ['scripts/run-tauri.mjs', 'build', '--bundles', bundles];
  if (opts.devMode) {
    args.push('--config', TAURI_DEV_CONF_PATH);
  }
  if (opts.fastBuild) {
    args.push('--', '--profile', 'release-local');
  }
  runCmd('node', args, { dryRun: opts.dryRun, extraEnv });
}

function installMacOS(tauriConf, opts) {
  const productName = tauriConf.productName || 'Guitarist Tools';
  const appName = `${productName}.app`;
  const bundleDir = resolveBundleDir(opts);
  const sourceApp = resolve(bundleDir, 'macos', appName);

  if (!opts.skipBuild) {
    runTauriBuild('app', opts);
  }

  if (!opts.dryRun && !existsSync(sourceApp)) {
    throw new Error(
      `Built app bundle not found at "${sourceApp}". Re-run without --skip-build.`,
    );
  }

  // Prefer /Applications, fall back to ~/Applications if /Applications is not writable
  let targetDir = '/Applications';
  if (!opts.dryRun) {
    const probe = spawnSync('test', ['-w', targetDir]);
    if (probe.status !== 0) {
      targetDir = resolve(homedir(), 'Applications');
      mkdirSync(targetDir, { recursive: true });
    }
  }
  const targetApp = resolve(targetDir, appName);

  console.log(`\n2. Installing "${appName}" to ${targetApp}...`);
  if (opts.dryRun) {
    console.log(`  [dry-run] replace ${targetApp} with ${sourceApp}`);
  } else {
    if (existsSync(targetApp)) {
      rmSync(targetApp, { recursive: true, force: true });
    }
    runCmd('ditto', [sourceApp, targetApp]);
  }

  // Ensure local build has no quarantine flag and a valid signature if unsigned
  runCmd('xattr', ['-dr', 'com.apple.quarantine', targetApp], {
    dryRun: opts.dryRun,
    allowFail: true,
  });

  // Re-signing a Tauri build ad hoc discards the identity Keychain trusts across updates.
  const configuredIdentity = process.env.APPLE_SIGNING_IDENTITY?.trim() || tauriConf.bundle?.macOS?.signingIdentity;
  if (!configuredIdentity) {
    console.log('\n3. Applying local ad-hoc code signature with entitlements for seamless macOS launch...');
    const entitlementsPath = resolve(ROOT_DIR, 'src-tauri/Entitlements.plist');
    const signArgs = ['--force', '--deep', '--options', 'runtime'];
    if (existsSync(entitlementsPath)) {
      signArgs.push('--entitlements', entitlementsPath);
    }
    signArgs.push('--sign', '-', targetApp);
    runCmd('codesign', signArgs, {
      dryRun: opts.dryRun,
    });
  }

  console.log(`\nInstalled successfully: ${targetApp}`);
  if (opts.openAfter) {
    runCmd('open', [targetApp], { dryRun: opts.dryRun });
  }
}

function installWindows(tauriConf, opts) {
  const productName = tauriConf.productName || 'Guitarist Tools';
  const bundleDir = resolveBundleDir(opts);
  if (!opts.skipBuild) {
    runTauriBuild('nsis', opts);
  }

  const nsisInstaller = findNewestByExtension(resolve(bundleDir, 'nsis'), '.exe');
  const msiInstaller = findNewestByExtension(resolve(bundleDir, 'msi'), '.msi');
  const installer = nsisInstaller ?? msiInstaller;

  if (!opts.dryRun && !installer) {
    throw new Error(
      `No Windows installer (.exe or .msi) found under "${bundleDir}". Re-run without --skip-build.`,
    );
  }

  console.log(`\n2. Launching Windows installer for "${productName}"...`);
  if (opts.dryRun) {
    console.log(`  [dry-run] launch ${installer ?? join(bundleDir, 'nsis', `${productName}-setup.exe`)}`);
    return;
  }

  if (installer.toLowerCase().endsWith('.msi')) {
    runCmd('msiexec', ['/i', installer]);
  } else {
    runCmd(installer, []);
  }
  console.log(`\nInstaller finished: ${installer}`);
}

function installLinux(tauriConf, opts) {
  const productName = tauriConf.productName || 'Guitarist Tools';
  const bundleDir = resolveBundleDir(opts);
  const slug = opts.devMode ? 'guitarist-tools-dev' : 'guitarist-tools';
  if (!opts.skipBuild) {
    runTauriBuild('appimage', opts);
  }

  const appImage = findNewestByExtension(resolve(bundleDir, 'appimage'), '.AppImage');
  if (!opts.dryRun && !appImage) {
    throw new Error(
      `No Linux .AppImage bundle found under "${resolve(bundleDir, 'appimage')}". Re-run without --skip-build.`,
    );
  }

  const binDir = resolve(homedir(), '.local/bin');
  const appsDir = resolve(homedir(), '.local/share/applications');
  const iconsDir = resolve(homedir(), '.local/share/icons/hicolor/128x128/apps');
  const targetBin = resolve(binDir, slug);
  const targetIcon = resolve(iconsDir, `${slug}.png`);
  const desktopFile = resolve(appsDir, `${slug}.desktop`);
  const sourceIcon = resolve(ROOT_DIR, 'src-tauri/icons/128x128.png');

  console.log(`\n2. Installing AppImage to ${targetBin} and registering desktop entry...`);
  if (opts.dryRun) {
    console.log(`  [dry-run] copy ${appImage ?? '<built>.AppImage'} -> ${targetBin}`);
    console.log(`  [dry-run] write ${desktopFile}`);
    return;
  }

  mkdirSync(binDir, { recursive: true });
  mkdirSync(appsDir, { recursive: true });
  mkdirSync(iconsDir, { recursive: true });

  copyFileSync(appImage, targetBin);
  chmodSync(targetBin, 0o755);
  if (existsSync(sourceIcon)) {
    copyFileSync(sourceIcon, targetIcon);
  }

  const desktopEntry = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${productName}`,
    'Comment=Guitar Practice Studio & Multi-Track Song Trainer',
    `Exec=${targetBin}`,
    `Icon=${slug}`,
    'Categories=AudioVideo;Audio;Music;Education;',
    'Terminal=false',
    '',
  ].join('\n');
  writeFileSync(desktopFile, desktopEntry, 'utf8');

  console.log(`\nInstalled successfully: ${targetBin}`);
  if (opts.openAfter) {
    spawnSync(targetBin, [], { detached: true, stdio: 'ignore' });
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const tauriConf = readTauriConfig(opts.devMode);
  console.log(
    `Guitarist Tools Local Installer (${process.platform} / ${process.arch})${
      opts.devMode ? ' [DEV]' : ''
    }${opts.dryRun ? ' [DRY RUN]' : ''}`,
  );

  if (opts.dataDir) {
    seedStorageConfig(tauriConf, opts.dataDir, opts.dryRun);
  }

  if (process.platform === 'darwin') {
    installMacOS(tauriConf, opts);
  } else if (process.platform === 'win32') {
    installWindows(tauriConf, opts);
  } else if (process.platform === 'linux') {
    installLinux(tauriConf, opts);
  } else {
    throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

try {
  main();
} catch (err) {
  console.error(`\nInstall failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
