#!/usr/bin/env node
/**
 * Deterministic coverage audit for interactive exercises -> telemetry -> Statistics -> accessibility.
 * Usage: node .agents/skills/exercise-telemetry-statistics/scripts/audit-exercise-coverage.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function resolveRepoRoot() {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, 'src/domain/exercisesCatalog.ts'))) {
    return cwd;
  }
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(scriptDir, '../../../..');
}

const ROOT = resolveRepoRoot();

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function isProdTsx(rel) {
  return rel.endsWith('.tsx') && !rel.endsWith('.test.tsx') && !rel.endsWith('.spec.tsx');
}

function walkFiles(dirRel, predicate, acc = []) {
  const fullDir = path.join(ROOT, dirRel);
  if (!fs.existsSync(fullDir)) return acc;
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    const childRel = path.posix.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      walkFiles(childRel, predicate, acc);
    } else if (predicate(childRel)) {
      acc.push(childRel);
    }
  }
  return acc;
}

/**
 * Quote- and brace-aware scanner for `<svg ...>...</svg>` blocks in JSX/TSX so `>` / `=>`
 * inside prop expressions never prematurely terminate the opening tag.
 */
function extractSvgBlocks(src) {
  const blocks = [];
  let idx = 0;
  while (idx < src.length) {
    const start = src.indexOf('<svg', idx);
    if (start === -1) break;
    const afterTag = src[start + 4] ?? '';
    if (afterTag && !/[\s/>]/.test(afterTag)) {
      idx = start + 4;
      continue;
    }

    let pos = start + 4;
    let braceDepth = 0;
    let quote = null;
    let openEnd = -1;
    while (pos < src.length) {
      const ch = src[pos];
      if (quote) {
        if (ch === '\\') {
          pos += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}' && braceDepth > 0) {
        braceDepth -= 1;
      } else if (ch === '>' && braceDepth === 0) {
        openEnd = pos;
        break;
      }
      pos += 1;
    }
    if (openEnd === -1) break;

    // Skip self-closing `<svg ... />`
    if (src[openEnd - 1] === '/') {
      idx = openEnd + 1;
      continue;
    }

    const closeIdx = src.indexOf('</svg>', openEnd + 1);
    if (closeIdx === -1) break;
    blocks.push({
      openAttrs: src.slice(start + 4, openEnd),
      body: src.slice(openEnd + 1, closeIdx),
    });
    idx = closeIdx + 6;
  }
  return blocks;
}

const errors = [];

// 1. Parse canonical ExerciseTabId list from INTERACTIVE_EXERCISES
const catalogSrc = readText('src/domain/exercisesCatalog.ts');
const interactiveBlockMatch = catalogSrc.match(
  /export const INTERACTIVE_EXERCISES[\s\S]*?=\s*\[([\s\S]*?)\];/,
);
if (!interactiveBlockMatch) {
  console.error('ERROR: Could not locate INTERACTIVE_EXERCISES in src/domain/exercisesCatalog.ts');
  process.exit(1);
}

const exerciseIds = [...interactiveBlockMatch[1].matchAll(/\bid:\s*['"]([a-z0-9-]+)['"]/g)].map(
  (m) => m[1],
);
if (exerciseIds.length === 0) {
  console.error('ERROR: No exercise IDs found in INTERACTIVE_EXERCISES.');
  process.exit(1);
}

// 2. Verify every exercise ID is registered in ExercisesPage & statsLabels
const exercisesPageSrc = readText('src/pages/ExercisesPage.tsx');
const statsLabelsSrc = readText('src/components/statistics/statsLabels.ts');

for (const id of exerciseIds) {
  const keyPattern = new RegExp(`(?:['"]${id}['"]|\\b${id}\\b)\\s*:`);
  if (!keyPattern.test(exercisesPageSrc)) {
    errors.push(`Missing exercise registration for '${id}' in src/pages/ExercisesPage.tsx`);
  }
  if (!keyPattern.test(statsLabelsSrc)) {
    errors.push(
      `Missing Statistics tab label mapping for '${id}' in src/components/statistics/statsLabels.ts`,
    );
  }
}

// 3. Scan exercise components across src/components/ for usePracticeActivityTracker, exerciseType coverage, and onSessionReset
const componentFiles = walkFiles('src/components', isProdTsx);
const trackedExerciseIds = new Set();
const trackerComponents = [];

for (const rel of componentFiles) {
  const src = readText(rel);
  if (!src.includes('usePracticeActivityTracker(') || !/source:\s*['"]exercise['"]/.test(src)) {
    continue;
  }
  trackerComponents.push(rel);

  for (const id of exerciseIds) {
    const typeOrItemPattern = new RegExp(
      `(?:exerciseType:\\s*[^\\n;]*['"]${id}['"]|exercise:${id}(?:[:'"\\\`$]))`,
    );
    if (typeOrItemPattern.test(src)) {
      trackedExerciseIds.add(id);
    }
  }

  if (!src.includes('onSessionReset')) {
    errors.push(
      `${rel}: calls usePracticeActivityTracker without onSessionReset (risk of leaking or prematurely wiping telemetry on session switches)`,
    );
  }
}

for (const id of exerciseIds) {
  if (!trackedExerciseIds.has(id)) {
    errors.push(
      `Exercise '${id}' is not wired to usePracticeActivityTracker (via exerciseType or itemId) in any exercise component`,
    );
  }
}

// 4. Verify no Statistics interactive SVG uses role="img" with focusable/interactive descendants
const statsComponentFiles = walkFiles('src/components/statistics', isProdTsx);
const IMG_ROLE_RE = /\brole=(?:"img"|'img'|\{\s*['"]img['"]\s*\})/;
const INTERACTIVE_DESCENDANT_RE =
  /\btabIndex=\{\s*(?:0\b|[^}]*\?\s*0\b)|<(?:button|a)\b/;

for (const rel of statsComponentFiles) {
  const src = readText(rel);
  for (const { openAttrs, body } of extractSvgBlocks(src)) {
    if (IMG_ROLE_RE.test(openAttrs) && INTERACTIVE_DESCENDANT_RE.test(body)) {
      errors.push(
        `${rel}: interactive <svg> uses role="img" with focusable descendants (causes WCAG nested-interactive violation; use role="group")`,
      );
    }
  }
}

if (errors.length > 0) {
  console.error('Exercise Telemetry & Statistics Coverage Audit FAILED:\n');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `Exercise Telemetry & Statistics Coverage Audit PASSED (${exerciseIds.length} exercises across ${trackerComponents.length} tracker components, ${statsComponentFiles.length} Statistics components checked).`,
);
