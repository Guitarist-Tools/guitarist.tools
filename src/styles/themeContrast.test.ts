import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = resolve(process.cwd());
const SRC_DIR = resolve(ROOT_DIR, 'src');

function collectFiles(dir: string, suffix: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, suffix, out);
    } else if (entry.name.endsWith(suffix)) {
      out.push(full);
    }
  }
  return out;
}

function normalizeSelector(selector: string): string {
  return selector.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
}

function parseRuleDeclarations(css: string, targetSelector: string): Record<string, string> {
  const vars: Record<string, string> = {};
  const wanted = normalizeSelector(targetSelector);
  const stack: Array<{ selector: string; start: number; forcedColors: boolean }> = [];
  let tokenStart = 0;

  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    if (ch === '{') {
      const selector = normalizeSelector(css.slice(tokenStart, i));
      const parentForced = stack[stack.length - 1]?.forcedColors ?? false;
      stack.push({
        selector,
        start: i + 1,
        forcedColors: parentForced || selector.includes('forced-colors'),
      });
      tokenStart = i + 1;
    } else if (ch === '}') {
      const frame = stack.pop();
      if (frame && !frame.forcedColors && frame.selector === wanted) {
        const body = css.slice(frame.start, i);
        for (const match of body.matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g)) {
          vars[match[1]!] = match[2]!.trim();
        }
      }
      tokenStart = i + 1;
    } else if (ch === ';') {
      if (stack.length === 0 || stack[stack.length - 1]!.selector.startsWith('@')) {
        tokenStart = i + 1;
      }
    }
  }

  return vars;
}

function resolveVarValue(
  name: string,
  tokens: Record<string, string>,
  seen = new Set<string>(),
): string {
  if (seen.has(name)) return '';
  seen.add(name);
  const raw = tokens[name] ?? '';
  const varMatch = /^var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(raw);
  if (!varMatch) return raw;
  const target = resolveVarValue(varMatch[1]!, tokens, seen);
  return target || (varMatch[2]?.trim() ?? '');
}

function parseHexColor(color: string): [number, number, number] {
  const cleaned = color.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    throw new Error(`Expected 6-digit hex color, received: ${color}`);
  }
  return [
    parseInt(cleaned.slice(0, 2), 16),
    parseInt(cleaned.slice(2, 4), 16),
    parseInt(cleaned.slice(4, 6), 16),
  ];
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(parseHexColor(hexA));
  const lumB = relativeLuminance(parseHexColor(hexB));
  const bright = Math.max(lumA, lumB);
  const dark = Math.min(lumA, lumB);
  return (bright + 0.05) / (dark + 0.05);
}

interface ThemeTokenMap {
  readonly name: string;
  readonly tokens: Record<string, string>;
}

