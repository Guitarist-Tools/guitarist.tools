import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PEDAL_HARDWARE } from './pedalVisuals';

const SRC_DIR = resolve(process.cwd(), 'src');

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Expected 6-digit hex color, got: ${hex}`);
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: readonly [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(parseHexRgb(hexA));
  const lumB = relativeLuminance(parseHexRgb(hexB));
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

function compositeOver(fgHex: string, alpha: number, bgHex: string): string {
  const [fr, fg, fb] = parseHexRgb(fgHex);
  const [br, bg, bb] = parseHexRgb(bgHex);
  const ch = (f: number, b: number) =>
    Math.round(f * alpha + b * (1 - alpha))
      .toString(16)
      .padStart(2, '0');
  return `#${ch(fr, br)}${ch(fg, bg)}${ch(fb, bb)}`;
}

function compositeCssColor(cssColor: string, bgHex: string, opacityScale = 1): string {
  const trimmed = cssColor.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return opacityScale < 1 ? compositeOver(trimmed, opacityScale, bgHex) : trimmed;
  }
  const rgbaMatch =
    /rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)\s*[,/]\s*([0-9.%]+)\s*\)/i.exec(trimmed);
  if (!rgbaMatch) {
    throw new Error(`Unsupported color expression: ${cssColor}`);
  }
  const rawAlpha = rgbaMatch[4]!.endsWith('%')
    ? Number.parseFloat(rgbaMatch[4]!) / 100
    : Number.parseFloat(rgbaMatch[4]!);
  const toHex = (n: string) => Number(n).toString(16).padStart(2, '0');
  const fgHex = `#${toHex(rgbaMatch[1]!)}${toHex(rgbaMatch[2]!)}${toHex(rgbaMatch[3]!)}`;
  return compositeOver(fgHex, rawAlpha * opacityScale, bgHex);
}

