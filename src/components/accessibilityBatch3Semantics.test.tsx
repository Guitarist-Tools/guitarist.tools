import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import type { SequenceChord } from '../domain/chordSequence';
import { I18nProvider } from '../i18n/I18nProvider';
import { PracticeContext, type PracticeContextValue } from '../state/practiceContext';
import { createInitialPracticeData } from '../state/storage';
import type { TrackJobRecord } from '../tracks/types';
import { ChordSequenceStep } from './chords/ChordSequenceStep';
import { RigBlockContextMenu } from './rig/RigBlockContextMenu';
import { QrPairScannerSheet } from './settings/QrPairScannerSheet';
import { BarContextMenu } from './tabBuilder/BarContextMenu';
import { DriveContextMenu } from './tabBuilder/DriveContextMenu';
import { TrackJobContextMenu } from './tracks/TrackJobContextMenu';

vi.mock('../landing/exercisesAudio', () => ({
  playPluck: vi.fn(),
}));

import { initBassPage } from '../landing/exercisesBass';

function wrapProviders(node: ReturnType<typeof createElement>) {
  const ctx = { data: createInitialPracticeData() } as unknown as PracticeContextValue;
  return createElement(
    PracticeContext.Provider,
    { value: ctx },
    createElement(I18nProvider, null, node),
  );
}

/**
 * Extracts direct top-level child opening tags inside the first `role="menu"` element.
 */
function extractDirectMenuChildren(html: string): string[] {
  const menuOpenMatch = /<div[^>]*role="menu"[^>]*>/i.exec(html);
  expect(menuOpenMatch, 'Expected a <div role="menu"> element').not.toBeNull();
  const start = menuOpenMatch!.index + menuOpenMatch![0].length;
  const tagRegex = /<\/?([a-zA-Z0-9-]+)([^>]*)>/g;
  tagRegex.lastIndex = start;

  const directChildren: string[] = [];
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(html)) !== null) {
    const raw = match[0];
    const tag = match[1]!.toLowerCase();
    const isClosing = raw.startsWith('</');
    const isSelfClosing = raw.endsWith('/>') || tag === 'hr' || tag === 'br' || tag === 'input';

    if (isClosing) {
      if (depth === 0) break;
      depth -= 1;
      continue;
    }

    if (depth === 0) {
      directChildren.push(raw);
    }
    if (!isSelfClosing) {
      depth += 1;
    }
  }
  return directChildren;
}

function assertValidMenuDirectChildren(html: string, label: string) {
  const children = extractDirectMenuChildren(html);
  expect(children.length, `${label}: expected menu children`).toBeGreaterThan(0);

  let buttonCount = 0;
  for (const tag of children) {
    if (tag.startsWith('<button')) {
      buttonCount += 1;
      expect(tag, `${label}: every menu button must declare static role="menuitem"`).toContain(
        'role="menuitem"',
      );
      continue;
    }
    if (tag.startsWith('<hr')) {
      continue;
    }
    expect(
      tag,
      `${label}: non-button direct child of role="menu" must be role="separator"`,
    ).toContain('role="separator"');
  }
  expect(buttonCount, `${label}: expected at least one menuitem button`).toBeGreaterThan(0);
}

