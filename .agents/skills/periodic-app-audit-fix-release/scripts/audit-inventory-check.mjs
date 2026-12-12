#!/usr/bin/env node
/**
 * Deterministic baseline inventory extractor for periodic-app-audit-fix-release.
 * Scans routes, pages, locales, mobile/desktop targets, and existing E2E specs.
 *
 * Usage:
 *   node .agents/skills/periodic-app-audit-fix-release/scripts/audit-inventory-check.mjs [--json]
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '../../../..');

function listFiles(dirPath, predicate) {
  if (!existsSync(dirPath)) return [];
  return readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && predicate(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((entry) => relative(ROOT_DIR, resolve(dirPath, entry)).replaceAll('\\', '/'));
}

function readBalancedBraces(source, openBraceIndex) {
  let depth = 0;
  for (let i = openBraceIndex; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return { content: source.slice(openBraceIndex + 1, i), endIndex: i + 1 };
    }
  }
  return null;
}

function extractRouteTags(source) {
  const tags = [];
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf('<Route', cursor);
    if (start === -1) break;
    let i = start + 6;
    let braceDepth = 0;
    while (i < source.length) {
      const ch = source[i];
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (braceDepth === 0 && ch === '>' ) {
        tags.push(source.slice(start, i + 1));
        i += 1;
        break;
      }
      i += 1;
    }
    cursor = i;
  }
  return tags;
}

function extractRoutes(appTsxPath) {
  if (!existsSync(appTsxPath)) {
    throw new Error(`Missing route table: ${appTsxPath}`);
  }
  const source = readFileSync(appTsxPath, 'utf8');
  const routes = [];
  for (const tag of extractRouteTags(source)) {
    const pathMatch = /\bpath=(?:"([^"]+)"|\{([^}]+)\})/.exec(tag);
    const elemStart = tag.indexOf('element={');
    if (!pathMatch || elemStart === -1) continue;
    const balanced = readBalancedBraces(tag, elemStart + 'element='.length);
    if (!balanced) continue;
    routes.push({
      path: pathMatch[1] ?? `{${pathMatch[2].trim()}}`,
      element: balanced.content.replace(/\s+/g, ' ').trim(),
    });
  }
  if (routes.length === 0) {
    throw new Error(`No <Route ... /> entries matched in ${appTsxPath}`);
  }
  return routes;
}

function extractLocales(i18nDir) {
  if (!existsSync(i18nDir)) return [];
  const localesDir = resolve(i18nDir, 'locales');
  const targetDir = existsSync(localesDir) ? localesDir : i18nDir;
  return readdirSync(targetDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.test.ts') &&
        !['index.ts', 'types.ts', 'I18nProvider.tsx', 'i18n.ts'].includes(entry.name),
    )
    .map((entry) => entry.name.replace(/\.ts$/, ''))
    .sort();
}

function buildInventory() {
  const routes = extractRoutes(resolve(ROOT_DIR, 'src/App.tsx'));
  const pages = listFiles(resolve(ROOT_DIR, 'src/pages'), (f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'));
  const e2eSpecs = listFiles(resolve(ROOT_DIR, 'e2e'), (f) => f.endsWith('.spec.ts'));
  const desktopE2e = listFiles(resolve(ROOT_DIR, 'e2e-desktop'), (f) => f.endsWith('.mjs'));
  const locales = extractLocales(resolve(ROOT_DIR, 'src/i18n'));

  return {
    entryPoints: ['index.html', 'app.html'].filter((file) => existsSync(resolve(ROOT_DIR, file))),
    mobileTargets: {
      iosProject: existsSync(resolve(ROOT_DIR, 'src-tauri/gen/apple')),
      androidProject: existsSync(resolve(ROOT_DIR, 'src-tauri/gen/android')),
    },
    routes,
    pages,
    locales,
    e2eSpecs,
    desktopE2e,
  };
}

function formatMarkdown(inv) {
  const lines = [
    '# Guitarist Tools Audit Baseline Inventory',
    '',
    `- **Entry points:** ${inv.entryPoints.join(', ')}`,
    `- **Mobile Tauri projects:** iOS=${inv.mobileTargets.iosProject ? 'present' : 'missing'}, Android=${inv.mobileTargets.androidProject ? 'present' : 'missing'}`,
    `- **Routes (${inv.routes.length}):**`,
    ...inv.routes.map((r) => `  - \`${r.path}\` -> \`${r.element}\``),
    `- **Page modules (${inv.pages.length}):** ${inv.pages.map((p) => `\`${p}\``).join(', ')}`,
    `- **Locale modules (${inv.locales.length}):** ${inv.locales.join(', ') || '(inspect src/i18n)'}`,
    `- **Playwright E2E specs (${inv.e2eSpecs.length}):**`,
    ...inv.e2eSpecs.map((s) => `  - \`${s}\``),
    `- **Desktop binary E2E (${inv.desktopE2e.length}):** ${inv.desktopE2e.map((s) => `\`${s}\``).join(', ') || 'none'}`,
  ];
  return lines.join('\n');
}

function main() {
  const asJson = process.argv.includes('--json');
  const inventory = buildInventory();
  if (asJson) {
    process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${formatMarkdown(inventory)}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`audit-inventory-check failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