function parseRuleDeclarations(css: string, selector: string): Record<string, string> {
  const norm = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
  const wanted = norm(selector);
  const vars: Record<string, string> = {};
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
      const sel = norm(css.slice(tokenStart, i));
      const parentForced = stack[stack.length - 1]?.forcedColors ?? false;
      stack.push({ selector: sel, start: i + 1, forcedColors: parentForced || sel.includes('forced-colors') });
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

function resolveVar(name: string, vars: Record<string, string>, seen = new Set<string>()): string {
  if (seen.has(name)) return '';
  seen.add(name);
  const raw = vars[name] ?? '';
  const m = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/.exec(raw);
  return m ? resolveVar(m[1]!, vars, seen) : raw;
}

function loadThemeSurfaceMap() {
  const primitives = readFileSync(resolve(SRC_DIR, 'styles/tokens/primitives.css'), 'utf8');
  const semantic = readFileSync(resolve(SRC_DIR, 'styles/tokens/semantic.css'), 'utf8');
  const combined = `${primitives}\n${semantic}`;
  const lightVars: Record<string, string> = {
    ...parseRuleDeclarations(primitives, ':root'),
    ...parseRuleDeclarations(semantic, ':root'),
    ...parseRuleDeclarations(semantic, ':root, [data-sample]'),
  };
  const darkVars: Record<string, string> = {
    ...lightVars,
    ...parseRuleDeclarations(combined, ":root[data-theme='dark']"),
    ...parseRuleDeclarations(combined, ":root[data-theme='dark'], [data-sample][data-scheme='dark']"),
  };

  return [
    { name: 'light', scheme: 'light' as const, vars: { ...lightVars, '--accent-primary': 'var(--accent-indigo)' } },
    { name: 'dark', scheme: 'dark' as const, vars: { ...darkVars, '--accent-primary': 'var(--accent-indigo)' } },
    {
      name: 'studio',
      scheme: 'dark' as const,
      vars: {
        ...darkVars,
        ...parseRuleDeclarations(semantic, ":root[data-preset='studio']"),
        '--accent-primary': 'var(--accent-teal-dark)',
        '--accent-on-dark': 'var(--accent-teal-dark)',
      },
    },
    {
      name: 'walnut',
      scheme: 'dark' as const,
      vars: {
        ...darkVars,
        ...parseRuleDeclarations(semantic, ":root[data-preset='walnut']"),
        '--accent-primary': 'var(--accent-copper-dark)',
        '--accent-on-dark': 'var(--accent-copper-dark)',
      },
    },
    {
      name: 'manuscript',
      scheme: 'light' as const,
      vars: {
        ...lightVars,
        ...parseRuleDeclarations(semantic, ":root[data-preset='manuscript']"),
        '--accent-primary': 'var(--accent-blue)',
        '--accent-on-dark': 'var(--accent-blue-dark)',
      },
    },
  ];
}

describe('AUD-017: StompboxPedal nameplate & RotaryKnob WCAG contrast budgets', () => {
  it('enforces >= 4.5:1 normal-text contrast on every StompboxPedal nameplate color pair', () => {
    for (const [pedalId, spec] of Object.entries(PEDAL_HARDWARE)) {
      for (const [stopName, bgHex] of [
        ['bodyBg', spec.bodyBg],
        ['bodyHi', spec.bodyHi],
      ] as const) {
        expect(
          contrastRatio(spec.inkColor, bgHex),
          `${pedalId} inkColor (${spec.inkColor}) vs ${stopName} (${bgHex})`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(spec.accentInk, bgHex),
          `${pedalId} accentInk (${spec.accentInk}) vs ${stopName} (${bgHex})`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      if (spec.chassis === 'ehx') {
        const bannerTop = compositeOver('#ffffff', 0.28, spec.bodyBg);
        const bannerBottom = compositeOver('#c81e1e', 0.08, spec.bodyBg);
        expect(contrastRatio(spec.accentInk, bannerTop), `${pedalId} ehxBanner top`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(spec.accentInk, bannerBottom), `${pedalId} ehxBanner bottom`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('wires RotaryKnob.module.css to theme-safe --knob-arc and --knob-ind tokens', () => {
    const css = readFileSync(resolve(SRC_DIR, 'components/rig/RotaryKnob.module.css'), 'utf8');
    expect(css).toMatch(/\.knobCard\s*\{[\s\S]*--knob-arc:\s*var\(--knob-accent-light,\s*var\(--knob-accent,\s*var\(--accent-primary\)\)\)/);
    expect(css).toMatch(/:global\(:root\[data-theme='dark'\]\)\s*\.knobCard\s*\{[\s\S]*--knob-arc:\s*var\(--knob-accent-dark/);
    expect(css).toMatch(/\.valueArc\s*\{[\s\S]*stroke:\s*var\(--knob-arc\)/);
    expect(css).toMatch(/\.indicator\s*\{[\s\S]*background:\s*var\(--knob-ind\)/);
  });

  it('enforces >= 3.0:1 non-text contrast for RotaryKnob valueArc and indicator across all 5 themes', () => {
    const themes = loadThemeSurfaceMap();
    const capBottom = '#17181f';
    const capTop = '#353844';
    const capHighlight = compositeOver('#ffffff', 0.18, capTop);

    for (const theme of themes) {
      const sunken = resolveVar('--surface-sunken', theme.vars);
      const trackHex = compositeCssColor(resolveVar('--border-strong', theme.vars), sunken, 0.7);

      const accentVariants =
        theme.scheme === 'dark'
          ? ['--accent-indigo-dark', '--accent-teal-dark', '--accent-copper-dark', '--accent-blue-dark']
          : ['--accent-indigo', '--accent-teal', '--accent-copper', '--accent-blue'];

      for (const accentToken of accentVariants) {
        const arc = resolveVar(accentToken, theme.vars);
        const ind = resolveVar(
          theme.scheme === 'dark' ? accentToken : `${accentToken}-dark`,
          theme.vars,
        );
        expect(contrastRatio(arc, sunken), `${theme.name} ${accentToken} valueArc vs sunken`).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio(arc, trackHex), `${theme.name} ${accentToken} valueArc vs trackArc`).toBeGreaterThanOrEqual(3.0);
        for (const capStop of [capBottom, capTop, capHighlight]) {
          expect(contrastRatio(ind, capStop), `${theme.name} ${accentToken} indicator vs ${capStop}`).toBeGreaterThanOrEqual(3.0);
        }
      }

      for (const [pedalId, spec] of Object.entries(PEDAL_HARDWARE)) {
        const arcColor = theme.scheme === 'dark' ? spec.knobAccentDark : spec.knobAccentLight;
        expect(contrastRatio(arcColor, sunken), `${theme.name} ${pedalId} valueArc vs sunken`).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio(arcColor, trackHex), `${theme.name} ${pedalId} valueArc vs trackArc`).toBeGreaterThanOrEqual(3.0);
        for (const capStop of [capBottom, capTop, capHighlight]) {
          expect(contrastRatio(spec.knobAccentDark, capStop), `${theme.name} ${pedalId} indicator vs ${capStop}`).toBeGreaterThanOrEqual(3.0);
        }
      }
    }
  });
});