function loadThemeTokenMaps(): ThemeTokenMap[] {
  const primitives = readFileSync(resolve(SRC_DIR, 'styles/tokens/primitives.css'), 'utf8');
  const semantic = readFileSync(resolve(SRC_DIR, 'styles/tokens/semantic.css'), 'utf8');
  const components = readFileSync(resolve(SRC_DIR, 'styles/tokens/components.css'), 'utf8');

  const combined = `${primitives}\n${semantic}\n${components}`;
  const baseLight: Record<string, string> = {
    ...parseRuleDeclarations(primitives, ':root'),
    ...parseRuleDeclarations(semantic, ':root'),
    ...parseRuleDeclarations(semantic, ':root, [data-sample]'),
    ...parseRuleDeclarations(components, ':root'),
    ...parseRuleDeclarations(components, ':root, [data-sample]'),
    '--theme-canvas': '#fafafa',
  };

  const darkOverrides = {
    ...parseRuleDeclarations(combined, ":root[data-theme='dark']"),
    ...parseRuleDeclarations(combined, ":root[data-theme='dark'], [data-sample][data-scheme='dark']"),
    ...parseRuleDeclarations(
      components,
      ":root[data-theme='dark'], [data-sample]:where([data-scheme='dark'])",
    ),
  };

  const darkBase: Record<string, string> = {
    ...baseLight,
    ...darkOverrides,
    '--theme-canvas': '#09090b',
  };

  const buildPreset = (
    name: string,
    parent: Record<string, string>,
    presetSelector: string,
    sampleSelector: string,
    accentToken: string,
    canvas: string,
  ): ThemeTokenMap => ({
    name,
    tokens: {
      ...parent,
      ...parseRuleDeclarations(semantic, presetSelector),
      ...parseRuleDeclarations(components, sampleSelector),
      '--accent-primary': `var(${accentToken})`,
      '--theme-canvas': canvas,
    },
  });

  return [
    { name: 'light', tokens: baseLight },
    { name: 'dark', tokens: darkBase },
    buildPreset(
      'studio',
      darkBase,
      ":root[data-preset='studio']",
      ":root[data-preset='studio'], [data-sample='studio']",
      '--accent-teal-dark',
      '#22282c',
    ),
    buildPreset(
      'walnut',
      darkBase,
      ":root[data-preset='walnut']",
      ":root[data-preset='walnut'], [data-sample='walnut']",
      '--accent-copper-dark',
      '#2b211d',
    ),
    buildPreset(
      'manuscript',
      baseLight,
      ":root[data-preset='manuscript']",
      ":root[data-preset='manuscript'], [data-sample='manuscript']",
      '--accent-blue',
      '#e9e4d5',
    ),
  ];
}

