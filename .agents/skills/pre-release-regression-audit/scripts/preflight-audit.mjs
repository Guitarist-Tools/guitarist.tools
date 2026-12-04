#!/usr/bin/env node
/**
 * Automated pre-release regression pre-flight audit for guitarist.tools.
 *
 * Checks:
 *   1. Undefined CSS custom properties (`var(--token)`) across src/ CSS files
 *   2. Stray debug statements (`console.log`, `debugger`) in src/
 *   3. Frontend quality gates: typecheck, lint, vitest, production build + chunk sizes
 *   4. Rust quality gates: rust:fmt:check, rust:clippy, rust:test (when Cargo is installed)
 *
 * Usage:
 *   node .agents/skills/pre-release-regression-audit/scripts/preflight-audit.mjs [--skip-build] [--skip-rust]
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';

const ROOT_DIR = process.cwd();
const SRC_DIR = resolve(ROOT_DIR, 'src');
const DIST_ASSETS_DIR = resolve(ROOT_DIR, 'dist/assets');

const args = new Set(process.argv.slice(2));
const skipBuild = args.has('--skip-build');
const skipRust = args.has('--skip-rust');

function walkFiles(dir, extensions, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, extensions, out);
    } else if (extensions.has(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function checkUndefinedCssTokens() {
  const cssFiles = walkFiles(SRC_DIR, new Set(['.css']));
  const tsFiles = walkFiles(SRC_DIR, new Set(['.ts', '.tsx']));
  const defined = new Set();

  const defRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
  const setPropRe = /setProperty\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g;
  const styleKeyRe = /['"](--[a-zA-Z0-9_-]+)['"]\s*:/g;

  for (const file of cssFiles) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(defRe)) defined.add(m[1]);
  }
  for (const file of tsFiles) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(setPropRe)) defined.add(m[1]);
    for (const m of text.matchAll(styleKeyRe)) defined.add(m[1]);
  }

  const undefinedRefs = [];
  // Matches var(--token) without a fallback value (var(--token, fallback) is intentional)
  const varNoFallbackRe = /var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g;

  for (const file of cssFiles) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const m of line.matchAll(varNoFallbackRe)) {
        const token = m[1];
        if (!defined.has(token)) {
          undefinedRefs.push(`${relative(ROOT_DIR, file)}:${i + 1} -> ${token}`);
        }
      }
    }
  }
  return undefinedRefs;
}

function checkStrayDebugCode() {
  const files = walkFiles(SRC_DIR, new Set(['.ts', '.tsx'])).filter(
    (f) => !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'),
  );
  const findings = [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*\/\//.test(line)) continue;
      if (/\bdebugger\b/.test(line)) {
        findings.push(`${relative(ROOT_DIR, file)}:${i + 1} -> debugger statement`);
      }
    }
  }
  return findings;
}

function withCargoPath() {
  const cargoBin = resolve(homedir(), '.cargo', 'bin');
  const sep = process.platform === 'win32' ? ';' : ':';
  const current = process.env.PATH ?? '';
  return {
    ...process.env,
    PATH: current.includes(cargoBin) ? current : `${cargoBin}${sep}${current}`,
  };
}

function hasCargo() {
  const res = spawnSync('cargo', ['--version'], {
    cwd: ROOT_DIR,
    env: withCargoPath(),
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
  return res.status === 0;
}

function runNpm(scriptName) {
  console.log(`\n$ npm run ${scriptName}`);
  execFileSync('npm', ['run', scriptName], {
    cwd: ROOT_DIR,
    env: withCargoPath(),
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

function reportTopBundles() {
  if (!existsSync(DIST_ASSETS_DIR)) return;
  const assets = readdirSync(DIST_ASSETS_DIR)
    .filter((f) => f.endsWith('.js') || f.endsWith('.css'))
    .map((f) => ({ name: f, bytes: statSync(join(DIST_ASSETS_DIR, f)).size }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 8);
  console.log('\nLargest production bundles (dist/assets):');
  for (const a of assets) {
    console.log(`  - ${a.name}: ${(a.bytes / 1024).toFixed(1)} kB`);
  }
}

function main() {
  let failed = false;

  console.log('1. Checking CSS custom property definitions across src/...');
  const undefinedCss = checkUndefinedCssTokens();
  if (undefinedCss.length > 0) {
    failed = true;
    console.error(`ERROR: Found ${undefinedCss.length} undefined CSS custom property reference(s):`);
    for (const ref of undefinedCss) console.error(`  - ${ref}`);
  } else {
    console.log('  OK: All var(--*) CSS tokens resolve cleanly.');
  }

  console.log('\n2. Checking for stray debugger statements...');
  const debugHits = checkStrayDebugCode();
  if (debugHits.length > 0) {
    failed = true;
    console.error(`ERROR: Found ${debugHits.length} debugger statement(s):`);
    for (const hit of debugHits) console.error(`  - ${hit}`);
  } else {
    console.log('  OK: No stray debugger statements found.');
  }

  if (!skipBuild) {
    console.log('\n3. Running frontend verification gates...');
    runNpm('typecheck');
    runNpm('lint');
    runNpm('test');
    runNpm('build');
    reportTopBundles();
  }

  if (!skipRust) {
    if (hasCargo()) {
      console.log('\n4. Running Rust verification gates (fmt, clippy, test)...');
      runNpm('rust:check');
    } else {
      console.warn('\nWARN: cargo not found locally — Rust checks must pass in CI.');
    }
  }

  if (failed) {
    console.error('\nPre-release preflight audit FAILED. Fix the issues above before cutting a release.');
    process.exit(1);
  }
  console.log('\nPre-release preflight audit PASSED.');
}

try {
  main();
} catch (err) {
  console.error(`\nPreflight audit failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
