#!/usr/bin/env node
/**
 * Computes a deterministic 12-hex-char SHA-256 content hash for the standalone
 * Python/AI runtime pack inputs so CI and the desktop app share identical
 * content-addressed release tags (`runtime-pack-<hash12>`).
 *
 * Must stay byte-for-byte consistent with `src-tauri/build.rs`.
 *
 * Usage:
 *   node scripts/runtime-pack-hash.mjs [--tag]
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const RUNTIME_PACK_INPUT_FILES = [
  'src-tauri/tracks-engine/requirements.txt',
  'src-tauri/tracks-engine/pyproject.toml',
  'scripts/build-runtime-pack.mjs',
];

export function computeRuntimePackHash(rootDir = ROOT_DIR) {
  const hash = createHash('sha256');
  for (const relPath of RUNTIME_PACK_INPUT_FILES) {
    const raw = readFileSync(resolve(rootDir, relPath), 'utf8');
    const normalized = raw.replace(/\r\n/g, '\n');
    hash.update(`${relPath}\n${normalized}\n\0`, 'utf8');
  }
  return hash.digest('hex').slice(0, 12);
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  const digest = computeRuntimePackHash();
  const output = process.argv.includes('--tag') ? `runtime-pack-${digest}` : digest;
  process.stdout.write(`${output}\n`);
}