describe('CSS theme architecture & WCAG contrast budgets', () => {
  it('contains zero light-dark() calls in src stylesheets', () => {
    const cssFiles = collectFiles(SRC_DIR, '.css').filter((f) => extname(f) === '.css');
    const offenders = cssFiles
      .filter((f) => readFileSync(f, 'utf8').includes('light-dark('))
      .map((f) => f.replace(`${ROOT_DIR}/`, ''));
    expect(offenders).toEqual([]);
  });

  it('wraps every CSS module in @layer components', () => {
    const moduleFiles = collectFiles(SRC_DIR, '.module.css');
    const unlayered = moduleFiles
      .filter((f) => !/@layer\s+components\s*\{/.test(readFileSync(f, 'utf8')))
      .map((f) => f.replace(`${ROOT_DIR}/`, ''));
    expect(unlayered).toEqual([]);
  });

  it('meets non-text contrast (>= 3:1) and status text contrast (>= 4.5:1) across all 5 themes', () => {
    const themes = loadThemeTokenMaps();
    for (const { name, tokens } of themes) {
      const panel = resolveVarValue('--surface-panel', tokens);
      const elevated = resolveVarValue('--surface-elevated', tokens);
      const sunken = resolveVarValue('--surface-sunken', tokens);
      const raised = resolveVarValue('--surface-raised', tokens);
      const controlBorder = resolveVarValue('--control-border', tokens);

      for (const [surfaceName, surfaceHex] of [
        ['panel', panel],
        ['elevated', elevated],
        ['sunken', sunken],
        ['raised', raised],
      ] as const) {
        expect(
          contrastRatio(controlBorder, surfaceHex),
          `${name} --control-border (${controlBorder}) vs --surface-${surfaceName} (${surfaceHex})`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const switchTrackBg = resolveVarValue('--switch-track-bg', tokens);
      const switchTrackBorder = resolveVarValue('--switch-track-border', tokens);
      const switchThumbBg = resolveVarValue('--switch-thumb-bg', tokens);
      const accentPrimary = resolveVarValue('--accent-primary', tokens);
      const accentContrast = resolveVarValue('--accent-contrast', tokens);

      const trackBoundaryContrast = Math.max(
        contrastRatio(switchTrackBg, panel),
        contrastRatio(switchTrackBorder, panel),
      );
      expect(trackBoundaryContrast, `${name} unchecked switch visibility`).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(switchThumbBg, switchTrackBg), `${name} unchecked thumb vs track`).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(accentPrimary, panel), `${name} checked switch track vs panel`).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(accentContrast, accentPrimary), `${name} checked switch thumb vs track`).toBeGreaterThanOrEqual(4.5);

      const wire = resolveVarValue('--fretboard-wire', tokens);
      const wood = resolveVarValue('--fretboard-wood', tokens);
      const scaleBg = resolveVarValue('--fretboard-scale-bg', tokens);
      expect(contrastRatio(wire, wood), `${name} --fretboard-wire on wood`).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(wire, scaleBg), `${name} --fretboard-wire on scale-bg`).toBeGreaterThanOrEqual(3.0);

      const statusDanger = resolveVarValue('--status-danger', tokens);
      const statusWarning = resolveVarValue('--status-warning', tokens);
      const statusSuccess = resolveVarValue('--status-success', tokens);
      const statusSuccessContrast = resolveVarValue('--status-success-contrast', tokens);
      expect(contrastRatio(statusDanger, panel), `${name} --status-danger vs panel`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(statusWarning, panel), `${name} --status-warning vs panel`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(statusSuccess, panel), `${name} --status-success vs panel`).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(statusSuccessContrast, statusSuccess),
        `${name} --status-success-contrast vs --status-success`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('meets AA text contrast on dark pedal & rig rail labels (.bossTread & .gmr-rail-flow)', () => {
    const pedalCss = readFileSync(resolve(SRC_DIR, 'components/rig/PedalHardware.module.css'), 'utf8');
    const landingMocksCss = readFileSync(resolve(SRC_DIR, 'landing/landingMocks.css'), 'utf8');

    const bossMatch = /\.bossTread\s*\{[^}]*color:\s*(#[0-9a-fA-F]{6})\s*;/.exec(pedalCss);
    const railMatch = /\.gmr-rail-flow\s*\{[^}]*color:\s*(#[0-9a-fA-F]{6})\s*;/.exec(landingMocksCss);

    expect(bossMatch?.[1]).toBeTruthy();
    expect(railMatch?.[1]).toBeTruthy();
    expect(contrastRatio(bossMatch![1]!, '#1b1b20')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(railMatch![1]!, '#16171b')).toBeGreaterThanOrEqual(4.5);
  });

  it('never paints track linear-gradients directly on range <input> host boxes (prevents 44px coarse-pointer capsules)', () => {
    const cssFiles = collectFiles(SRC_DIR, '.css');
    const offenders: string[] = [];
    const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
    const rangeHostRe =
      /(?:input\[type=['"]?range['"]?\]|\.(?:gms-slider|studioSlider|knobRange|speedSlider|volumeSlider|mobileFullSlider|slimRange|rangeSlider|gainSlider|sheetSlider)(?![a-zA-Z0-9_-]))/;

    // Self-check regex against synthetic positive and negative selectors
    expect(rangeHostRe.test("input[type='range']")).toBe(true);
    expect(rangeHostRe.test(".monitorGainRow input[type='range']:hover")).toBe(true);
    expect(rangeHostRe.test('.gms-slider')).toBe(true);
    expect(rangeHostRe.test('.gms-slider-pill')).toBe(false);

    for (const file of cssFiles) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const match of css.matchAll(ruleRe)) {
        const selectorParts = match[1]!.split(',').map((part) => part.trim());
        const body = match[2]!;
        const targetsRangeHost = selectorParts.some(
          (part) => !part.includes('::') && rangeHostRe.test(part),
        );
        if (targetsRangeHost && /background(?:-image)?\s*:[^;]*linear-gradient\s*\(/.test(body)) {
          offenders.push(`${file.replace(`${ROOT_DIR}/`, '')}: ${match[1]!.trim()}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
