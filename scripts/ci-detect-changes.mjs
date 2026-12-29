#!/usr/bin/env node
/**
 * Classifies changed files in a pull request to determine which CI jobs,
 * matrix legs, and E2E shards must run — reusing already-green checks from
 * fast-forward ancestor commits on the same PR `base.sha` whenever their
 * input files have not changed.
 *
 * Safety contract (GitHub Issue #83 + incremental PR reuse):
 * - Always runs full required suites on non-PR events (`push`, `merge_group`,
 *   `workflow_call`, `workflow_dispatch`) — except pure 4-file release version
 *   bump pushes which safely skip Python `tracks-engine`.
 * - Fails safe to full required suites on missing, empty, invalid, or
 *   truncated (>= 300 files) file lists, or edits to `.github/workflows/ci.yml`
 *   and `scripts/ci-detect-changes.mjs`.
 * - Never reuses prior runs across a different `base.sha` or non-ancestor commit.
 * - Shards `e2e/*.spec.ts` deterministically via 32-bit FNV-1a so adding or
 *   editing one spec never reshuffles unrelated tests across shards.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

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

const PREFLIGHT_AUDIT_SCRIPT =
  '.agents/skills/pre-release-regression-audit/scripts/preflight-audit.mjs';

const SECURITY_EXACT_FILES = new Set([
  'package.json',
  'package-lock.json',
  '.npmrc',
  'rust-toolchain.toml',
]);

export const MAX_SAFE_PR_FILES = 300;
export const E2E_SHARD_COUNT = 3;

export const WEB_JOB_NAME = 'Web Checks';
export const SECURITY_JOB_NAME = 'Security & Supply-Chain Audit';
export const PYTHON_JOB_NAME = 'Python Tracks Engine Tests';

export const RUST_MATRIX_LEGS = [
  {
    label: 'Linux (x64)',
    platform: 'ubuntu-22.04',
    os: 'linux',
    jobName: 'Rust Checks (Linux (x64))',
  },
  {
    label: 'macOS (ARM64)',
    platform: 'macos-latest',
    os: 'macos',
    jobName: 'Rust Checks (macOS (ARM64))',
  },
  {
    label: 'Windows (x64)',
    platform: 'windows-latest',
    os: 'windows',
    jobName: 'Rust Checks (Windows (x64))',
  },
];

export const DESKTOP_E2E_MATRIX_LEGS = [
  {
    label: 'Linux (x64 WebKitGTK)',
    platform: 'ubuntu-22.04',
    os: 'linux',
    binary: 'src-tauri/target/debug/guitarist-tools-desktop',
    jobName: 'Desktop Binary E2E (Linux (x64 WebKitGTK))',
  },
  {
    label: 'Windows (x64 WebView2)',
    platform: 'windows-latest',
    os: 'windows',
    binary: 'src-tauri/target/debug/guitarist-tools-desktop.exe',
    jobName: 'Desktop Binary E2E (Windows (x64 WebView2))',
  },
];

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
 * @param {string} normalized
 */
function isSecurityManifestFile(normalized) {
  if (SECURITY_EXACT_FILES.has(normalized)) return true;
  if (normalized.startsWith('.cargo/')) return true;
  return (
    normalized === 'Cargo.toml' ||
    normalized === 'Cargo.lock' ||
    normalized.endsWith('/Cargo.toml') ||
    normalized.endsWith('/Cargo.lock')
  );
}

/**
 * @param {string} normalized
 */
function isDocsOrMetaFile(normalized) {
  if (normalized === PREFLIGHT_AUDIT_SCRIPT) return false;
  if (FULL_SUITE_EXACT_FILES.has(normalized)) return false;
  if (normalized.startsWith('docs/')) return true;
  if (normalized.endsWith('.md')) return true;
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  if (base.startsWith('LICENSE')) return true;
  if (normalized.startsWith('.agents/')) return true;
  if (normalized.startsWith('.github/')) return true;
  return false;
}

/**
 * @param {string} normalized
 */
function isFrontendUnitTestFile(normalized) {
  if (!normalized.startsWith('src/')) return false;
  return (
    normalized.endsWith('.test.ts') ||
    normalized.endsWith('.test.tsx') ||
    normalized.includes('/__tests__/')
  );
}

/**
 * Returns `true` when `filePath` is a Playwright E2E spec under `e2e/`.
 * @param {string} filePath
 */
