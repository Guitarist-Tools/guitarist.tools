import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStudyBlock } from '../../domain/linkedWorkouts';
import { resolveWorkspaceMode } from '../../domain/modes/specs';
import { studyCollection } from '../../domain/studies';
import { createBlankTabDocument, setFretAtCursor, type CustomTabDocument } from '../../domain/tabBuilder';
import { addTrackToDocument, selectActiveTrack, updateActiveTrackBars } from '../../domain/tabTracks';
import { DEFAULT_BASS_TUNING_CONFIG, DEFAULT_GUITAR_TUNING_CONFIG, GUITAR_TUNING_PRESETS } from '../../domain/tuning';
import type { WorkoutBlock } from '../../domain/types';
import { en } from '../../i18n/locales/en';
import { createInitialPracticeData } from '../../state/storage';

type EffectEntry = { deps?: readonly unknown[]; fn: () => void | (() => void); cleanup?: () => void };
type ElementLike = { type: unknown; props: { children?: unknown; [key: string]: unknown } };

const rt = { slots: [] as unknown[], index: 0, effects: [] as EffectEntry[], effectIndex: 0 };
const depsChanged = (prev?: readonly unknown[], next?: readonly unknown[]) =>
  !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));

function resetRuntime() {
  rt.slots = [];
  rt.index = 0;
  rt.effects = [];
  rt.effectIndex = 0;
}

function collectElements(node: unknown, out: ElementLike[] = []): ElementLike[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, out);
    return out;
  }
  const el = node as ElementLike;
  if (el.props) {
    out.push(el);
    collectElements(el.props.children, out);
    if (el.props.footer) collectElements(el.props.footer, out);
  }
  return out;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  rt.index = 0;
  rt.effectIndex = 0;
  return Component(props);
}

const tabLibMocks = {
  library: { version: 1 as const, folders: [], tabs: [] as CustomTabDocument[] },
  upsertTab: vi.fn(),
};

const toastMocks = {
  showAppToast: vi.fn(),
};
const upsertCustomWorkout = vi.fn();

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useId: () => 'add-to-workout',
    useRef: <T,>(init: T) => {
      const idx = rt.index++;
      if (!(idx in rt.slots)) rt.slots[idx] = { current: init };
      return rt.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = rt.index++;
      if (!(idx in rt.slots)) {
        rt.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        rt.slots[idx] =
          typeof next === 'function' ? (next as (prev: T) => T)(rt.slots[idx] as T) : next;
      };
      return [rt.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = rt.index++;
      const prev = rt.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        rt.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
  };
});

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: keyof typeof en) => en[key] ?? key,
  }),
}));

