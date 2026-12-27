#!/usr/bin/env node
/**
 * Automated pre-release regression pre-flight audit for guitarist.tools.
 *
 * Checks:
 *   1. Undefined CSS custom properties (`var(--token)`) across src/ CSS files
 *   2. Stray debug statements (`debugger`) in src/
 *   3. Security static hazards (unsafe DOM/eval sinks, Rust shell invocations, Python shell=True)
 *   4. Cross-platform CI & line-ending regression guards
 *   5. Frontend quality gates: typecheck, lint, vitest, production build + chunk sizes
 *   6. Rust quality gates: rust:fmt:check, rust:clippy, rust:test (when Cargo is installed)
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

const BUNDLE_BUDGETS = [
  { label: 'App entry JS (app-*.js)', pattern: /^app-[^.]+\.js$/, maxKb: 520 },
  { label: 'Landing entry JS (main-*.js)', pattern: /^main-[^.]+\.js$/, maxKb: 120 },
  { label: 'App entry CSS (app-*.css)', pattern: /^app-[^.]+\.css$/, maxKb: 40 },
  { label: 'Landing entry CSS (main-*.css)', pattern: /^main-[^.]+\.css$/, maxKb: 80 },
];

function reportAndCheckBundles() {
  if (!existsSync(DIST_ASSETS_DIR)) return [];
  const allAssets = readdirSync(DIST_ASSETS_DIR)
    .filter((f) => f.endsWith('.js') || f.endsWith('.css'))
    .map((f) => ({ name: f, bytes: statSync(join(DIST_ASSETS_DIR, f)).size }));

  const topAssets = [...allAssets].sort((a, b) => b.bytes - a.bytes).slice(0, 8);
  console.log('\nLargest production bundles (dist/assets):');
  for (const a of topAssets) {
    console.log(`  - ${a.name}: ${(a.bytes / 1024).toFixed(1)} kB`);
  }

  const budgetErrors = [];
  console.log('\nBundle size budgets:');
  for (const budget of BUNDLE_BUDGETS) {
    const match = allAssets.find((a) => budget.pattern.test(a.name));
    if (!match) continue;
    const kb = match.bytes / 1024;
    const status = kb <= budget.maxKb ? 'OK' : 'EXCEEDED';
    console.log(`  - [${status}] ${budget.label}: ${kb.toFixed(1)} kB / ${budget.maxKb} kB`);
    if (kb > budget.maxKb) {
      budgetErrors.push(
        `${budget.label} (${match.name}) is ${kb.toFixed(1)} kB, exceeding ${budget.maxKb} kB budget`,
      );
    }
  }
  return budgetErrors;
}

function checkSecurityStaticGuards() {
  const issues = [];

  // 1. Frontend unsafe DOM/eval sinks
  const tsFiles = walkFiles(SRC_DIR, new Set(['.ts', '.tsx'])).filter(
    (f) => !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'),
  );
  const unsafeJsRe = /\b(dangerouslySetInnerHTML|document\.write\s*\(|eval\s*\(|new\s+Function\s*\()/;
  const domHtmlSinkRe = /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(/;

  for (const file of tsFiles) {
    const rel = relative(ROOT_DIR, file).replace(/\\/g, '/');
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*\/\//.test(line)) continue;
      if (unsafeJsRe.test(line)) {
        issues.push(`${rel}:${i + 1} -> unsafe JS/DOM sink`);
      }
      if (!rel.startsWith('src/landing/') && domHtmlSinkRe.test(line)) {
        issues.push(`${rel}:${i + 1} -> raw HTML DOM sink outside static landing mocks`);
      }
    }
  }

  // 2. Rust shell command invocation hazards
  const rustFiles = walkFiles(resolve(ROOT_DIR, 'src-tauri/src'), new Set(['.rs']));
  const rustShellRe = /Command::new\(\s*"(cmd|cmd\.exe|sh|bash|powershell)"\s*\)/;
  for (const file of rustFiles) {
    const rel = relative(ROOT_DIR, file).replace(/\\/g, '/');
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*\/\//.test(line)) continue;
      if (rustShellRe.test(line)) {
        issues.push(`${rel}:${i + 1} -> shell invocation in Rust Command::new (invoke binary directly instead)`);
      }
    }
  }

  // 3. Python subprocess shell=True hazards
  const pyFiles = walkFiles(resolve(ROOT_DIR, 'src-tauri/tracks-engine/app'), new Set(['.py']));
  for (const file of pyFiles) {
    const rel = relative(ROOT_DIR, file).replace(/\\/g, '/');
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*#/.test(line)) continue;
      if (/\bshell\s*=\s*True\b/.test(line)) {
        issues.push(`${rel}:${i + 1} -> subprocess shell=True in tracks-engine`);
      }
    }
  }

  // 4. External target="_blank" links missing rel="noopener" or rel="noreferrer"
  const linkFiles = [resolve(ROOT_DIR, 'index.html'), ...tsFiles].filter((f) => existsSync(f));
  const blankTagRe = /<a\b[^>]*target\s*=\s*["']_blank["'][^>]*>/gs;
  for (const file of linkFiles) {
    const rel = relative(ROOT_DIR, file).replace(/\\/g, '/');
    const content = readFileSync(file, 'utf8');
    for (const m of content.matchAll(blankTagRe)) {
      const tag = m[0];
      if (!/rel\s*=\s*["'][^"']*\b(noopener|noreferrer)\b[^"']*["']/i.test(tag)) {
        const lineNum = content.slice(0, m.index).split('\n').length;
        issues.push(`${rel}:${lineNum} -> target="_blank" anchor missing rel="noopener noreferrer"`);
      }
    }
  }

  return issues;
}

function checkCrossPlatformBuildGuards() {
  const issues = [];
  const rustfmtPath = resolve(ROOT_DIR, 'rustfmt.toml');
  const gitattributesPath = resolve(ROOT_DIR, '.gitattributes');
  const ciPath = resolve(ROOT_DIR, '.github/workflows/ci.yml');

  if (existsSync(rustfmtPath) && readFileSync(rustfmtPath, 'utf8').includes('newline_style = "Unix"')) {
    if (!existsSync(gitattributesPath)) {
      issues.push('Missing .gitattributes to enforce LF line endings on Windows checkout (breaks rustfmt --check).');
    } else {
      const attrs = readFileSync(gitattributesPath, 'utf8');
      if (!attrs.includes('eol=lf')) {
        issues.push('.gitattributes does not enforce eol=lf for Rust source files.');
      }
    }
  }

  const rustRoots = [
    resolve(ROOT_DIR, 'src-tauri/src'),
    resolve(ROOT_DIR, 'crates/rig-core/src'),
    resolve(ROOT_DIR, 'crates/rig-session/src'),
    resolve(ROOT_DIR, 'crates/rig/src'),
    resolve(ROOT_DIR, 'crates/tuner-dsp/src'),
  ];
  for (const root of rustRoots) {
    if (!existsSync(root)) continue;
    for (const file of walkFiles(root, new Set(['.rs']))) {
      if (readFileSync(file, 'utf8').includes('\r\n')) {
        issues.push(`CRLF line ending found in ${relative(ROOT_DIR, file)} (rustfmt requires Unix LF).`);
      }
    }
  }

  if (existsSync(ciPath)) {
    const ciText = readFileSync(ciPath, 'utf8');
    for (const osMarker of ['ubuntu-', 'macos-', 'windows-']) {
      if (!ciText.includes(osMarker)) {
        issues.push(`.github/workflows/ci.yml is missing ${osMarker}* runner in Rust cross-platform CI matrix.`);
      }
    }
    for (const winGuard of [
      'scripts/fetch-sidecars.mjs',
      'scripts/package-windows-portable.mjs',
      'scripts/build-runtime-pack.mjs --smoke-only',
    ]) {
      if (!ciText.includes(winGuard)) {
        issues.push(`.github/workflows/ci.yml is missing Windows release regression check (${winGuard}).`);
      }
    }
  }

  return issues;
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

  console.log('\n2b. Checking static security guards (XSS sinks, Rust shell commands, Python shell=True)...');
  const secHits = checkSecurityStaticGuards();
  if (secHits.length > 0) {
    failed = true;
    console.error(`ERROR: Found ${secHits.length} static security hazard(s):`);
    for (const hit of secHits) console.error(`  - ${hit}`);
  } else {
    console.log('  OK: No unsafe DOM/eval sinks, Rust shell invocations, or Python shell=True found.');
  }

  console.log('\n2c. Checking cross-platform CI & line-ending regression guards...');
  const ciGuards = checkCrossPlatformBuildGuards();
  if (ciGuards.length > 0) {
    failed = true;
    console.error(`ERROR: Found ${ciGuards.length} cross-platform CI guard issue(s):`);
    for (const issue of ciGuards) console.error(`  - ${issue}`);
  } else {
    console.log('  OK: .gitattributes LF enforcement, Unix Rust sources, and 3-OS CI matrix verified.');
  }

  if (!skipBuild) {
    console.log('\n3. Running frontend verification gates...');
    runNpm('typecheck');
    runNpm('lint');
    runNpm('test');
    runNpm('build');
  }

  const budgetErrors = reportAndCheckBundles();
  if (budgetErrors.length > 0) {
    failed = true;
    console.error(`ERROR: Bundle size budget regression(s):`);
    for (const err of budgetErrors) console.error(`  - ${err}`);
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
