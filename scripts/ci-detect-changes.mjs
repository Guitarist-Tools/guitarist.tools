#!/usr/bin/env node
/**
 * Classifies changed files in a pull request to determine whether standalone
 * Rust (`rust`) and Python (`python`) CI suites can be safely skipped.
 *
 * Safety contract (GitHub Issue #83):
 * - Always returns `{ rust: true, python: true }` for non-PR events (`push`,
 *   `merge_group`, `workflow_call`, `workflow_dispatch`), empty/unknown file
 *   lists, or truncated PR file lists (>= 300 files).
 * - Always retains `web`, `e2e`, `security`, and `desktop-e2e` on every PR.
 * - Any change to CI/build scripts, Cargo manifests/locks, Rust toolchains,
 *   or `.github/workflows/ci.yml` triggers the affected (or full) suite.
 */

const PYTHON_PREFIXES = [
  'src-tauri/tracks-engine/',
  'src-tauri/jam-engine/',
];

const RUST_PREFIXES = [
  'crates/',
  '.cargo/',
  'public/nam/models/',
];

const RUST_EXACT_FILES = new Set([
  'Cargo.toml',
  'Cargo.lock',
  'rustfmt.toml',
  'rust-toolchain.toml',
  '.gitattributes',
  'src-tauri/tracks-engine/pyproject.toml',
  'src-tauri/tracks-engine/requirements.txt',
  'scripts/run-cargo.mjs',
  'scripts/cargo-env.mjs',
  'scripts/build-tuner-wasm.mjs',
  'scripts/prepare-linux-bundle.mjs',
  'scripts/fetch-sidecars.mjs',
  'scripts/package-windows-portable.mjs',
  'scripts/build-runtime-pack.mjs',
  'scripts/runtime-pack-hash.mjs',
]);

const RELEASE_VERSION_BUMP_FILES = new Set([
  'package.json',
  'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
]);

const FULL_SUITE_EXACT_FILES = new Set([
  '.github/workflows/ci.yml',
  'scripts/ci-detect-changes.mjs',
]);

export const MAX_SAFE_PR_FILES = 300;

/**
 * Normalize a repository-relative path to forward slashes without leading `./`.
 * @param {string} filePath
 */
function normalizePath(filePath) {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

/**
 * @param {string} normalized
 */
function isPythonFile(normalized) {
  return PYTHON_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

/**
 * @param {string} normalized
 */
function isRustFile(normalized) {
  if (RUST_EXACT_FILES.has(normalized)) return true;
  if (RUST_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  if (normalized.startsWith('src-tauri/') && !isPythonFile(normalized)) return true;
  return false;
}

/**
 * Classify which optional standalone CI jobs must run.
 *
 * @param {{
 *   eventName: string;
 *   files?: readonly string[] | null;
 *   truncated?: boolean;
 * }} input
 * @returns {{ rust: boolean; python: boolean; reason: string }}
 */
export function classifyCiChanges({ eventName, files, truncated = false }) {
  if (eventName === 'push') {
    if (!truncated && Array.isArray(files) && files.length > 0 && files.length < MAX_SAFE_PR_FILES) {
      let allReleaseBump = true;
      for (const raw of files) {
        if (typeof raw !== 'string') {
          allReleaseBump = false;
          break;
        }
        const normalized = normalizePath(raw);
        if (!normalized || !RELEASE_VERSION_BUMP_FILES.has(normalized)) {
          allReleaseBump = false;
          break;
        }
      }
      if (allReleaseBump) {
        return { rust: true, python: false, reason: 'release-version-bump (push)' };
      }
    }
    return { rust: true, python: true, reason: 'full-suite (push)' };
  }

  if (eventName !== 'pull_request') {
    return { rust: true, python: true, reason: `full-suite (${eventName || 'unknown'})` };
  }

  if (truncated) {
    return { rust: true, python: true, reason: 'full-suite (pr-files-truncated)' };
  }

  if (!Array.isArray(files) || files.length === 0) {
    return { rust: true, python: true, reason: 'full-suite (no-file-list)' };
  }

  if (files.length >= MAX_SAFE_PR_FILES) {
    return { rust: true, python: true, reason: 'full-suite (large-pr)' };
  }

  let rust = false;
  let python = false;

  for (const raw of files) {
    if (typeof raw !== 'string') {
      return { rust: true, python: true, reason: 'full-suite (invalid-file-entry)' };
    }
    const normalized = normalizePath(raw);
    if (!normalized) {
      return { rust: true, python: true, reason: 'full-suite (empty-file-entry)' };
    }
    if (FULL_SUITE_EXACT_FILES.has(normalized)) {
      return { rust: true, python: true, reason: `full-suite (${normalized})` };
    }
    if (isPythonFile(normalized)) {
      python = true;
    }
    if (isRustFile(normalized)) {
      rust = true;
    }
    if (rust && python) {
      return { rust: true, python: true, reason: 'rust+python-changes' };
    }
  }

  if (rust) return { rust: true, python: false, reason: 'rust-changes' };
  if (python) return { rust: false, python: true, reason: 'python-changes' };
  return { rust: false, python: false, reason: 'frontend-only' };
}
