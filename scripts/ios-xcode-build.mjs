#!/usr/bin/env node
/**
 * Xcode pre-build phase helper for guitarist.tools iOS.
 *
 * - When launched via `npm run tauri:ios:dev -- --open` or `npm run tauri:ios:build`,
 *   delegates directly to `tauri ios xcode-script`.
 * - When `guitarist-tools-desktop.xcodeproj` is opened directly in Xcode (standalone),
 *   automatically builds the web bundle + Rust iOS staticlib (`libapp.a`) and syncs
 *   `assets/` so pressing Run in Xcode deploys straight to a connected iPhone.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const appleDir = path.join(repoRoot, 'src-tauri', 'gen', 'apple');
const cargoManifest = path.join(repoRoot, 'src-tauri', 'Cargo.toml');

// Ensure Homebrew / Cargo / Node paths are visible inside Xcode's minimal shell PATH.
const extraPaths = [
  `${process.env.HOME ?? ''}/.cargo/bin`,
  '/opt/homebrew/bin',
  '/usr/local/bin',
];
const env = {
  ...process.env,
  PATH: [...extraPaths, process.env.PATH ?? ''].filter(Boolean).join(':'),
};

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: repoRoot,
    env,
    stdio: 'inherit',
    ...opts,
  });
  return res.status ?? 1;
}

const args = process.argv.slice(2);

// 1. Try Tauri's managed xcode-script when Tauri CLI RPC is active (only when TAURI_ENV_DEBUG/CLI is attached).
const tauriTry = spawnSync('node', [path.join(repoRoot, 'scripts', 'run-tauri.mjs'), 'ios', 'xcode-script', ...args], {
  cwd: repoRoot,
  env,
  encoding: 'utf8',
});

if (tauriTry.status === 0) {
  if (tauriTry.stdout) process.stdout.write(tauriTry.stdout);
  if (tauriTry.stderr) process.stderr.write(tauriTry.stderr);
  process.exit(0);
}

const combinedOutput = `${tauriTry.stdout ?? ''}\n${tauriTry.stderr ?? ''}`;
const isStandaloneXcode =
  combinedOutput.includes('failed to connect to the Tauri CLI') ||
  combinedOutput.includes('Connection refused') ||
  combinedOutput.includes('cli-options-server.json') ||
  combinedOutput.includes('command must be running while Xcode builds the app');

if (!isStandaloneXcode) {
  if (tauriTry.stdout) process.stdout.write(tauriTry.stdout);
  if (tauriTry.stderr) process.stderr.write(tauriTry.stderr);
  process.exit(tauriTry.status ?? 1);
}

console.log('[guitarist.tools iOS] Standalone Xcode build detected — building web assets & Rust libapp.a...');

const platform = (process.env.PLATFORM_NAME ?? 'iphoneos').toLowerCase();
const configuration = (process.env.CONFIGURATION ?? 'debug').toLowerCase();
const isRelease = configuration === 'release';
const isSim = platform.includes('simulator');
const archs = (process.env.ARCHS ?? 'arm64').split(/\s+/).filter(Boolean);
const primaryArch = archs.includes('arm64') ? 'arm64' : (archs[0] ?? 'arm64');

const rustTarget = isSim
  ? primaryArch === 'x86_64'
    ? 'x86_64-apple-ios'
    : 'aarch64-apple-ios-sim'
  : 'aarch64-apple-ios';

// 2. Build frontend bundle and copy into Xcode `assets/` folder.
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const webStatus = run(npmCmd, ['run', 'build']);
if (webStatus !== 0) process.exit(webStatus);

const distDir = path.join(repoRoot, 'dist');
const assetsDir = path.join(appleDir, 'assets');
fs.rmSync(assetsDir, { recursive: true, force: true });
fs.cpSync(distDir, assetsDir, { recursive: true });

// 3. Build Rust staticlib for the active iOS target with `tauri/custom-protocol` enabled
// so standalone Xcode `debug` Run builds load the embedded `dist/` bundle directly on device
// without requiring a running Vite dev server.
const cargoArgs = [
  'build',
  '--manifest-path',
  cargoManifest,
  '--target',
  rustTarget,
  '--lib',
  '--features',
  'tauri/custom-protocol',
];
if (isRelease) cargoArgs.push('--release');
const cargoStatus = run('cargo', cargoArgs);
if (cargoStatus !== 0) process.exit(cargoStatus);

const profileDir = isRelease ? 'release' : 'debug';
const cargoTargetDir = process.env.CARGO_TARGET_DIR || path.join(repoRoot, 'src-tauri', 'target');
const builtLib = path.join(
  cargoTargetDir,
  rustTarget,
  profileDir,
  'libguitarist_tools_desktop_lib.a',
);
const destDir = path.join(appleDir, 'Externals', primaryArch, process.env.CONFIGURATION ?? profileDir);
fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(builtLib, path.join(destDir, 'libapp.a'));
console.log(`[guitarist.tools iOS] Ready: ${path.join(destDir, 'libapp.a')}`);
