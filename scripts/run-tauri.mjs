#!/usr/bin/env node
/**
 * Cross-platform launcher for `tauri` CLI that ensures `~/.cargo/bin` is on PATH
 * on macOS, Windows, and Linux without relying on POSIX shell syntax.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { withCargoEnv } from './cargo-env.mjs';

const env = withCargoEnv();

if (process.platform === 'darwin') {
  const macAndroidSdk = resolve(homedir(), 'Library', 'Android', 'sdk');
  if ((!env.ANDROID_HOME || !existsSync(env.ANDROID_HOME)) && existsSync(macAndroidSdk)) {
    env.ANDROID_HOME = macAndroidSdk;
  }
  const brewNdk = '/opt/homebrew/share/android-ndk';
  if ((!env.NDK_HOME || !existsSync(env.NDK_HOME)) && existsSync(brewNdk)) {
    env.NDK_HOME = brewNdk;
  }
}

function requestedBundles(args) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--bundles' || arg === '-b') {
      return args[i + 1] ?? '';
    }
    if (arg.startsWith('--bundles=')) {
      return arg.slice('--bundles='.length);
    }
  }
  return null;
}

const tauriArgs = process.argv.slice(2);
if (process.platform === 'linux' && tauriArgs[0] === 'build') {
  const bundles = requestedBundles(tauriArgs);
  const includesAppImage =
    bundles === null || bundles.split(',').some((bundle) => bundle.trim() === 'appimage');
  if (includesAppImage) {
    env.GUITARIST_LINUX_APPIMAGE_BUILD = '1';
  }
}

// Tauri's macOS bundler checks `std::env::var(...).is_ok()`, so empty-string secrets from CI
// (e.g. `APPLE_CERTIFICATE=""`) would otherwise trigger `security import` / notarization failures.
for (const key of [
  'APPLE_CERTIFICATE',
  'APPLE_CERTIFICATE_PASSWORD',
  'APPLE_ID',
  'APPLE_PASSWORD',
  'APPLE_TEAM_ID',
  'APPLE_API_ISSUER',
  'APPLE_API_KEY',
  'APPLE_API_KEY_PATH',
  'TAURI_SIGNING_PRIVATE_KEY',
  'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
]) {
  if (typeof env[key] === 'string' && env[key].trim() === '') {
    delete env[key];
  }
}

const hasExplicitConfig = tauriArgs.some(
  (arg) => arg === '--config' || arg === '-c' || arg.startsWith('--config='),
);
if (tauriArgs[0] === 'build' && !env.TAURI_SIGNING_PRIVATE_KEY && !hasExplicitConfig) {
  const targetDir = resolve(process.cwd(), 'src-tauri', 'target');
  mkdirSync(targetDir, { recursive: true });
  const noUpdaterConfigPath = resolve(targetDir, 'tauri-no-updater.conf.json');
  writeFileSync(noUpdaterConfigPath, '{"bundle":{"createUpdaterArtifacts":false}}\n', 'utf8');
  tauriArgs.push('--config', noUpdaterConfigPath);
}

const tauriBin = resolve(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tauri.cmd' : 'tauri',
);

const res = spawnSync(tauriBin, tauriArgs, {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});

if (res.error) {
  console.error(`Failed to execute ${tauriBin}: ${res.error.message}`);
  process.exit(1);
}

process.exit(res.status ?? 1);