export function isE2eSpecFile(filePath) {
  const normalized = normalizePath(filePath);
  return normalized.startsWith('e2e/') && normalized.endsWith('.spec.ts');
}

/**
 * Computes a deterministic 1-indexed shard (`1..shardCount`) for an E2E spec path
 * using 32-bit FNV-1a so adding or editing one spec never shifts unrelated specs.
 * @param {string} filePath
 * @param {number} [shardCount]
 */
export function getE2eShardForSpec(filePath, shardCount = E2E_SHARD_COUNT) {
  const normalized = normalizePath(filePath);
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % shardCount) + 1;
}

/**
 * Filters and sorts normalized spec paths assigned to `shardIndex` (`1..shardCount`).
 * @param {readonly string[]} allSpecFiles
 * @param {number} shardIndex
 * @param {number} [shardCount]
 * @returns {string[]}
 */
export function listE2eSpecsForShard(allSpecFiles, shardIndex, shardCount = E2E_SHARD_COUNT) {
  const unique = new Set();
  for (const raw of allSpecFiles) {
    const normalized = normalizePath(raw);
    if (!isE2eSpecFile(normalized)) continue;
    if (getE2eShardForSpec(normalized, shardCount) === shardIndex) {
      unique.add(normalized);
    }
  }
  return [...unique].sort();
}

/**
 * @returns {Record<number, string[]>}
 */
function createEmptyShardMap() {
  /** @type {Record<number, string[]>} */
  const map = {};
  for (let shard = 1; shard <= E2E_SHARD_COUNT; shard += 1) {
    map[shard] = [];
  }
  return map;
}

/**
 * @param {string} reason
 */
function createFullImpact(reason) {
  return {
    fullSuite: true,
    reason,
    allDocsOnly: false,
    web: true,
    security: true,
    rust: true,
    python: true,
    desktopE2e: true,
    e2eShared: true,
    e2eSpecCount: 0,
    changedE2eSpecsByShard: createEmptyShardMap(),
  };
}

/**
 * Summarizes which CI subsystems are impacted by a file list.
 *
 * @param {readonly string[] | null | undefined} files
 * @param {boolean} [truncated]
 */
