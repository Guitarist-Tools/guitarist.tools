import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromSequence, makeMetronome, newStudy, type Study } from '../../domain/studies';
import { startSequence } from '../../domain/chordSequenceDraft';
import { prepareVariations } from '../../domain/studyVariations';
import { VariationControls } from './VariationControls';
import { newBlankStudy } from '../../domain/studyModules';
import { blankTab } from '../../domain/studyTab';
import { createInitialPracticeData } from '../../state/storage';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const runtime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetRuntime() {
  for (const eff of runtime.effects) eff.cleanup?.();
  runtime.slots = [];
  runtime.index = 0;
  runtime.effects = [];
  runtime.effectIndex = 0;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useContext: () => null,
    useImperativeHandle: <T,>(ref: { current: T } | undefined, init: () => T) => {
      if (ref) ref.current = init();
    },
    useEffectEvent: <T,>(fn: T) => fn,
    useId: () => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) runtime.slots[idx] = `:r${idx}:`;
      return runtime.slots[idx] as string;
    },
    useRef: <T,>(init: T) => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) runtime.slots[idx] = { current: init };
      return runtime.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) {
        runtime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = runtime.slots[idx] as T;
        runtime.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [runtime.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(fn: () => T, deps: readonly unknown[]) => {
      const idx = runtime.index++;
      const prev = runtime.slots[idx] as { val: T; deps: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        runtime.slots[idx] = { val: fn(), deps };
      }
      return (runtime.slots[idx] as { val: T }).val;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) => {
      const idx = runtime.index++;
      const prev = runtime.slots[idx] as { fn: T; deps: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        runtime.slots[idx] = { fn, deps };
      }
      return (runtime.slots[idx] as { fn: T }).fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = runtime.effectIndex++;
      const prev = runtime.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        runtime.effects[idx] = { deps, fn, cleanup: undefined };
      }
    },
    useLayoutEffect: () => undefined,
  };
});

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

const saveChordSequence = vi.hoisted(() => vi.fn());
vi.mock('../../state/store', () => ({
  usePractice: () => ({ data: createInitialPracticeData(), saveChordSequence }),
}));

vi.mock('../../hooks/usePracticeActivityTracker', () => ({
  usePracticeActivityTracker: () => undefined,
}));

vi.mock('../../hooks/useHarmonicAnalysis', () => ({
  useHarmonicAnalysis: () => ({
    summary: null,
    read: () => undefined,
    reset: () => undefined,
    chord: () => undefined,
    stop: () => undefined,
    error: null,
    isListening: false,
  }),
}));

vi.mock('../../audio/studyPlayer', () => ({
  playStudy: vi.fn(() => vi.fn()),
}));

import { StudyPlayer } from './StudyPlayer';
import { StudyTempo } from './StudyTempo';

function renderTree(study: Study, extraProps?: Record<string, unknown>): ReactElement<Record<string, unknown>> {
  runtime.index = 0;
  runtime.effectIndex = 0;
  // The keyed transport owns the range controls. This shallow renderer needs to enter it explicitly.
  const player = StudyPlayer({ study, ...extraProps }) as ReactElement<{ study: Study }>;
  const renderTransport = player.type as (props: typeof player.props) => ReactElement<Record<string, unknown>>;
  return renderTransport(player.props);
}

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) return el;
  return el.props?.children !== undefined ? findElement(el.props.children as ReactNode, predicate) : null;
}

function makeTabbedStudy(barCount: number): Study {
  const study = newStudy('guitar', 'study-bar-test');
  study.views = ['tab'];
  study.meters = Array.from({ length: barCount }, () => study.meters[0]!);
  study.tab = blankTab(study, 'Multi-bar');
  return study;
}

class FakeHTMLElement {
  tagName: string;
  type: string;
  isContentEditable = false;
  dialogAncestor: FakeHTMLElement | null;
  containedNodes: Set<FakeHTMLElement>;
  constructor(tagName: string, type = '', dialogAncestor: FakeHTMLElement | null = null) {
    this.tagName = tagName;
    this.type = type;
    this.dialogAncestor = dialogAncestor;
    this.containedNodes = new Set([this]);
  }
  closest(selector: string): FakeHTMLElement | null {
    if (selector !== 'dialog') return null;
    return this.tagName === 'DIALOG' ? this : this.dialogAncestor;
  }
  contains(node: unknown): boolean {
    return node instanceof FakeHTMLElement && this.containedNodes.has(node);
  }
}

