#!/usr/bin/env node
/**
 * Builds the pure-Rust GPUI WebAssembly constrained web app into `dist-gpui-web/`.
 * Cross-platform (macOS / Windows / Linux) without POSIX shell assumptions.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const crateManifest = resolve(root, 'crates/guitarist-gpui/Cargo.toml');
const outDir = resolve(root, 'dist-gpui-web');
const pkgDir = resolve(outDir, 'pkg');
const webSrc = resolve(root, 'web-gpui');
const releaseMode = !process.argv.includes('--dev');
const profileDir = releaseMode ? 'release' : 'debug';

function run(cmd, args) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const cargoArgs = [
  'build',
  '--manifest-path',
  crateManifest,
  '--no-default-features',
  '--features',
  'web',
  '--target',
  'wasm32-unknown-unknown',
  '--lib',
];
if (releaseMode) cargoArgs.push('--release');

run('cargo', cargoArgs);

const wasmPath = resolve(
  root,
  'crates/guitarist-gpui/target/wasm32-unknown-unknown',
  profileDir,
  'guitarist_gpui.wasm',
);
if (!existsSync(wasmPath)) {
  console.error(`Expected WASM artifact not found: ${wasmPath}`);
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(pkgDir, { recursive: true });

run('wasm-bindgen', [
  '--target',
  'web',
  '--no-typescript',
  '--out-dir',
  pkgDir,
  wasmPath,
]);

cpSync(webSrc, outDir, { recursive: true });
console.log(`\nBuilt GPUI WebAssembly constrained app -> ${outDir}`);
