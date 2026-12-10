#!/usr/bin/env node
/**
 * Exports all 11 TypeScript locale dictionaries from `src/i18n/locales/*.ts`
 * into JSON bundles in `crates/guitarist-core/locales/` for 100% i18n parity in Rust GPUI.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const LOCALES = ['en', 'bg', 'de', 'es', 'fr', 'hi', 'ja', 'ko', 'pt', 'ru', 'zh'];
const srcArgIdx = process.argv.indexOf('--src-dir');
const SRC_DIR =
  srcArgIdx !== -1 && process.argv[srcArgIdx + 1]
    ? resolve(process.argv[srcArgIdx + 1])
    : resolve(process.cwd(), 'src/i18n/locales');
const OUT_DIR = resolve(process.cwd(), 'crates/guitarist-core/locales');

mkdirSync(OUT_DIR, { recursive: true });

for (const code of LOCALES) {
  const tsSource = readFileSync(resolve(SRC_DIR, `${code}.ts`), 'utf8');
  // Strip TS imports, type exports, and `satisfies ...` / `as const` to evaluate the plain JS object literal.
  const jsSource = tsSource
    .replace(/^import[\s\S]*?;\s*$/gm, '')
    .replace(/^export\s+type\s+[\s\S]*?;\s*$/gm, '')
    .replace(new RegExp(`export\\s+const\\s+${code}(?:\\s*:\\s*[^=]+)?\\s*=`), 'const dict =')
    .replace(/\s+as\s+const\s*;/g, ';')
    .replace(/\s+satisfies\s+[^;]+;/g, ';');

  const sandbox = {};
  vm.runInNewContext(`${jsSource}\nthis.__dict = dict;`, sandbox);
  const dict = sandbox.__dict;
  if (!dict || typeof dict !== 'object') {
    throw new Error(`Failed to extract locale dictionary for ${code}`);
  }
  const outPath = resolve(OUT_DIR, `${code}.json`);
  writeFileSync(outPath, `${JSON.stringify(dict, null, 2)}\n`, 'utf8');
  console.log(`Synced ${code}.json (${Object.keys(dict).length} keys)`);
}
