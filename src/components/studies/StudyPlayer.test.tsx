import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabPlaybackEngine } from '../../audio/guitarSynth';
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

function flushEffects() {
  for (const eff of runtime.effects) {
    if (!eff.cleanup) {
      eff.cleanup = eff.fn() || undefined;
    }
  }
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useContext: () => null,
    useSyncExternalStore: <T,>(_sub: unknown, getSnapshot: () => T) => getSnapshot(),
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
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) => {
      if (!vars) return key;
      if (key === 'syncedTab.barCounter') return `Bar ${vars.bar} / ${vars.total}`;
      if (key === 'timeline.loopRangeBadge') return `Loop ${vars.start} – ${vars.end}`;
      return key;
    },
  }),
}));

const saveChordSequence = vi.hoisted(() => vi.fn());
const setTabPractice = vi.hoisted(() => vi.fn());
const storeState = vi.hoisted(() => ({
  data: null as ReturnType<typeof createInitialPracticeData> | null,
}));
vi.mock('../../state/store', () => ({
  usePractice: () => ({
    data: storeState.data ?? createInitialPracticeData(),
    saveChordSequence,
    setTabPractice,
  }),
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

import { BarNumber } from './BarNumber';
import { StudyPlayer } from './StudyPlayer';
import { StudyTempo, StudyTempoReadout } from './StudyTempo';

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
  for (const key of ['children', 'extraControls', 'trailingActions'] as const) {
    if (el.props?.[key] !== undefined) {
      const hit = findElement(el.props[key] as ReactNode, predicate);
      if (hit) return hit;
    }
  }
  return null;
}

function makeTabbedStudy(barCount: number): Study {
  const study = newStudy('guitar', 'study-bar-test');
  study.views = ['tab'];
  study.meters = Array.from({ length: barCount }, () => study.meters[0]!);
  study.tab = blankTab(study, 'Multi-bar');
  return study;
}

function makeExcerptStudy(startBarNumber: number, barCount: number): Study {
  const study = makeTabbedStudy(barCount);
  study.title = barCount === 1
    ? `Excerpt · Bar ${startBarNumber}`
    : `Excerpt · Bars ${startBarNumber}–${startBarNumber + barCount - 1}`;
  study.tab = {
    ...study.tab!,
    bars: study.tab!.bars.map((bar, index) => ({
      ...bar,
      index,
      barNumber: startBarNumber + index,
    })),
  };
  return study;
}

function collectText(node: ReactNode): string[] {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(collectText);
  if (typeof node === 'object') {
    const el = node as ReactElement<Record<string, unknown>>;
    return el.props?.children !== undefined ? collectText(el.props.children as ReactNode) : [];
  }
  return [];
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
    storeState.data = createInitialPracticeData();
    setTabPractice.mockClear();
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = FakeHTMLElement;
    (globalThis as unknown as { Element: unknown }).Element = FakeHTMLElement;
  });

  afterEach(() => {
    resetRuntime();
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = originalHTMLElement;
    (globalThis as unknown as { Element: unknown }).Element = originalElement;
  });

  it('commits multi-digit BarNumber drafts only on Enter/blur and avoids unintentional range on out-of-range blur', () => {
    const onCommit = vi.fn();
    const barSlotStart = runtime.index;
    const renderBar = (value: number, min: number, max: number) => {
      runtime.index = barSlotStart;
      return BarNumber({ label: 'bars · From', value, min, max, onChange: onCommit }) as ReactElement<
        Record<string, unknown>
      >;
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

  it('prevents Escape from closing an enclosing ModalDialog when clearing loop range, skips inputs, and restores focus on Clear', () => {
    const study = makeTabbedStudy(10);
    let tree = renderTree(study);

    // Set a step-level loop range via StudyTabScoreCard's onLoopRangeChange prop
    const scoreCard = findElement(tree, el => typeof el.props.onLoopRangeChange === 'function')!;
    (scoreCard.props.onLoopRangeChange as (r: { startBar: number; startStep: number; endBar: number; endStep: number }) => void)({
      startBar: 2,
      startStep: 0,
      endBar: 5,
      endStep: 7,
    });
    tree = renderTree(study);

    // Clear selection button is now rendered inside the active loop pill
    const clearBtn = findElement(tree, el => el.props['aria-label'] === 'study.clearRange');
    expect(clearBtn).not.toBeNull();

    // 1. Escape targeting a <select> or <input type="text"> must NOT clear the loop range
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

    // 2. Escape on a button (even inside an enclosing ModalDialog) clears the loop range AND calls preventDefault + stopPropagation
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

    // 3. Re-select loop range and click Clear: focus moves deterministically to loopButtonRef
    const scoreCard2 = findElement(tree, el => typeof el.props.onLoopRangeChange === 'function')!;
    (scoreCard2.props.onLoopRangeChange as (r: { startBar: number; startStep: number; endBar: number; endStep: number }) => void)({
      startBar: 1,
      startStep: 0,
      endBar: 4,
      endStep: 7,
    });
    tree = renderTree(study);
    const toolbarEl = findElement(tree, el => typeof el.props.onToggleLoop === 'function')!;
    const focusSpy = vi.fn();
    (toolbarEl.props.loopButtonRef as { current: unknown }).current = { focus: focusSpy };

    const clearBtn2 = findElement(tree, el => el.props['aria-label'] === 'study.clearRange')!;
    (clearBtn2.props.onClick as () => void)();
    expect(focusSpy).toHaveBeenCalledTimes(1);
    tree = renderTree(study);
    expect(findElement(tree, el => el.props['aria-label'] === 'study.clearRange')).toBeNull();
  });

  it('supports step-level loop selection on 1-bar tabs via StudyTabScoreCard', () => {
    const study = makeTabbedStudy(1);
    const tree = renderTree(study);
    const scoreCard = findElement(tree, el => el.props.tab !== undefined);
    expect(scoreCard).not.toBeNull();
    expect(typeof scoreCard!.props.onLoopRangeChange).toBe('function');
  });

  it('shows Reset for session overrides on saved metronome studies and clears override when revision changes (M4)', () => {
    const saved = makeMetronome('guitar', 'Saved', 'woodblock');
    const study: Study = { ...newStudy('guitar', 'study-saved-met'), metronome: saved, revision: 'rev-1' };
    let tree = renderTree(study);
    // No Reset button before editing
    expect(findElement(tree, el => el.props['aria-label'] === 'common.reset · tools.metronome')).toBeNull();
    // aria-controls links toggle button to metronome panel id
    const toolbar = findElement(tree, el => el.props.metronomeButton !== undefined)!;
    const toggle = toolbar.props.metronomeButton as ReactElement<Record<string, unknown>>;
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

  it.each([
    ['TAB exercise', {}, true],
    ['My Tabs', { readerTabId: 'tab-1' }, true],
    ['workout Tab block', { activitySource: 'tab', tabPracticeId: 'tab-1' }, true],
  ] as const)('defaults loop count-in on for %s', (_, props, countInOnLoop) => {
    const configure = vi.spyOn(TabPlaybackEngine.prototype, 'configure');
    try {
      renderTree(makeTabbedStudy(1), props);
      flushEffects();
      expect(configure.mock.lastCall?.[0]).toMatchObject({
        readerPractice: { countInBars: 1 },
        metronome: { countInOnLoop },
      });
    } finally {
      configure.mockRestore();
    }
  });

  it('toggles session count-in bars in StudyToolbar, preserves multi-bar saved count-in, and syncs editor changes', () => {
    const tabStudy = { ...makeTabbedStudy(2), countIn: 0 };
    let tree = renderTree(tabStudy);
    let toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.countInBars).toBe(0);

    // Turning count-in on when saved countIn is 0 enables 1 bar.
    (toolbar.props.onToggleCountIn as () => void)();
    tree = renderTree(tabStudy);
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.countInBars).toBe(1);

    // Turning it back off returns to 0.
    (toolbar.props.onToggleCountIn as () => void)();
    tree = renderTree(tabStudy);
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.countInBars).toBe(0);

    // Changing source.countIn in editor overrides stale session toggle and preserves multi-bar value on re-enable.
    const twoBarStudy = { ...tabStudy, countIn: 2 };
    tree = renderTree(twoBarStudy);
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.countInBars).toBe(2);
    (toolbar.props.onToggleCountIn as () => void)();
    tree = renderTree(twoBarStudy);
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.countInBars).toBe(0);
    (toolbar.props.onToggleCountIn as () => void)();
    tree = renderTree(twoBarStudy);
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.countInBars).toBe(2);
  });

  it('displays matching bar numbers in the denominator for offset excerpts (Bars 57-72) with and without loop, plus 1-based tabs', () => {
    // 1. Offset 16-bar excerpt (barNumber 57..72) without active loop range
    const excerpt = makeExcerptStudy(57, 16);
    let tree = renderTree(excerpt);
    flushEffects();
    let text = collectText(tree).join(' ');
    expect(text).toContain('Bar 57 / 72');
    expect(text).not.toContain('/ 16');

    // Seek to final measure (index 15 -> Bar 72) and verify counter shows Bar 72 / 72 (never Bar 72 / 16)
    let scoreCard = findElement(tree, el => typeof el.props.onJumpToPos === 'function')!;
    (scoreCard.props.onJumpToPos as (pos: { bar: number; step: number }) => void)({ bar: 15, step: 14 });
    tree = renderTree(excerpt);
    flushEffects();
    text = collectText(tree).join(' ');
    expect(text).toContain('Bar 72 / 72');
    expect(text).not.toContain('Bar 72 / 16');

    // 2. Enable full-excerpt loop (Loop 57.1 – 72.15), seek to Bar 72, and confirm both pill and bar counter stay consistent
    scoreCard = findElement(tree, el => typeof el.props.onLoopRangeChange === 'function')!;
    (scoreCard.props.onLoopRangeChange as (r: { startBar: number; startStep: number; endBar: number; endStep: number }) => void)({
      startBar: 0,
      startStep: 0,
      endBar: 15,
      endStep: 14,
    });
    tree = renderTree(excerpt);
    flushEffects();
    text = collectText(tree).join(' ');
    expect(text).toContain('Loop 57.1 – 72.15');
    expect(text).toContain('Bar 57 / 72');

    scoreCard = findElement(tree, el => typeof el.props.onJumpToPos === 'function')!;
    (scoreCard.props.onJumpToPos as (pos: { bar: number; step: number }) => void)({ bar: 15, step: 14 });
    tree = renderTree(excerpt);
    flushEffects();
    text = collectText(tree).join(' ');
    expect(text).toContain('Loop 57.1 – 72.15');
    expect(text).toContain('Bar 72 / 72');
    expect(text).not.toContain('Bar 72 / 16');

    // 3. Single-bar excerpt (Bars 57-57) hides the multi-bar fraction readout
    resetRuntime();
    const singleBarExcerpt = makeExcerptStudy(57, 1);
    const singleText = collectText(renderTree(singleBarExcerpt)).join(' ');
    expect(singleText).not.toContain('Bar 57 / 57');

    // 4. Standard 1-based 16-bar tab preserves Bar 1 / 16 and Bar 16 / 16
    resetRuntime();
    const standard = makeTabbedStudy(16);
    let stdTree = renderTree(standard);
    flushEffects();
    expect(collectText(stdTree).join(' ')).toContain('Bar 1 / 16');
    const stdScore = findElement(stdTree, el => typeof el.props.onJumpToPos === 'function')!;
    (stdScore.props.onJumpToPos as (pos: { bar: number; step: number }) => void)({ bar: 15, step: 0 });
    stdTree = renderTree(standard);
    flushEffects();
    expect(collectText(stdTree).join(' ')).toContain('Bar 16 / 16');
  });

  it('uses a single scalar targetBpm with MetronomeTempoControls across all studies and percentage presets on tabs without silent multiplication', () => {
    // 1. Tab exercise exposes MetronomeTempoControls AND percentage presets writing directly to targetBpm
    const tabStudy = { ...makeTabbedStudy(2), bpm: 88 };
    let tree = renderTree(tabStudy);
    let toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.tempoInput).toBeDefined();
    const presets = toolbar.props.tempoPresets as {
      targetBpm: number;
      referenceBpm: number;
      speedPct: number;
      onSelectBpm: (bpm: number) => void;
    };
    expect(presets).toBeDefined();
    expect(presets.targetBpm).toBe(88);
    expect(presets.referenceBpm).toBe(88);
    expect(presets.speedPct).toBe(100);

    // Selecting 75% (66 BPM) updates canonical targetBpm, derived speedPct, and loggable BPM directly
    presets.onSelectBpm(66);
    tree = renderTree(tabStudy);
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect((toolbar.props.tempoPresets as { targetBpm: number; speedPct: number })).toMatchObject({
      targetBpm: 66,
      speedPct: 75,
    });
    expect((toolbar.props.bpmLog as { bpm: number }).bpm).toBe(66);

    // 2. Enabling a tempo ramp on a tab study hides percentage presets and keeps canonical BPM (no ramp x speed multiplication)
    const rampedTabStudy: Study = {
      ...tabStudy,
      metronome: {
        ...makeMetronome('guitar', 'Ramp', 'woodblock'),
        ramp: { startBpm: 80, targetBpm: 120, stepBpm: 10, every: 2, unit: 'loops' },
      },
    };
    resetRuntime();
    tree = renderTree(rampedTabStudy);
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.tempoPresets).toBeUndefined();
    expect(toolbar.props.tempoInput).toBeDefined();
    expect((toolbar.props.bpmLog as { bpm: number }).bpm).toBe(80);

    // 3. Non-tab study exposes MetronomeTempoControls only (no tab percentage presets)
    resetRuntime();
    const nonTabStudy = { ...newStudy('guitar', 'study-non-tab'), bpm: 96 };
    tree = renderTree(nonTabStudy);
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.tempoPresets).toBeUndefined();
    expect(toolbar.props.tempoInput).toBeDefined();
    expect((toolbar.props.bpmLog as { bpm: number }).bpm).toBe(96);
  });

  it('migrates legacy persisted reader { bpm, speed } pairs without discarding speed, and normalizes speed to 100 on edit', () => {
    const readerStudy = { ...makeTabbedStudy(4), bpm: 120 };

    // 1. Legacy { bpm: 92, speed: 75 } resolves to 69 BPM (Math.round(92 * 0.75))
    storeState.data = {
      ...createInitialPracticeData(),
      tabPracticeById: {
        reader: {
          updatedAtIso: '2026-01-01T00:00:00.000Z',
          settings: { bpm: 92, speed: 75 },
        },
      },
    };
    let tree = renderTree(readerStudy, { readerTabId: 'reader' });
    let toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    let presets = toolbar.props.tempoPresets as { targetBpm: number; onSelectBpm: (bpm: number) => void };
    expect(presets.targetBpm).toBe(69);

    // Editing tempo writes canonical { bpm, speed: 100 } so legacy speed does not re-apply
    presets.onSelectBpm(100);
    expect(setTabPractice).toHaveBeenCalledWith('reader', expect.objectContaining({ bpm: 100, speed: 100 }), false);

    // 2. Legacy { speed: 75 } without explicit bpm multiplies the reference BPM (120 * 0.75 = 90)
    resetRuntime();
    storeState.data = {
      ...createInitialPracticeData(),
      tabPracticeById: {
        reader: {
          updatedAtIso: '2026-01-01T00:00:00.000Z',
          settings: { speed: 75 },
        },
      },
    };
    tree = renderTree(readerStudy, { readerTabId: 'reader' });
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    presets = toolbar.props.tempoPresets as { targetBpm: number; onSelectBpm: (bpm: number) => void };
    expect(presets.targetBpm).toBe(90);

    // 3. Migrated { bpm: 92, speed: 100 } preserves exact 92 BPM
    resetRuntime();
    storeState.data = {
      ...createInitialPracticeData(),
      tabPracticeById: {
        reader: {
          updatedAtIso: '2026-01-01T00:00:00.000Z',
          settings: { bpm: 92, speed: 100 },
        },
      },
    };
    tree = renderTree(readerStudy, { readerTabId: 'reader' });
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    presets = toolbar.props.tempoPresets as { targetBpm: number; onSelectBpm: (bpm: number) => void };
    expect(presets.targetBpm).toBe(92);
  });

  it('defaults desktop Tempo tray to expanded and closes it on Escape from the Tempo button without clearing a loop', () => {
    const study = makeTabbedStudy(4);
    let tree = renderTree(study);

    // Desktop defaults tempoExpanded to true so StudyTempoTray is mounted immediately
    const toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    const tempoControl = toolbar.props.tempoControl as ReactElement<Record<string, unknown>>;
    const toggleBtn = findElement(tempoControl, el => el.type === 'button')!;
    expect(toggleBtn.props['aria-expanded']).toBe(true);
    const trayId = toggleBtn.props['aria-controls'] as string;
    expect(trayId).toBeTruthy();
    expect(findElement(tree, el => el.props.id === trayId)).not.toBeNull();

    // Activate a loop range
    const scoreCard = findElement(tree, el => typeof el.props.onLoopRangeChange === 'function')!;
    (scoreCard.props.onLoopRangeChange as (r: { startBar: number; startStep: number; endBar: number; endStep: number }) => void)({
      startBar: 0,
      startStep: 0,
      endBar: 2,
      endStep: 3,
    });
    tree = renderTree(study);
    expect(findElement(tree, el => el.props['aria-label'] === 'study.clearRange')).not.toBeNull();

    // Wire a FakeHTMLElement to tempoToggleBtnRef and press Escape from it
    const fakeToggleEl = new FakeHTMLElement('BUTTON');
    const focusSpy = vi.fn();
    (fakeToggleEl as unknown as { focus: typeof focusSpy }).focus = focusSpy;
    (toggleBtn.props.ref as { current: unknown }).current = fakeToggleEl;

    const escPrevent = vi.fn();
    const escStop = vi.fn();
    (tree.props.onKeyDown as (e: unknown) => void)({
      key: 'Escape',
      defaultPrevented: false,
      target: fakeToggleEl,
      currentTarget: new FakeHTMLElement('DIV'),
      preventDefault: escPrevent,
      stopPropagation: escStop,
    });
    expect(escPrevent).toHaveBeenCalledTimes(1);
    expect(escStop).toHaveBeenCalledTimes(1);
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // Tray collapsed, while active loop range remained intact
    tree = renderTree(study);
    expect(findElement(tree, el => el.props.id === trayId)).toBeNull();
    expect(findElement(tree, el => el.props['aria-label'] === 'study.clearRange')).not.toBeNull();
  });

  it('renders StudyTempoReadout with inline SVG beat note and rounded effective BPM', () => {
    const html = renderToStaticMarkup(
      createElement(StudyTempoReadout, { beat: [1, 4], bpm: 65.6, className: 'readout' }),
    );
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('<svg');
    expect(html).toContain('66');
    expect(html).toContain('BPM');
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

  it('shares tabPracticeById settings in routine Tab mode while keeping Log BPM, ramp, loop range, and useBlockTempo', () => {
    const tabStudy = { ...makeTabbedStudy(4), bpm: 120 };
    storeState.data = {
      ...createInitialPracticeData(),
      tabPracticeById: {
        'tab-shared': {
          updatedAtIso: '2026-12-01T00:00:00.000Z',
          settings: {
            backing: false,
            click: true,
            bpm: 92,
            speed: 100,
            loop: false,
            loopRangeByTrack: { lead: { startBar: 1, startStep: 0, endBar: 2, endStep: 4 } },
            notes: 'Relax picking wrist.',
          },
        },
      },
    };

    // Routine Tab block using saved tab tempo (useBlockTempo false/undefined)
    let tree = renderTree(tabStudy, {
      tabPracticeId: 'tab-shared',
      tabPracticeTrackId: 'lead',
      activitySource: 'tab',
      showNotes: true,
    });
    let toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.bpmLog).toBeDefined();
    expect((toolbar.props.bpmLog as { bpm: number }).bpm).toBe(92);
    expect((toolbar.props.mix as { backing: boolean }).backing).toBe(false);

    // Toggling Loop ON restores saved loopRangeByTrack without wiping it; turning OFF keeps it saved
    (toolbar.props.onToggleLoop as () => void)();
    expect(setTabPractice).toHaveBeenLastCalledWith(
      'tab-shared',
      expect.objectContaining({
        loop: true,
        loopRangeByTrack: { lead: { startBar: 1, startStep: 0, endBar: 2, endStep: 4 } },
      }),
      false,
    );

    // Clearing the loop range removes only this track's entry from loopRangeByTrack
    const clearBtn = findElement(tree, el => el.type === 'button' && el.props['aria-label'] === 'study.clearRange');
    expect(clearBtn).toBeNull(); // hidden while loop is false

    // Now render with loop: true to verify Clear selection clears saved range
    storeState.data = {
      ...storeState.data,
      tabPracticeById: {
        'tab-shared': {
          updatedAtIso: '2026-12-01T00:00:01.000Z',
          settings: {
            ...storeState.data.tabPracticeById!['tab-shared']!.settings!,
            loop: true,
          },
        },
      },
    };
    resetRuntime();
    setTabPractice.mockClear();
    tree = renderTree(tabStudy, {
      tabPracticeId: 'tab-shared',
      tabPracticeTrackId: 'lead',
      activitySource: 'tab',
      showNotes: true,
    });
    const activeClearBtn = findElement(tree, el => el.type === 'button' && el.props['aria-label'] === 'study.clearRange')!;
    expect(activeClearBtn).not.toBeNull();
    (activeClearBtn.props.onClick as () => void)();
    const clearedSettings = setTabPractice.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(clearedSettings.loopRangeByTrack).toBeUndefined();
    expect(clearedSettings.notes).toBe('Relax picking wrist.');

    // useBlockTempo: true launches at routine block bpm instead of saved 92 BPM
    resetRuntime();
    tree = renderTree(tabStudy, {
      tabPracticeId: 'tab-shared',
      tabPracticeTrackId: 'lead',
      useBlockTempo: true,
      bpm: 110,
      activitySource: 'tab',
    });
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect((toolbar.props.bpmLog as { bpm: number }).bpm).toBe(110);

    // Saved ramp disables direct tab engine and persists ramp edits
    storeState.data = {
      ...createInitialPracticeData(),
      tabPracticeById: {
        'tab-shared': {
          updatedAtIso: '2026-12-01T00:00:02.000Z',
          settings: {
            ramp: { startBpm: 75, targetBpm: 115, stepBpm: 5, every: 2, unit: 'loops' },
          },
        },
      },
    };
    resetRuntime();
    tree = renderTree(tabStudy, {
      tabPracticeId: 'tab-shared',
      tabPracticeTrackId: 'lead',
      activitySource: 'tab',
    });
    toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    expect(toolbar.props.tempoPresets).toBeUndefined();
    expect((toolbar.props.bpmLog as { bpm: number }).bpm).toBe(75);
  });

  it('allows pre-configuring Count-in on loop while Loop or Count-In is off, disables during Tempo ramp, and persists per-tab override', () => {
    const tabStudy = { ...makeTabbedStudy(2), loop: false, countIn: 1 };
    const configure = vi.spyOn(TabPlaybackEngine.prototype, 'configure');
    try {
      // Pre-configurable even while Loop is off (shows hint title)
      storeState.data = createInitialPracticeData();
      setTabPractice.mockClear();
      resetRuntime();
      let tree = renderTree(tabStudy, { tabPracticeId: 'tab-loop', activitySource: 'tab' });
      const toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
      const metronomeBtn = toolbar.props.metronomeButton as ReactElement<Record<string, unknown>>;
      (metronomeBtn.props.onClick as (e: unknown) => void)({ currentTarget: { blur: () => {} } });
      tree = renderTree(tabStudy, { tabPracticeId: 'tab-loop', activitySource: 'tab' });
      let loopCountSwitch = findElement(tree, el => el.props.ariaLabel === 'study.countInOnLoop')!;
      expect(loopCountSwitch.props.disabled).toBe(false);
      expect(loopCountSwitch.props.checked).toBe(true);
      expect(loopCountSwitch.props.title).toBe('study.countInOnLoopHint');
      (loopCountSwitch.props.onChange as (next: boolean) => void)(false);
      expect(setTabPractice).toHaveBeenCalledWith(
        'tab-loop',
        expect.objectContaining({ countInOnLoop: false }),
        false,
      );

      // No hint needed when both Loop and Count-In are active without a ramp
      storeState.data = {
        ...createInitialPracticeData(),
        tabPracticeById: {
          'tab-loop': {
            updatedAtIso: '2026-12-01T00:00:00.000Z',
            settings: { loop: true, countIn: 1, countInOnLoop: false },
          },
        },
      };
      tree = renderTree(tabStudy, { tabPracticeId: 'tab-loop', activitySource: 'tab' });
      flushEffects();
      loopCountSwitch = findElement(tree, el => el.props.ariaLabel === 'study.countInOnLoop')!;
      expect(loopCountSwitch.props.disabled).toBe(false);
      expect(loopCountSwitch.props.checked).toBe(false);
      expect(loopCountSwitch.props.title).toBeUndefined();
      expect(configure.mock.lastCall?.[0]).toMatchObject({ metronome: { countInOnLoop: false } });

      // Disabled during an active Tempo ramp while preserving saved countInOnLoop preference
      storeState.data = {
        ...createInitialPracticeData(),
        tabPracticeById: {
          'tab-loop': {
            updatedAtIso: '2026-12-01T00:00:01.000Z',
            settings: {
              loop: true,
              countIn: 1,
              countInOnLoop: false,
              ramp: { startBpm: 80, targetBpm: 120, stepBpm: 5, every: 2, unit: 'loops' },
            },
          },
        },
      };
      tree = renderTree(tabStudy, { tabPracticeId: 'tab-loop', activitySource: 'tab' });
      loopCountSwitch = findElement(tree, el => el.props.ariaLabel === 'study.countInOnLoop')!;
      expect(loopCountSwitch.props.disabled).toBe(true);
      expect(loopCountSwitch.props.checked).toBe(false);
    } finally {
      configure.mockRestore();
    }
  });

  it('persists Count-in on loop per TAB exercise via scoreViewKey without dropping scoreView, and skips persistence in editing preview', () => {
    const tabStudy = { ...makeTabbedStudy(2), loop: true, countIn: 1 };
    const base = createInitialPracticeData();
    storeState.data = {
      ...base,
      tabPracticeById: {
        [tabStudy.id]: {
          updatedAtIso: '2026-12-01T00:00:00.000Z',
          settings: { scoreView: 'both' },
        },
      },
    };
    setTabPractice.mockClear();
    resetRuntime();
    let tree = renderTree(tabStudy);
    const toolbar = findElement(tree, el => typeof el.props.onToggleCountIn === 'function')!;
    const metronomeBtn = toolbar.props.metronomeButton as ReactElement<Record<string, unknown>>;
    (metronomeBtn.props.onClick as (e: unknown) => void)({ currentTarget: { blur: () => {} } });
    tree = renderTree(tabStudy);
    const loopCountSwitch = findElement(tree, el => el.props.ariaLabel === 'study.countInOnLoop')!;
    expect(loopCountSwitch.props.disabled).toBe(false);
    expect(loopCountSwitch.props.checked).toBe(true);
    (loopCountSwitch.props.onChange as (next: boolean) => void)(false);
    expect(setTabPractice).toHaveBeenCalledWith(tabStudy.id, {
      scoreView: 'both',
      countInOnLoop: false,
    });

    // Editing preview must not persist per-exercise countInOnLoop overrides.
    setTabPractice.mockClear();
    resetRuntime();
    let editTree = renderTree(tabStudy, { editing: true });
    const editToolbar = findElement(editTree, el => typeof el.props.onToggleCountIn === 'function')!;
    const editMetBtn = editToolbar.props.metronomeButton as ReactElement<Record<string, unknown>>;
    (editMetBtn.props.onClick as (e: unknown) => void)({ currentTarget: { blur: () => {} } });
    editTree = renderTree(tabStudy, { editing: true });
    const editSwitch = findElement(editTree, el => el.props.ariaLabel === 'study.countInOnLoop')!;
    (editSwitch.props.onChange as (next: boolean) => void)(false);
    expect(setTabPractice).not.toHaveBeenCalled();
  });

  it('respects global Settings countInOnLoopDefault and lets per-item overrides win', () => {
    const tabStudy = { ...makeTabbedStudy(2), loop: true, countIn: 1 };
    const configure = vi.spyOn(TabPlaybackEngine.prototype, 'configure');
    try {
      const base = createInitialPracticeData();
      storeState.data = {
        ...base,
        exercisePrefs: {
          ...base.exercisePrefs,
          tabPlayer: { ...base.exercisePrefs.tabPlayer, countInOnLoopDefault: false },
        },
      };
      for (const props of [
        {},
        { readerTabId: 'tab-1' },
        { activitySource: 'tab' as const, tabPracticeId: 'tab-1' },
      ]) {
        resetRuntime();
        configure.mockClear();
        renderTree(tabStudy, props);
        flushEffects();
        expect(configure.mock.lastCall?.[0]).toMatchObject({ metronome: { countInOnLoop: false } });
      }

      // Per-tab override ON beats the global OFF default
      storeState.data = {
        ...storeState.data,
        tabPracticeById: {
          'tab-1': { updatedAtIso: '2026-12-01T00:00:00.000Z', settings: { countInOnLoop: true } },
        },
      };
      resetRuntime();
      configure.mockClear();
      renderTree(tabStudy, { readerTabId: 'tab-1' });
      flushEffects();
      expect(configure.mock.lastCall?.[0]).toMatchObject({ metronome: { countInOnLoop: true } });
    } finally {
      configure.mockRestore();
    }
  });
});