describe('StudyPlayer BarNumber, Escape, and focus restoration', () => {
  const originalHTMLElement = globalThis.HTMLElement;
  const originalElement = globalThis.Element;

  beforeEach(() => {
    resetRuntime();
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = FakeHTMLElement;
    (globalThis as unknown as { Element: unknown }).Element = FakeHTMLElement;
  });

  afterEach(() => {
    resetRuntime();
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = originalHTMLElement;
    (globalThis as unknown as { Element: unknown }).Element = originalElement;
  });

  it('commits multi-digit BarNumber drafts only on Enter/blur and avoids unintentional range on out-of-range blur', () => {
    const study = makeTabbedStudy(163);
    const tree = renderTree(study);

    // Find the From BarNumber element (function component with label containing markers.from)
    const fromBarEl = findElement(
      tree,
      el => typeof el.type === 'function' && String(el.props.label ?? '').includes('markers.from'),
    )!;
    const toBarEl = findElement(
      tree,
      el => typeof el.type === 'function' && String(el.props.label ?? '').includes('markers.to'),
    )!;
    expect(fromBarEl).not.toBeNull();
    expect(toBarEl).not.toBeNull();

    // Render BarNumber directly with a fresh spy to verify zero intermediate commits
    const onCommit = vi.fn();
    const BarNumberFn = fromBarEl.type as (props: Record<string, unknown>) => ReactElement<Record<string, unknown>>;
    const barSlotStart = runtime.index;
    const renderBar = (value: number, min: number, max: number) => {
      runtime.index = barSlotStart;
      return BarNumberFn({ label: 'bars · From', value, min, max, onChange: onCommit });
    };

    // Typing '1' -> '15' -> '155' fires ZERO intermediate commits
    let input = renderBar(1, 1, 163);
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '1' } });
    input = renderBar(1, 1, 163);
    expect(input.props.value).toBe('1');
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '15' } });
    input = renderBar(1, 1, 163);
    expect(input.props.value).toBe('15');
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '155' } });
    input = renderBar(1, 1, 163);
    expect(input.props.value).toBe('155');
    expect(onCommit).not.toHaveBeenCalled();

    // Pressing Enter commits ONCE to 155
    const enterPrevent = vi.fn();
    (input.props.onKeyDown as (e: unknown) => void)({
      key: 'Enter',
      nativeEvent: { isComposing: false },
      preventDefault: enterPrevent,
      stopPropagation: vi.fn(),
    });
    expect(enterPrevent).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(155);

    // Out-of-range blur ('0' clamped back to existing value 1) must NOT call onCommit
    onCommit.mockClear();
    input = renderBar(1, 1, 163);
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '0' } });
    input = renderBar(1, 1, 163);
    (input.props.onBlur as () => void)();
    expect(onCommit).not.toHaveBeenCalled();

    // Escape during an active draft calls preventDefault + stopPropagation and reverts draft
    input = renderBar(5, 1, 10);
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '9' } });
    input = renderBar(5, 1, 10);
    expect(input.props.value).toBe('9');
    const escPrevent = vi.fn();
    const escStop = vi.fn();
    (input.props.onKeyDown as (e: unknown) => void)({
      key: 'Escape',
      nativeEvent: { isComposing: false },
      preventDefault: escPrevent,
      stopPropagation: escStop,
    });
    expect(escPrevent).toHaveBeenCalledTimes(1);
    expect(escStop).toHaveBeenCalledTimes(1);
    input = renderBar(5, 1, 10);
    expect(input.props.value).toBe('5');
  });

  it('prevents Escape from closing an enclosing ModalDialog when clearing selection, skips inputs, and restores focus on Clear', () => {
    const study = makeTabbedStudy(10);
    let tree = renderTree(study);

    // Set a bounded range via CompactTab's onRange prop
    const compactTab = findElement(tree, el => typeof el.props.onRange === 'function')!;
    (compactTab.props.onRange as (r: { from: number; to: number }) => void)({ from: 2, to: 5 });
    tree = renderTree(study);

    // Clear selection button is now rendered
    const clearBtn = findElement(tree, el => el.props['aria-label'] === 'study.clearRange');
    expect(clearBtn).not.toBeNull();

    // 1. Escape targeting a <select> or <input type="text"> must NOT clear the selection
    const selectEscPrevent = vi.fn();
    const selectEscStop = vi.fn();
    (tree.props.onKeyDown as (e: unknown) => void)({
      key: 'Escape',
      defaultPrevented: false,
      target: new FakeHTMLElement('SELECT'),
      preventDefault: selectEscPrevent,
      stopPropagation: selectEscStop,
    });
    expect(selectEscPrevent).not.toHaveBeenCalled();
    expect(selectEscStop).not.toHaveBeenCalled();
    tree = renderTree(study);
    expect(findElement(tree, el => el.props['aria-label'] === 'study.clearRange')).not.toBeNull();

    // 1b. Escape inside a nested <dialog> (e.g. CreateTabExerciseDialog) must NOT clear selection or stop dismissal
    const playerContainer = new FakeHTMLElement('DIV');
    const nestedDialog = new FakeHTMLElement('DIALOG');
    const dialogBtn = new FakeHTMLElement('BUTTON', '', nestedDialog);
    const dialogEscPrevent = vi.fn();
    const dialogEscStop = vi.fn();
    (tree.props.onKeyDown as (e: unknown) => void)({
      key: 'Escape',
      defaultPrevented: false,
      target: dialogBtn,
      currentTarget: playerContainer,
      preventDefault: dialogEscPrevent,
      stopPropagation: dialogEscStop,
    });
    expect(dialogEscPrevent).not.toHaveBeenCalled();
    expect(dialogEscStop).not.toHaveBeenCalled();
    tree = renderTree(study);
    expect(findElement(tree, el => el.props['aria-label'] === 'study.clearRange')).not.toBeNull();

    // 2. Escape on a bar button (even inside an enclosing ModalDialog) clears selection AND calls preventDefault + stopPropagation
    const enclosingDialog = new FakeHTMLElement('DIALOG');
    enclosingDialog.containedNodes.add(playerContainer);
    const barBtnInEnclosingDialog = new FakeHTMLElement('BUTTON', '', enclosingDialog);
    const escPrevent = vi.fn();
    const escStop = vi.fn();
    (tree.props.onKeyDown as (e: unknown) => void)({
      key: 'Escape',
      defaultPrevented: false,
      target: barBtnInEnclosingDialog,
      currentTarget: playerContainer,
      preventDefault: escPrevent,
      stopPropagation: escStop,
    });
    expect(escPrevent).toHaveBeenCalledTimes(1);
    expect(escStop).toHaveBeenCalledTimes(1);
    tree = renderTree(study);
    expect(findElement(tree, el => el.props['aria-label'] === 'study.clearRange')).toBeNull();

    // 3. Re-select and click "Clear selection": focus moves deterministically to From input ref
    const compactTab2 = findElement(tree, el => typeof el.props.onRange === 'function')!;
    (compactTab2.props.onRange as (r: { from: number; to: number }) => void)({ from: 1, to: 4 });
    tree = renderTree(study);
    const fromBarEl = findElement(
      tree,
      el => typeof el.type === 'function' && String(el.props.label ?? '').includes('markers.from'),
    )!;
    const focusSpy = vi.fn();
    (fromBarEl.props.inputRef as { current: unknown }).current = { focus: focusSpy };

    const clearBtn2 = findElement(tree, el => el.props['aria-label'] === 'study.clearRange')!;
    (clearBtn2.props.onClick as () => void)();
    expect(focusSpy).toHaveBeenCalledTimes(1);
    tree = renderTree(study);
    expect(findElement(tree, el => el.props['aria-label'] === 'study.clearRange')).toBeNull();
  });

  it('omits bar range inputs and passes undefined onRange on 1-bar tabs (L6)', () => {
    const study = makeTabbedStudy(1);
    const tree = renderTree(study);
    const fromBarEl = findElement(
      tree,
      el => typeof el.type === 'function' && String(el.props.label ?? '').includes('markers.from'),
    );
    expect(fromBarEl).toBeNull();
    const compactTab = findElement(tree, el => el.props.tab !== undefined);
    expect(compactTab).not.toBeNull();
    expect(compactTab!.props.onRange).toBeUndefined();
  });

  it('shows Reset for session overrides on saved metronome studies and clears override when revision changes (M4)', () => {
    const saved = makeMetronome('guitar', 'Saved', 'woodblock');
    const study: Study = { ...newStudy('guitar', 'study-saved-met'), metronome: saved, revision: 'rev-1' };
    let tree = renderTree(study);
    // No Reset button before editing
    expect(findElement(tree, el => el.props['aria-label'] === 'common.reset · tools.metronome')).toBeNull();
    // aria-controls links toggle button to metronome panel id
    const toggle = findElement(tree, el => el.props['aria-expanded'] !== undefined)!;
    const panelId = toggle.props['aria-controls'] as string;
    expect(panelId).toBeTruthy();
    expect(findElement(tree, el => el.props.id === panelId)).not.toBeNull();

    // Edit metronome in session -> Reset button appears
    const studyMet = findElement(tree, el => typeof el.props.onChange === 'function' && el.props.value === saved)!;
    (studyMet.props.onChange as (next: typeof saved) => void)({ ...saved, note: 'eighth' });
    tree = renderTree(study);
    const resetBtn = findElement(tree, el => el.props['aria-label'] === 'common.reset · tools.metronome');
    expect(resetBtn).not.toBeNull();

    // Clicking Reset reverts to saved metronome
    (resetBtn!.props.onClick as () => void)();
    tree = renderTree(study);
    expect(findElement(tree, el => el.props['aria-label'] === 'common.reset · tools.metronome')).toBeNull();

    // Editing again and bumping source.revision clears stale practicePattern automatically
    const studyMet2 = findElement(tree, el => typeof el.props.onChange === 'function' && el.props.value === saved)!;
    (studyMet2.props.onChange as (next: typeof saved) => void)({ ...saved, note: 'sixteenth' });
    tree = renderTree(study);
    expect(findElement(tree, el => el.props['aria-label'] === 'common.reset · tools.metronome')).not.toBeNull();
    tree = renderTree({ ...study, revision: 'rev-2' });
    expect(findElement(tree, el => el.props['aria-label'] === 'common.reset · tools.metronome')).toBeNull();
  });

  it('uses run-only variation overrides and saves a separate copy of the active row', () => {
    const base = newStudy('guitar');
    const sequence = startSequence('minor-ii-v', base.tuning, 'Cadence', 24);
    const study = { ...base, harmony: fromSequence(base, sequence) };
    const controls = (value: Study) => findElement(renderTree(value, { preview: true }), el => el.type === VariationControls)!;
    expect(controls(study).props.plan).toBeUndefined();
    (controls(study).props.onChange as (cycles: number) => void)(2);
    const firstPlan = controls(study).props.plan as ReturnType<typeof prepareVariations>;
    expect(firstPlan).toBeTruthy();
    // Changing cycle count reuses pre-solved rows without re-running the DP voicing solver.
    (controls(study).props.onChange as (cycles: number) => void)(4);
    const updatedPlan = controls(study).props.plan as ReturnType<typeof prepareVariations>;
    expect(updatedPlan?.cycles).toBe(4);
    expect(updatedPlan?.rows).toBe(firstPlan?.rows);
    expect(study.harmony.variationCycles).toBeUndefined();
    expect(controls({ ...study, revision: 'next' }).props.plan).toBeUndefined();

    const plan = prepareVariations({ ...study.harmony, variationCycles: 2 })!;
    // Editor preview omits empty row when stopped with a valid plan.
    expect(VariationControls({
      editing: true, cycles: 2, disabled: false, plan, iteration: 0, row: 0, offset: 0,
      onChange: vi.fn(), command: vi.fn(),
    })).toBeNull();

    const buttons = VariationControls({ cycles: 2, disabled: true, plan, iteration: 2, row: 1,
      offset: 0, onChange: vi.fn(), command: vi.fn() });
    const statusReadout = findElement(buttons, el => el.type === 'strong')!;
    expect(statusReadout.props.role).toBe('status');
    expect(statusReadout.props['aria-live']).toBe('polite');
    expect(statusReadout.props['aria-atomic']).toBe('true');
    const nextBtn = findElement(buttons, el => el.props.children === 'common.next')!;
    expect(nextBtn.props['aria-label']).toBe('common.next · study.nextVariation');
    const save = findElement(buttons, el => el.props.children === 'study.saveVariation')!;
    expect(save.props.disabled).toBe(false);
    (save.props.onClick as () => void)();
    expect(saveChordSequence).toHaveBeenCalledOnce();
    expect(saveChordSequence.mock.calls[0]![0]).toMatchObject({ chords: plan.rows[1]!.chords, tuning: sequence.tuning });
    expect(saveChordSequence.mock.calls[0]![0].id).not.toBe(sequence.id);
    expect(study.harmony.source).toEqual(sequence);
  });

  it('renders an Add module CTA inside the blank study card when onEdit is supplied (L6)', () => {
    const onEdit = vi.fn();
    const blank = newBlankStudy('guitar', 'study-blank-cta');
    const tree = renderTree(blank, { onEdit });
    const addBtn = findElement(tree, el => el.props.children === 'study.addModule');
    expect(addBtn).not.toBeNull();
    (addBtn!.props.onClick as () => void)();
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});

