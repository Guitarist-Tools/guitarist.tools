#!/usr/bin/env node
/**
 * Deterministic UI & UX Layout Consistency static auditor for guitarist.tools.
 *
 * Usage:
 *   node .agents/skills/ui-ux-layout-consistency/scripts/audit-ui-layout.mjs [files...]
 *   node .agents/skills/ui-ux-layout-consistency/scripts/audit-ui-layout.mjs --all
 *
 * When invoked with no file arguments, inspects git-modified and untracked
 * `.tsx` and `.module.css` files under `src/components/` and `src/pages/`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const STYLES_DIR = join(ROOT, 'src', 'styles');
const UI_DIRS = [join(ROOT, 'src', 'components'), join(ROOT, 'src', 'pages')];

function walkFiles(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

function collectGlobalCssTokens() {
  const tokens = new Set();
  const cssFiles = walkFiles(STYLES_DIR, (p) => p.endsWith('.css'));
  const defRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
  for (const file of cssFiles) {
    const text = readFileSync(file, 'utf8');
    let m;
    while ((m = defRe.exec(text)) !== null) {
      tokens.add(m[1]);
    }
  }
  return tokens;
}

function getLineNumber(text, index) {
  return text.slice(0, index).split('\n').length;
}

function stripCssComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

/**
 * Strips JS/TS line (`//`) and block (`/* ... *\/`) comments while preserving
 * string/template literals and exact line numbers.
 */
function stripJsCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i + 1 < source.length) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Scans comment-stripped TSX source for opening JSX tags matching `tagNames`,
 * tracking `{...}` nesting depth and string literals so `>` inside arrow
 * functions (`onChange={(e) => ...}`) never terminates tag matching early.
 */
function extractJsxOpeningTags(cleanedSource, tagNames) {
  const tags = [];
  const startRe = new RegExp(`<(${tagNames.join('|')})(?=[\\s/>])`, 'g');
  let m;
  while ((m = startRe.exec(cleanedSource)) !== null) {
    const tagName = m[1];
    const startIdx = m.index;
    let i = startIdx + m[0].length;
    let braceDepth = 0;
    let quote = null;

    while (i < cleanedSource.length) {
      const ch = cleanedSource[i];
      if (quote) {
        if (ch === '\\' && i + 1 < cleanedSource.length) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}' && braceDepth > 0) {
        braceDepth -= 1;
      } else if (ch === '>' && braceDepth === 0) {
        tags.push({
          tagName,
          startIdx,
          raw: cleanedSource.slice(startIdx, i + 1),
        });
        break;
      }
      i += 1;
    }
  }
  return tags;
}