vi.mock('../../state/store', () => ({
  usePractice: () => ({ data: createInitialPracticeData(), upsertCustomWorkout }),
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

vi.mock('../../state/useWorkspaceMode', () => ({
  useWorkspaceMode: () => resolveWorkspaceMode({ instrument: 'guitar', profile: 'classic' }),
}));

vi.mock('../../state/tabLibraryDb', () => ({
  useTabLibrary: () => tabLibMocks,
}));

vi.mock('../../tracks/useAvailableSongs', () => ({
  useAvailableSongs: () => ({ extractedJobs: [] }),
}));

vi.mock('../ui/AppToast', () => ({
  showAppToast: (...args: unknown[]) => toastMocks.showAppToast(...args),
}));

vi.mock('../tabBuilder/TabBuilderEditor', () => ({
  TabBuilderEditor: () => null,
}));

vi.mock('../tabs/TabTuningControl', () => ({
  TabTuningControl: () => null,
}));

vi.mock('./WidgetConfigFields', () => ({
  WidgetConfigFields: () => null,
}));

vi.mock('./NumericDraftInput', () => ({
  NumericDraftInput: () => null,
}));

vi.mock('../ui/Primitives', () => ({
  Button: ({ children, ...rest }: Record<string, unknown>) => ({ type: 'button', props: { ...rest, children } }),
  ModalDialog: ({ children, footer, ...rest }: Record<string, unknown>) => ({
    type: 'dialog',
    props: { ...rest, footer, children },
  }),
}));

import { AddToWorkoutDialog } from './AddToWorkoutDialog';
import { BlockEditorModal } from './BlockEditorModal';
import { TabBuilderEditor } from '../tabBuilder/TabBuilderEditor';
import { TabTuningControl } from '../tabs/TabTuningControl';

function makeMultiTrackDoc(): CustomTabDocument {
  let doc = createBlankTabDocument('Master Riff', 'folder-songs', 148);
  doc = {
    ...doc,
    id: 'tab-multi-1',
    artist: 'Metallica',
    folderId: 'folder-songs',
    role: 'rhythm',
    trackName: 'Rhythm Guitar',
    sourceFileName: 'master-riff.gp5',
    autoLetRing: true,
    starred: true,
    capo: 2,
  };
  const rhythmBars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 0, '1/8');
  doc = updateActiveTrackBars(doc, rhythmBars);
  doc = addTrackToDocument(doc, 'Bass Line', 'bass', { tuning: DEFAULT_BASS_TUNING_CONFIG });
  const bassBars = setFretAtCursor(
    doc.bars,
    { barIndex: 0, stepInBar: 0, stringIndex: 3 },
    5,
    '1/4',
    DEFAULT_BASS_TUNING_CONFIG,
  );
  doc = updateActiveTrackBars(doc, bassBars);
  const rhythmTrackId = doc.tracks![0]!.id;
  doc = selectActiveTrack(doc, rhythmTrackId);
  return {
    ...doc,
    tracks: doc.tracks!.map((track, idx) =>
      idx === 0 ? { ...track, capo: 2, autoLetRing: true } : track,
    ),
    capo: 2,
    autoLetRing: true,
  };
}

function makeTimerBlock(): WorkoutBlock {
  return {
    id: 'blk-1',
    exerciseId: 'ex-1',
    title: 'Custom Technique Drill',
    category: 'rhythm',
    mode: 'timer',
    durationMin: 10,
    defaultBpm: 120,
    subdivision: 2,
    beatsPerBar: 4,
    cues: [],
    widget: { type: 'timer' },
  };
}

describe('Linked exercise tempo', () => {
  const study = studyCollection('guitar', key => en[key])[0]!;

  beforeEach(() => {
    resetRuntime();
    upsertCustomWorkout.mockReset();
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each([false, true])('adds a step with tempo override set to %s', (override) => {
    const props = { study, onClose: vi.fn() };
    const render = () => collectElements(renderComponent(AddToWorkoutDialog, props));
    const checkbox = render().find(el => el.props.type === 'checkbox')!;
    expect(checkbox.props.checked).toBe(false);
    if (override) (checkbox.props.onChange as (event: unknown) => void)({ target: { checked: true } });
    const elements = render();
    expect(elements.find(el => el.props.name === 'tempo')?.props.disabled).toBe(!override);
    const form = elements.find(el => el.type === 'form')!;
    vi.stubGlobal('FormData', Map);
    (form.props.onSubmit as (event: unknown) => void)({
      preventDefault: vi.fn(),
      currentTarget: [['duration', '7'], ...(override ? [['tempo', '123']] : [])],
    });
    expect(upsertCustomWorkout.mock.lastCall?.[0].blocks.at(-1)).toMatchObject({
      defaultBpm: override ? 123 : study.bpm,
      durationMin: 7,
      useBlockTempo: override,
      widget: { tempoMode: override ? 'custom' : 'exercise' },
    });
  });

  it.each([false, true])('toggles a configured override from %s without changing the link', (override) => {
    const block = createStudyBlock(study, { useBlockTempo: override, defaultBpm: override ? 132 : study.bpm });
    const props = { block, onClose: vi.fn(), onSave: vi.fn() };
    const render = () => collectElements(renderComponent(BlockEditorModal, props));
    const checkbox = render().find(el => el.props.type === 'checkbox')!;
    expect(checkbox.props.checked).toBe(override);
    (checkbox.props.onChange as (event: unknown) => void)({ target: { checked: !override } });
    const tempo = render().find(el => el.props.ariaLabel === en['builder.tempo'])!;
    expect(tempo.props.disabled).toBe(override);
    expect(tempo.props.value).toBe(study.bpm);
    if (!override) (tempo.props.onCommit as (bpm: number) => void)(123);
    const save = render().find(el => el.props.children === en['common.save'])!;
    (save.props.onClick as () => void)();
    expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({
      libraryExerciseId: study.id,
      defaultBpm: override ? study.bpm : 123,
      useBlockTempo: !override,
      widget: expect.objectContaining({ tempoMode: override ? 'exercise' : 'custom' }),
    }));
  });
});

describe('BlockEditorModal Save to Library (AUD-034)', () => {
  beforeEach(() => {
    resetRuntime();
    tabLibMocks.upsertTab.mockReset();
    toastMocks.showAppToast.mockReset();
    tabLibMocks.library = { version: 1, folders: [], tabs: [] };
  });

  afterEach(() => {
    resetRuntime();
  });

  it('preserves secondary tracks and metadata when editing an existing multi-track tab in BlockEditorModal', () => {
    const multiDoc = makeMultiTrackDoc();
    const originalBassTrack = multiDoc.tracks![1]!;
    tabLibMocks.library = { version: 1, folders: [], tabs: [multiDoc] };

    const props = {
      block: makeTimerBlock(),
      onClose: vi.fn(),
      onSave: vi.fn(),
    };

    // 1. Initial render and load the 2-track tab from library dropdown
    let tree = renderComponent(BlockEditorModal, props);
    let elements = collectElements(tree);
    const loadSelect = elements.find(
      (el) => el.type === 'select' && el.props['aria-label'] === en['ui.loadTab'],
    );
    expect(loadSelect).toBeDefined();
    (loadSelect!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: multiDoc.id },
    });

    // 2. Re-render and edit the active track's bars via TabBuilderEditor
    tree = renderComponent(BlockEditorModal, props);
    elements = collectElements(tree);
    const editor = elements.find((el) => el.type === TabBuilderEditor);
    expect(editor).toBeDefined();
    const editedBars = setFretAtCursor(
      editor!.props.bars as CustomTabDocument['bars'],
      { barIndex: 0, stepInBar: 2, stringIndex: 4 },
      7,
      '1/8',
    );
    (editor!.props.onChangeBars as (bars: CustomTabDocument['bars']) => void)(editedBars);

    // 3. Re-render and click "Save to Library"
    tree = renderComponent(BlockEditorModal, props);
    elements = collectElements(tree);
    const saveButton = elements.find((el) => el.props.children === en['ui.saveLibrary']);
    expect(saveButton).toBeDefined();
    expect(saveButton!.props.disabled).toBe(false);
    (saveButton!.props.onClick as () => void)();

    expect(tabLibMocks.upsertTab).toHaveBeenCalledTimes(1);
    const saved = tabLibMocks.upsertTab.mock.calls[0]![0] as CustomTabDocument;

    // Active track bars updated on both top-level and tracks[0]
    expect(saved.bars[0]!.columns[2]!.notes[0]!.fret).toBe(7);
    expect(saved.tracks).toHaveLength(2);
    expect(saved.activeTrackId).toBe(multiDoc.activeTrackId);
    expect(saved.tracks![0]!.bars[0]!.columns[2]!.notes[0]!.fret).toBe(7);

    // Secondary bass track and all document/track metadata preserved intact
    expect(saved.tracks![1]).toEqual(originalBassTrack);
    expect(saved.artist).toBe('Metallica');
    expect(saved.folderId).toBe('folder-songs');
    expect(saved.sourceFileName).toBe('master-riff.gp5');
    expect(saved.trackName).toBe('Rhythm Guitar');
    expect(saved.role).toBe('rhythm');
    expect(saved.autoLetRing).toBe(true);
    expect(saved.starred).toBe(true);
    expect(saved.capo).toBe(2);
    expect(saved.createdAt).toBe(multiDoc.createdAt);
  });

  it('updates active track tuning and capo cleanly without disturbing secondary tracks', () => {
    const multiDoc = makeMultiTrackDoc();
    tabLibMocks.library = { version: 1, folders: [], tabs: [multiDoc] };
    const dropDPreset = GUITAR_TUNING_PRESETS.find((p) => p.id === '6-drop-d')!;
    const dropDTuning = {
      stringCount: dropDPreset.stringCount,
      presetId: dropDPreset.id,
      midiNotes: [...dropDPreset.midiNotes],
    };
    const props = {
      block: makeTimerBlock(),
      onClose: vi.fn(),
      onSave: vi.fn(),
    };

    // Load 2-track tab from library
    let tree = renderComponent(BlockEditorModal, props);
    const loadSelect = collectElements(tree).find(
      (el) => el.type === 'select' && el.props['aria-label'] === en['ui.loadTab'],
    );
    (loadSelect!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: multiDoc.id },
    });

    // Change tuning via TabTuningControl and capo via TabBuilderEditor
    tree = renderComponent(BlockEditorModal, props);
    const elements = collectElements(tree);
    const tuningControl = elements.find((el) => el.type === TabTuningControl);
    const editor = elements.find((el) => el.type === TabBuilderEditor);
    expect(tuningControl).toBeDefined();
    expect(editor).toBeDefined();
    (tuningControl!.props.onChange as (t: typeof dropDTuning) => void)(dropDTuning);
    (editor!.props.onChangeCapo as (capo: number) => void)(3);

    // Save to Library
    tree = renderComponent(BlockEditorModal, props);
    const saveButton = collectElements(tree).find((el) => el.props.children === en['ui.saveLibrary']);
    (saveButton!.props.onClick as () => void)();

    expect(tabLibMocks.upsertTab).toHaveBeenCalledTimes(1);
    const saved = tabLibMocks.upsertTab.mock.calls[0]![0] as CustomTabDocument;

    expect(saved.tuning).toEqual(dropDTuning);
    expect(saved.capo).toBe(3);
    expect(saved.tracks).toHaveLength(2);
    expect(saved.tracks![0]!.tuning).toEqual(dropDTuning);
    expect(saved.tracks![0]!.capo).toBe(3);
    expect(saved.tracks![0]!.autoLetRing).toBe(true);
    expect(saved.tracks![1]).toEqual(multiDoc.tracks![1]);
    expect(saved.sourceFileName).toBe('master-riff.gp5');
    expect(saved.tuning).not.toEqual(DEFAULT_GUITAR_TUNING_CONFIG);
  });

  it('hides timer option on non-timer blocks and fires onEditLinkedExercise for linked blocks', () => {
    const gallopBlock: WorkoutBlock = {
      ...makeTimerBlock(),
      id: 'blk-gallop',
      widget: { type: 'gallop', patternId: 'gallop', bpm: 130 },
    };
    const tree = renderComponent(BlockEditorModal, {
      block: gallopBlock,
      onClose: vi.fn(),
      onSave: vi.fn(),
    });
    const typeSelect = collectElements(tree).find(
      (el) => el.type === 'select' && el.props.value === 'gallop',
    );
    expect(typeSelect).toBeDefined();
    const options = collectElements(typeSelect!).filter((el) => el.type === 'option');
    expect(options.some((opt) => opt.props.value === 'timer')).toBe(false);

    resetRuntime();
    const onEditLinkedExercise = vi.fn();
    const linkedBlock: WorkoutBlock = {
      ...gallopBlock,
      libraryExerciseId: 'custom-gallop-1',
    };
    const linkedTree = renderComponent(BlockEditorModal, {
      block: linkedBlock,
      onClose: vi.fn(),
      onSave: vi.fn(),
      onEditLinkedExercise,
    });
    const editBtn = collectElements(linkedTree).find(
      (el) => el.props.children === en['builder.editExercise'],
    );
    expect(editBtn).toBeDefined();
    (editBtn!.props.onClick as () => void)();
    expect(onEditLinkedExercise).toHaveBeenCalledWith(linkedBlock);
  });
});