describe('StudyTempo accessibility, draft-commit semantics, and cross-platform SVG icons', () => {
  beforeEach(() => resetRuntime());
  afterEach(() => resetRuntime());

  it('includes BPM in accessible name and renders inline SVG icons without SMP Unicode tofu glyphs', () => {
    const fractions: Array<readonly [number, number]> = [
      [1, 2],
      [1, 4],
      [1, 8],
      [1, 16],
      [3, 4],
      [3, 8],
      [3, 16],
      [3, 32],
    ];
    for (const [n, d] of fractions) {
      const html = renderToStaticMarkup(
        createElement(StudyTempo, {
          beat: [n, d],
          value: 120,
          disabled: false,
          onChange: () => undefined,
        }),
      );
      expect(html).toContain(`aria-label="common.tempo (BPM) · ${n}/${d}"`);
      expect(html).toContain('<svg');
      expect(html).toContain('aria-hidden="true"');
      expect(html).not.toContain('𝅗𝅥');
      expect(html).not.toContain('𝅘𝅥𝅯');
    }
  });

  it('uses draft-commit semantics so empty blur reverts to prior tempo and Escape cancels without bubbling (M3)', () => {
    const onChange = vi.fn();
    const renderTempo = (value: number) => {
      runtime.index = 0;
      runtime.effectIndex = 0;
      const tree = StudyTempo({ beat: [1, 4], value, disabled: false, onChange }) as ReactElement<
        Record<string, unknown>
      >;
      return findElement(tree, el => el.type === 'input')!;
    };

    // Multi-digit typing '1' -> '14' -> '140' fires zero intermediate commits
    let input = renderTempo(120);
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '1' } });
    input = renderTempo(120);
    expect(input.props.value).toBe('1');
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '14' } });
    input = renderTempo(120);
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '140' } });
    input = renderTempo(120);
    expect(input.props.value).toBe('140');
    expect(onChange).not.toHaveBeenCalled();

    // Enter commits 140 once
    const enterPrevent = vi.fn();
    (input.props.onKeyDown as (e: unknown) => void)({
      key: 'Enter',
      nativeEvent: { isComposing: false },
      preventDefault: enterPrevent,
      stopPropagation: vi.fn(),
    });
    expect(enterPrevent).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(140);

    // Clearing to '' and blurring reverts to previous valid tempo (120), NOT 20 BPM
    onChange.mockClear();
    input = renderTempo(120);
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '' } });
    input = renderTempo(120);
    expect(input.props.value).toBe('');
    (input.props.onBlur as () => void)();
    expect(onChange).not.toHaveBeenCalled();
    input = renderTempo(120);
    expect(input.props.value).toBe('120');

    // Escape during active draft calls preventDefault + stopPropagation and reverts cleanly
    (input.props.onChange as (e: unknown) => void)({ currentTarget: { value: '99' } });
    input = renderTempo(120);
    const escPrevent = vi.fn();
    const escStop = vi.fn();
    (input.props.onKeyDown as (e: unknown) => void)({
      key: 'Escape',
      nativeEvent: { isComposing: false },
      preventDefault: escPrevent,
      stopPropagation: escStop,
    });
    expect(escPrevent).toHaveBeenCalledTimes(1);
    expect(escStop).toHaveBeenCalledTimes(1);
    input = renderTempo(120);
    expect(input.props.value).toBe('120');

    // ArrowUp / Shift+ArrowUp step tempo cleanly
    (input.props.onKeyDown as (e: unknown) => void)({
      key: 'ArrowUp',
      shiftKey: true,
      nativeEvent: { isComposing: false },
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    expect(onChange).toHaveBeenLastCalledWith(125);
  });
});