function auditCssModule(filePath, globalTokens) {
  const errors = [];
  const warnings = [];
  const raw = readFileSync(filePath, 'utf8');
  const cleaned = stripCssComments(raw);
  const rel = relative(ROOT, filePath);

  // 1. Require @layer components wrapper for predictable cascade ordering
  if (!/@layer\s+components\b/.test(cleaned)) {
    warnings.push(`${rel}:1 — missing-layer — Wrap CSS module rules in \`@layer components { ... }\` to match src/styles/layers.css.`);
  }

  // 2. Collect locally defined custom properties
  const localTokens = new Set();
  const localDefRe = /(--[a-zA-Z0-9_-]+)\s*:/g;
  let m;
  while ((m = localDefRe.exec(cleaned)) !== null) {
    localTokens.add(m[1]);
  }

  // 3. Check undefined var(--token) references (without fallback value)
  const varRe = /var\(\s*(--[a-zA-Z0-9_-]+)\s*(,|\))/g;
  while ((m = varRe.exec(cleaned)) !== null) {
    const token = m[1];
    const hasFallback = m[2] === ',';
    if (!hasFallback && !globalTokens.has(token) && !localTokens.has(token)) {
      const line = getLineNumber(cleaned, m.index);
      errors.push(`${rel}:${line} — undefined-token — CSS variable \`${token}\` is not defined in src/styles/ or this file (and has no fallback).`);
    }
  }

  // 4. Ban combined WebKit + Firefox range pseudo-selectors (browsers silently drop the rule)
  const combinedSliderRe = /::-webkit-slider-[^{]*,[^}]*::-moz-range-|::-moz-range-[^{]*,[^}]*::-webkit-slider-/g;
  while ((m = combinedSliderRe.exec(cleaned)) !== null) {
    const line = getLineNumber(cleaned, m.index);
    errors.push(`${rel}:${line} — combined-slider-pseudo — Split \`::-webkit-slider-*\` and \`::-moz-range-*\` into separate rule blocks.`);
  }

  // 5. Ban `100vw` overflow hazards
  const vwRe = /\b100vw\b/g;
  while ((m = vwRe.exec(cleaned)) !== null) {
    const line = getLineNumber(cleaned, m.index);
    errors.push(`${rel}:${line} — viewport-width-100vw — Replace \`100vw\` with \`100%\`, \`100dvw\`, or \`100vi\` to prevent scrollbar overflow.`);
  }

  // 6. Flag CSS `order:` reordering (breaks DOM-to-visual keyboard focus order unless explicitly justified)
  const rawLines = raw.split(/\r?\n/);
  const cleanedLines = cleaned.split(/\r?\n/);
  for (let i = 0; i < cleanedLines.length; i += 1) {
    if (/(?:^|[;{])\s*order\s*:\s*[^;]+;/.test(cleanedLines[i])) {
      const rawLine = rawLines[i] ?? '';
      const prevRawLine = i > 0 ? (rawLines[i - 1] ?? '') : '';
      if (!/layout-order-ok/i.test(rawLine) && !/layout-order-ok/i.test(prevRawLine)) {
        errors.push(`${rel}:${i + 1} — css-order-reorder — Avoid CSS \`order\` on interactive layouts (breaks WCAG 2.4.3 tab order). Fix DOM/grid order or annotate decorative-only uses with \`/* layout-order-ok: reason */\`.`);
      }
    }
  }

  return { errors, warnings };
}

function auditTsxComponent(filePath) {
  const errors = [];
  const warnings = [];
  if (/\.test\.tsx?$/.test(filePath)) {
    return { errors, warnings };
  }

  const raw = readFileSync(filePath, 'utf8');
  const cleaned = stripJsCommentsPreserveLines(raw);
  const rel = relative(ROOT, filePath);
  const tags = extractJsxOpeningTags(cleaned, ['button', 'input', 'div', 'span']);

  for (const tag of tags) {
    const line = getLineNumber(cleaned, tag.startIdx);

    if (tag.tagName === 'button') {
      if (/\bstyle=\{\{[^}]*(?:cursor\s*:|fontFamily\s*:)/s.test(tag.raw)) {
        errors.push(`${rel}:${line} — inline-button-chrome — Move inline button styling (\`cursor\`/\`fontFamily\`) into a dedicated CSS module class.`);
      }
      continue;
    }

    if (tag.tagName === 'input' && /\btype=["']range["']/.test(tag.raw)) {
      if (!/\baria-valuetext=/.test(tag.raw)) {
        warnings.push(`${rel}:${line} — range-missing-valuetext — Add \`aria-valuetext\` on \`<input type="range">\` so assistive tech announces formatted units.`);
      }
      if (!/\bid=/.test(tag.raw) && !/\baria-label=/.test(tag.raw) && !/\baria-labelledby=/.test(tag.raw)) {
        errors.push(`${rel}:${line} — range-unlabeled — Range input must have an explicit \`id\` (for \`<label htmlFor>\`), \`aria-label\`, or \`aria-labelledby\`.`);
      }
      continue;
    }

    if ((tag.tagName === 'div' || tag.tagName === 'span') && /\bonClick=\{/.test(tag.raw)) {
      const hasRole = /\brole=/.test(tag.raw);
      const hasPresentation = /\brole=["'](presentation|none)["']/.test(tag.raw);
      const hasAriaHidden = /\baria-hidden=["']?true["']?/.test(tag.raw);
      if (!hasRole && !hasPresentation && !hasAriaHidden) {
        warnings.push(`${rel}:${line} — non-semantic-click — \`<${tag.tagName} onClick=...>\` lacks an interactive role; prefer a native \`<button type="button">\`.`);
      }
    }
  }

  return { errors, warnings };
}

function resolveTargets(args) {
  if (args.includes('--all')) {
    const files = [];
    for (const dir of UI_DIRS) {
      walkFiles(dir, (p) => p.endsWith('.module.css') || (p.endsWith('.tsx') && !p.endsWith('.test.tsx')), files);
    }
    return files;
  }

  const explicit = args.filter((a) => !a.startsWith('-'));
  if (explicit.length > 0) {
    const out = [];
    for (const item of explicit) {
      const abs = resolve(ROOT, item);
      if (!existsSync(abs)) {
        console.error(`Target not found: ${item}`);
        process.exit(2);
      }
      if (statSync(abs).isDirectory()) {
        walkFiles(abs, (p) => p.endsWith('.module.css') || (p.endsWith('.tsx') && !p.endsWith('.test.tsx')), out);
      } else {
        out.push(abs);
      }
    }
    return out;
  }

  // Default: inspect git-modified + all untracked UI files in src/components and src/pages
  const statusOut = execFileSync(
    'git',
    ['status', '--porcelain', '-uall', '--', 'src/components', 'src/pages'],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true },
  );
  const files = [];
  for (const line of statusOut.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const rawPath = line.slice(3).trim().replace(/^"|"$/g, '');
    const finalPath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop() : rawPath;
    if (!finalPath) continue;
    const abs = resolve(ROOT, finalPath);
    if (
      existsSync(abs) &&
      statSync(abs).isFile() &&
      (abs.endsWith('.module.css') || (abs.endsWith('.tsx') && !abs.endsWith('.test.tsx')))
    ) {
      files.push(abs);
    }
  }
  return files;
}

function main() {
  const args = process.argv.slice(2);
  const targets = resolveTargets(args);
  if (targets.length === 0) {
    console.log('PASS: No modified UI files (.tsx / .module.css) under src/components or src/pages to audit.');
    process.exit(0);
  }

  const globalTokens = collectGlobalCssTokens();
  const allErrors = [];
  const allWarnings = [];

  for (const file of targets) {
    const ext = extname(file);
    if (file.endsWith('.module.css')) {
      const { errors, warnings } = auditCssModule(file, globalTokens);
      allErrors.push(...errors);
      allWarnings.push(...warnings);
    } else if (ext === '.tsx') {
      const { errors, warnings } = auditTsxComponent(file);
      allErrors.push(...errors);
      allWarnings.push(...warnings);
    }
  }

  if (allWarnings.length > 0) {
    console.log(`ADVISORIES (${allWarnings.length}):`);
    for (const w of allWarnings) console.log(`  WARN  ${w}`);
  }

  if (allErrors.length > 0) {
    console.error(`FAIL: ${allErrors.length} blocking UI/layout consistency error(s) across ${targets.length} file(s):`);
    for (const e of allErrors) console.error(`  ERROR ${e}`);
    process.exit(1);
  }

  console.log(`PASS: Audited ${targets.length} UI file(s) with 0 blocking layout/consistency errors.`);
  process.exit(0);
}

main();