export function summarizeFilesImpact(files, truncated = false) {
  if (truncated) return createFullImpact('pr-files-truncated');
  if (!Array.isArray(files) || files.length === 0) return createFullImpact('no-file-list');
  if (files.length >= MAX_SAFE_PR_FILES) return createFullImpact('large-pr');

  let web = false;
  let security = false;
  let rust = false;
  let python = false;
  let desktopE2e = false;
  let e2eShared = false;
  let e2eSpecCount = 0;
  let allDocsOnly = true;
  const changedE2eSpecsByShard = createEmptyShardMap();

  /** @type {Record<number, Set<string>>} */
  const shardSets = {};
  for (let shard = 1; shard <= E2E_SHARD_COUNT; shard += 1) {
    shardSets[shard] = new Set();
  }

  for (const raw of files) {
    if (typeof raw !== 'string') return createFullImpact('invalid-file-entry');
    const normalized = normalizePath(raw);
    if (!normalized) return createFullImpact('empty-file-entry');
    if (FULL_SUITE_EXACT_FILES.has(normalized)) return createFullImpact(normalized);

    if (isDocsOrMetaFile(normalized)) {
      continue;
    }
    allDocsOnly = false;

    if (isSecurityManifestFile(normalized)) {
      security = true;
    }

    if (isE2eSpecFile(normalized)) {
      const shard = getE2eShardForSpec(normalized, E2E_SHARD_COUNT);
      if (!shardSets[shard].has(normalized)) {
        shardSets[shard].add(normalized);
        e2eSpecCount += 1;
      }
      continue;
    }

    if (normalized === 'playwright.config.ts' || normalized.startsWith('e2e/')) {
      e2eShared = true;
      continue;
    }

    if (isFrontendUnitTestFile(normalized)) {
      web = true;
      continue;
    }

    if (normalized.startsWith('e2e-desktop/')) {
      desktopE2e = true;
      web = true;
      continue;
    }

    if (normalized === PREFLIGHT_AUDIT_SCRIPT) {
      web = true;
      continue;
    }

    if (normalized === 'eslint.config.js') {
      web = true;
      e2eShared = true;
      continue;
    }

    if (normalized.startsWith('public/nam/models/')) {
      rust = true;
      web = true;
      e2eShared = true;
      desktopE2e = true;
      continue;
    }

    if (normalized.startsWith('crates/rig/')) {
      rust = true;
      continue;
    }

    if (isRustFile(normalized)) {
      rust = true;
      desktopE2e = true;
      if (normalized.startsWith('src-tauri/src/') || normalized.startsWith('scripts/')) {
        web = true;
      }
      if (isPythonFile(normalized)) {
        python = true;
      }
      continue;
    }

    if (isPythonFile(normalized)) {
      python = true;
      if (normalized.startsWith('src-tauri/tracks-engine/')) {
        desktopE2e = true;
        if (normalized.startsWith('src-tauri/tracks-engine/app/')) {
          web = true;
        }
      }
      continue;
    }

    // All other files (non-test src/, public/, HTML entries, package.json/lock, vite/tsconfig, other scripts/)
    web = true;
    e2eShared = true;
    desktopE2e = true;
  }

  for (let shard = 1; shard <= E2E_SHARD_COUNT; shard += 1) {
    changedE2eSpecsByShard[shard] = [...shardSets[shard]].sort();
  }

  return {
    fullSuite: false,
    reason: allDocsOnly ? 'docs-only' : 'scoped',
    allDocsOnly,
    web,
    security,
    rust,
    python,
    desktopE2e,
    e2eShared,
    e2eSpecCount,
    changedE2eSpecsByShard,
  };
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

/**
 * @param {ReadonlySet<string> | readonly string[]} greenJobs
 * @returns {Set<string>}
 */
function toJobSet(greenJobs) {
  return greenJobs instanceof Set ? new Set(greenJobs) : new Set(greenJobs);
}

/**
 * @param {number} shard
 */
function fullE2eLeg(shard) {
  return { shard, label: `${shard}/${E2E_SHARD_COUNT}`, specs: '' };
}

/**
 * @param {number} shard
 * @param {readonly string[]} specs
 */
function targetedE2eLeg(shard, specs) {
  return {
    shard,
    label: `${shard}/${E2E_SHARD_COUNT} · targeted`,
    specs: specs.join(' '),
  };
}

const FALLBACK_RUST_MATRIX = [RUST_MATRIX_LEGS[0]];
const FALLBACK_DESKTOP_MATRIX = [DESKTOP_E2E_MATRIX_LEGS[0]];
const FALLBACK_E2E_MATRIX = [fullE2eLeg(1)];

/**
 * Plans the exact CI jobs, matrix legs, and E2E shards to run, reusing already-green
 * jobs from verified fast-forward ancestor commits when their input files are unchanged.
 *
 * @param {{
 *   eventName: string;
 *   prFiles?: readonly string[] | null;
 *   prTruncated?: boolean;
 *   priorCandidates?: readonly {
 *     sha: string;
 *     greenJobs: ReadonlySet<string> | readonly string[];
 *     diffFiles: readonly string[];
 *     diffTruncated?: boolean;
 *   }[];
 * }} input
 */
export function planCiJobs({
  eventName,
  prFiles = null,
  prTruncated = false,
  priorCandidates = [],
}) {
  if (eventName !== 'pull_request') {
    const cls = classifyCiChanges({ eventName, files: prFiles, truncated: prTruncated });
    const e2eLegs = Array.from({ length: E2E_SHARD_COUNT }, (_, i) => fullE2eLeg(i + 1));
    const rustLegs = cls.rust ? [...RUST_MATRIX_LEGS] : [];
    const desktopLegs = [...DESKTOP_E2E_MATRIX_LEGS];
    return {
      web: true,
      security: true,
      rust: cls.rust,
      python: cls.python,
      desktopE2e: true,
      e2e: true,
      rustLegs,
      desktopLegs,
      e2eLegs,
      rustMatrixJson: JSON.stringify(rustLegs.length > 0 ? rustLegs : FALLBACK_RUST_MATRIX),
      desktopMatrixJson: JSON.stringify(desktopLegs),
      e2eMatrixJson: JSON.stringify(e2eLegs),
      reused: [],
      reason: cls.reason,
    };
  }

  const prImpact = summarizeFilesImpact(prFiles, prTruncated);
  const candidates = priorCandidates.map((cand) => ({
    sha: cand.sha,
    greenJobs: toJobSet(cand.greenJobs),
    impact: summarizeFilesImpact(cand.diffFiles, Boolean(cand.diffTruncated)),
  }));

  /** @type {string[]} */
  const reused = [];

  const isPureE2ePr =
    !prImpact.fullSuite &&
    !prImpact.web &&
    !prImpact.rust &&
    !prImpact.python &&
    !prImpact.desktopE2e &&
    !prImpact.security &&
    (prImpact.e2eShared || prImpact.e2eSpecCount > 0);

  // Baseline requirements from PR diff vs base.sha
  let web = false;
  let security = false;
  let rustNeeded = false;
  let python = false;
  let desktopNeeded = false;
  let e2eNeeded = false;
  let reason = 'frontend-only';

  if (prImpact.fullSuite) {
    web = true;
    security = true;
    rustNeeded = true;
    python = true;
    desktopNeeded = true;
    e2eNeeded = true;
    reason = `full-suite (${prImpact.reason})`;
  } else if (prImpact.allDocsOnly) {
    web = true;
    reason = 'docs-only';
  } else if (isPureE2ePr) {
    e2eNeeded = true;
    reason = prImpact.e2eShared ? 'e2e-shared-only' : 'e2e-specs-only';
  } else {
    web = prImpact.web;
    security = true;
    rustNeeded = prImpact.rust;
    python = prImpact.python;
    desktopNeeded = prImpact.desktopE2e;
    e2eNeeded = prImpact.e2eShared || prImpact.e2eSpecCount > 0;
    if (rustNeeded && python) reason = 'rust+python-changes';
    else if (rustNeeded) reason = 'rust-changes';
    else if (python) reason = 'python-changes';
    else reason = 'frontend-only';
  }

  /**
   * @param {string} jobName
   * @param {(impact: ReturnType<typeof summarizeFilesImpact>) => boolean} isImpacted
   */
  const findCleanReuseSha = (jobName, isImpacted) => {
    for (const cand of candidates) {
      if (cand.greenJobs.has(jobName) && !isImpacted(cand.impact)) {
        return cand.sha;
      }
    }
    return null;
  };

  if (web) {
    const reuseSha = findCleanReuseSha(WEB_JOB_NAME, (imp) => imp.web);
    if (reuseSha) {
      web = false;
      reused.push(`${WEB_JOB_NAME} <- ${reuseSha.slice(0, 7)}`);
    }
  }

  if (security) {
    const reuseSha = findCleanReuseSha(SECURITY_JOB_NAME, (imp) => imp.security);
    if (reuseSha) {
      security = false;
      reused.push(`${SECURITY_JOB_NAME} <- ${reuseSha.slice(0, 7)}`);
    }
  }

  if (python) {
    const reuseSha = findCleanReuseSha(PYTHON_JOB_NAME, (imp) => imp.python);
    if (reuseSha) {
      python = false;
      reused.push(`${PYTHON_JOB_NAME} <- ${reuseSha.slice(0, 7)}`);
    }
  }

  const rustLegs = [];
  if (rustNeeded) {
    for (const leg of RUST_MATRIX_LEGS) {
      const reuseSha = findCleanReuseSha(leg.jobName, (imp) => imp.rust);
      if (reuseSha) {
        reused.push(`${leg.jobName} <- ${reuseSha.slice(0, 7)}`);
      } else {
        rustLegs.push(leg);
      }
    }
  }

  const desktopLegs = [];
  if (desktopNeeded) {
    for (const leg of DESKTOP_E2E_MATRIX_LEGS) {
      const reuseSha = findCleanReuseSha(leg.jobName, (imp) => imp.desktopE2e);
      if (reuseSha) {
        reused.push(`${leg.jobName} <- ${reuseSha.slice(0, 7)}`);
      } else {
        desktopLegs.push(leg);
      }
    }
  }

  const e2eLegs = [];
  if (e2eNeeded) {
    for (let shard = 1; shard <= E2E_SHARD_COUNT; shard += 1) {
      const fullName = `E2E, A11y & Design Consistency (${shard}/${E2E_SHARD_COUNT})`;
      const targetedName = `E2E, A11y & Design Consistency (${shard}/${E2E_SHARD_COUNT} · targeted)`;

      /** @type {{ sha: string; specs: string[] } | null} */
      let bestCandidate = null;

      for (const cand of candidates) {
        if (cand.impact.fullSuite || cand.impact.e2eShared) continue;
        if (!cand.greenJobs.has(fullName) && !cand.greenJobs.has(targetedName)) continue;
        const specs = cand.impact.changedE2eSpecsByShard[shard] ?? [];
        if (specs.length === 0) {
          bestCandidate = { sha: cand.sha, specs: [] };
          break;
        }
        if (!bestCandidate || specs.length < bestCandidate.specs.length) {
          bestCandidate = { sha: cand.sha, specs };
        }
      }

      if (bestCandidate) {
        if (bestCandidate.specs.length === 0) {
          reused.push(`E2E (${shard}/${E2E_SHARD_COUNT}) <- ${bestCandidate.sha.slice(0, 7)}`);
        } else {
          e2eLegs.push(targetedE2eLeg(shard, bestCandidate.specs));
        }
        continue;
      }

      if (!prImpact.fullSuite && !prImpact.e2eShared) {
        const specs = prImpact.changedE2eSpecsByShard[shard] ?? [];
        if (specs.length === 0) {
          reused.push(`E2E (${shard}/${E2E_SHARD_COUNT}) skipped (no changed specs)`);
        } else {
          e2eLegs.push(targetedE2eLeg(shard, specs));
        }
        continue;
      }

      e2eLegs.push(fullE2eLeg(shard));
    }
  }

  const rust = rustLegs.length > 0;
  const desktopE2e = desktopLegs.length > 0;
  const e2e = e2eLegs.length > 0;

  if (reused.length > 0) {
    reason = `${reason} [incremental-reuse: ${reused.length}]`;
  }

  return {
    web,
    security,
    rust,
    python,
    desktopE2e,
    e2e,
    rustLegs,
    desktopLegs,
    e2eLegs,
    rustMatrixJson: JSON.stringify(rustLegs.length > 0 ? rustLegs : FALLBACK_RUST_MATRIX),
    desktopMatrixJson: JSON.stringify(desktopLegs.length > 0 ? desktopLegs : FALLBACK_DESKTOP_MATRIX),
    e2eMatrixJson: JSON.stringify(e2eLegs.length > 0 ? e2eLegs : FALLBACK_E2E_MATRIX),
    reused,
    reason,
  };
}

/**
 * Recursively collects `*.spec.ts` files under `dirPath`.
 * @param {string} rootDir
 * @param {string} dirPath
 * @param {string[]} out
 */
function walkE2eSpecs(rootDir, dirPath, out) {
  if (!existsSync(dirPath)) return;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__screenshots__' || entry.name === 'node_modules') continue;
      walkE2eSpecs(rootDir, full, out);
    } else if (entry.isFile() && entry.name.endsWith('.spec.ts')) {
      out.push(normalizePath(relative(rootDir, full)));
    }
  }
}