describe('Batch 3 Accessibility Semantics & DOM Contracts (AUD-014..019)', () => {
  it('AUD-014: landing pages expose tabindex="-1" on their <main> skip targets', () => {
    const root = resolve(process.cwd());
    const checks: ReadonlyArray<{ file: string; mainId: string }> = [
      { file: 'index.html', mainId: 'landing-main' },
      { file: 'guitar/index.html', mainId: 'guitar-main' },
      { file: 'bass/index.html', mainId: 'bass-main' },
    ];

    for (const { file, mainId } of checks) {
      const html = readFileSync(resolve(root, file), 'utf8');
      expect(html, `${file} should link to #${mainId}`).toContain(`href="#${mainId}"`);
      expect(html, `${file} <main id="${mainId}"> should carry tabindex="-1"`).toMatch(
        new RegExp(`<main[^>]*id="${mainId}"[^>]*tabindex="-1"`),
      );
    }
  });

  it('AUD-016: exercisesBass Berklee teleprompter preserves button identity and focus on activation', () => {
    interface FakeEl {
      tagName: string;
      type?: string;
      className: string;
      textContent: string;
      innerHTML: string;
      dataset: Record<string, string>;
      attrs: Map<string, string>;
      children: FakeEl[];
      listeners: Map<string, Array<() => void>>;
      focused: boolean;
      setAttribute: (k: string, v: string) => void;
      getAttribute: (k: string) => string | null;
      addEventListener: (ev: string, fn: () => void) => void;
      click: () => void;
      focus: () => void;
      appendChild: (child: FakeEl) => FakeEl;
      replaceChildren: (...nodes: FakeEl[]) => void;
      contains: (node: unknown) => boolean;
      querySelector: (sel: string) => FakeEl | null;
      querySelectorAll: (sel: string) => FakeEl[];
    }

    let activeElement: FakeEl | null = null;
    const makeEl = (tagName: string): FakeEl => {
      const el: FakeEl = {
        tagName: tagName.toUpperCase(),
        className: '',
        textContent: '',
        innerHTML: '',
        dataset: {},
        attrs: new Map(),
        children: [],
        listeners: new Map(),
        focused: false,
        setAttribute(k, v) {
          this.attrs.set(k, v);
        },
        getAttribute(k) {
          return this.attrs.get(k) ?? null;
        },
        addEventListener(ev, fn) {
          const list = this.listeners.get(ev) ?? [];
          list.push(fn);
          this.listeners.set(ev, list);
        },
        click() {
          for (const fn of this.listeners.get('click') ?? []) fn();
        },
        focus() {
          activeElement = el;
          el.focused = true;
        },
        appendChild(child) {
          this.children.push(child);
          return child;
        },
        replaceChildren(...nodes) {
          this.children = [...nodes];
        },
        contains(node) {
          if (node === this) return true;
          return this.children.some((child) => child.contains(node));
        },
        querySelector(sel) {
          return this.querySelectorAll(sel)[0] ?? null;
        },
        querySelectorAll(sel) {
          const matches: FakeEl[] = [];
          const visit = (node: FakeEl) => {
            for (const child of node.children) {
              const isMatch =
                (sel === 'button.ex-cue-pill' &&
                  child.tagName === 'BUTTON' &&
                  child.className.split(/\s+/).includes('ex-cue-pill')) ||
                child.tagName.toLowerCase() === sel.toLowerCase();
              if (isMatch) matches.push(child);
              visit(child);
            }
          };
          visit(this);
          return matches;
        },
      };
      return el;
    };

    const teleprompterHost = makeEl('div');
    const prevDocument = globalThis.document;
    vi.stubGlobal('document', {
      get activeElement() {
        return activeElement;
      },
      getElementById: (id: string) => (id === 'bass-teleprompter' ? teleprompterHost : null),
      querySelectorAll: () => [],
      createElement: (tag: string) => makeEl(tag),
    });

    try {
      initBassPage((_k, fallback) => fallback);
      const initialButtons = teleprompterHost.querySelectorAll('button.ex-cue-pill');
      expect(initialButtons).toHaveLength(5);

      const thirdCueBtn = initialButtons[2]!;
      thirdCueBtn.focus();
      expect(activeElement).toBe(thirdCueBtn);

      thirdCueBtn.click();

      const afterButtons = teleprompterHost.querySelectorAll('button.ex-cue-pill');
      expect(afterButtons).toHaveLength(5);
      expect(afterButtons[2]).toBe(thirdCueBtn);
      expect(activeElement).toBe(thirdCueBtn);
      expect(thirdCueBtn.getAttribute('aria-pressed')).toBe('true');
      expect(afterButtons[1]!.getAttribute('aria-pressed')).toBe('false');
    } finally {
      vi.stubGlobal('document', prevDocument);
    }
  });

  it('AUD-017: all four context menus keep headers outside role="menu" and mark every menu button role="menuitem"', () => {
    const rigHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(RigBlockContextMenu, {
          menuState: {
            target: {
              kind: 'pedal',
              pedalId: 'p-1',
              label: 'Overdrive',
              enabled: true,
              position: 'pre',
              canMoveLeft: true,
              canMoveRight: true,
            },
            x: 100,
            y: 120,
            seq: 1,
          },
          onClose: () => undefined,
          onConfigure: () => undefined,
          onToggleBypass: () => undefined,
          onToggleSlot: () => undefined,
          onMovePedal: () => undefined,
          onRequestDeletePedal: () => undefined,
        }),
      ),
    );
    expect(rigHtml).toContain('Overdrive</div><div role="menu"');
    assertValidMenuDirectChildren(rigHtml, 'RigBlockContextMenu');

    const job: TrackJobRecord = {
      id: 'job-1',
      original_filename: 'riff.mp3',
      song_title: 'Neon Riff',
      artist: 'Studio',
      mode: 'fast_6stem',
      output_format: 'mp3',
      split_guitar: false,
      status: 'completed',
      progress: 100,
      stage_message: 'Ready',
      duration_seconds: 180,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      error_message: null,
      stems: [],
    };
    const trackHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(TrackJobContextMenu, {
          menuState: { job, x: 50, y: 60, seq: 1, showOpenAction: true },
          onClose: () => undefined,
          onOpenTrack: () => undefined,
          onEditMetadata: () => undefined,
          onReseparateTrack: () => undefined,
          onRevealFolder: () => undefined,
          onDeleteTrack: () => undefined,
        }),
      ),
    );
    expect(trackHtml).toContain('Neon Riff</div><div role="menu"');
    assertValidMenuDirectChildren(trackHtml, 'TrackJobContextMenu');

    const barHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(BarContextMenu, {
          menuState: { barIndex: 0, barNumber: 1, x: 20, y: 30, seq: 1 },
          canPaste: true,
          canDelete: true,
          onClose: () => undefined,
          onInsertAfter: () => undefined,
          onDuplicate: () => undefined,
          onCopy: () => undefined,
          onPasteAfter: () => undefined,
          onReplaceWithCopy: () => undefined,
          onLoopBar: () => undefined,
          onToggleRepeatStart: () => undefined,
          onToggleRepeatEnd: () => undefined,
          onCycleVolta: () => undefined,
          onEditLabel: () => undefined,
          onEditTempo: () => undefined,
          onToggleAnacrusis: () => undefined,
          onToggleFreeTime: () => undefined,
          onToggleDoubleBarline: () => undefined,
          onTrimBarOverlaps: () => undefined,
          onDelete: () => undefined,
        }),
      ),
    );
    expect(barHtml).toContain('Bar 1</div><div role="menu"');
    assertValidMenuDirectChildren(barHtml, 'BarContextMenu');

    const driveHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(DriveContextMenu, {
          menuState: {
            target: {
              kind: 'folder',
              item: { id: 'f-1', name: 'Songs', parentId: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
            },
            x: 10,
            y: 10,
            seq: 1,
          },
          onClose: () => undefined,
          onRename: () => undefined,
          onMove: () => undefined,
          onDelete: () => undefined,
        }),
      ),
    );
    assertValidMenuDirectChildren(driveHtml, 'DriveContextMenu');
  });

  it('AUD-019: ChordSequenceStep exposes dialog disclosure attrs and QrPairScannerSheet renders live region', () => {
    const chord: SequenceChord = {
      id: 'c-1',
      spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any' },
      frets: [0, 0, 0, 2, 3, null],
      overlay: null,
    };
    const chordHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(ChordSequenceStep, {
          chord,
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          accidentalStyle: 'auto',
          leftHanded: false,
          index: 0,
          active: true,
          onSelect: () => undefined,
          getAlternatives: () => [],
          onChooseShape: () => undefined,
          onFindShape: () => undefined,
        }),
      ),
    );
    expect(chordHtml).toContain('aria-haspopup="dialog"');
    expect(chordHtml).toContain('aria-expanded="false"');
    expect(chordHtml).toMatch(/aria-controls="[^"]+"/);

    const qrHtml = renderToStaticMarkup(
      wrapProviders(
        createElement(QrPairScannerSheet, {
          open: true,
          onScanned: () => undefined,
          onClose: () => undefined,
        }),
      ),
    );
    expect(qrHtml).toContain('role="status"');
    expect(qrHtml).toContain('aria-live="polite"');
  });
});