function runResolveE2eSpecsCli(args) {
  const shardArg = args[0] ?? '';
  const match = /^(\d+)\/(\d+)$/.exec(shardArg);
  if (!match) {
    process.stderr.write(`Usage: node scripts/ci-detect-changes.mjs --resolve-e2e-specs <shard>/<total>\n`);
    process.exit(1);
  }
  const shardIndex = Number(match[1]);
  const shardCount = Number(match[2]);
  if (shardCount < 1 || shardIndex < 1 || shardIndex > shardCount) {
    process.stderr.write(`Invalid shard specification: ${shardArg}\n`);
    process.exit(1);
  }

  const rootDir = process.cwd();
  const rawTargets = (process.env.E2E_TARGET_SPECS ?? args.slice(1).join(' ')).trim();
  if (rawTargets.length > 0) {
    const seen = new Set();
    const resolved = [];
    for (const token of rawTargets.split(/\s+/)) {
      const normalized = normalizePath(token);
      if (!isE2eSpecFile(normalized) || seen.has(normalized)) continue;
      seen.add(normalized);
      if (existsSync(resolve(rootDir, normalized))) {
        resolved.push(normalized);
      }
    }
    resolved.sort();
    if (resolved.length > 0) {
      process.stdout.write(`${resolved.join('\n')}\n`);
    }
    return;
  }

  /** @type {string[]} */
  const allSpecs = [];
  walkE2eSpecs(rootDir, resolve(rootDir, 'e2e'), allSpecs);
  const shardSpecs = listE2eSpecsForShard(allSpecs, shardIndex, shardCount);
  if (shardSpecs.length > 0) {
    process.stdout.write(`${shardSpecs.join('\n')}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--resolve-e2e-specs') {
    runResolveE2eSpecsCli(argv.slice(1));
  }
}
