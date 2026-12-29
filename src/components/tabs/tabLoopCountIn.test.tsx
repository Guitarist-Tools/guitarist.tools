import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabMetronomeConfig } from '../../audio/guitarSynth';
import {
  createInitialSpeedRampState,
  TAB_SPEED_RAMP_BOUNDS,
} from '../../domain/speedRamp';
import { createEmptyBar } from '../../domain/tabBars';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../../domain/tuning';
import { I18nProvider } from '../../i18n/I18nProvider';
import { ShortcutHelpContext } from '../layout/shortcutHelpContext';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { MobileTabToolbar } from '../tabBuilder/MobileTabToolbar';
import { MobileTabPlaybackPanel } from '../tabBuilder/MobileTabToolbarPanels';
import { TabBuilderEditor } from '../tabBuilder/TabBuilderEditor';
import { TabPlayer } from './TabPlayer';
import {
  applyCountInBeatsSelection,
  createTabLoopMetronomeConfig,
  preserveTabLoopMetronomeFlags,
  syncLiveLoopRangeChange,
} from './tabMetronomeConfig';

const capturedMetronomeProps: Array<{
  value: TabMetronomeConfig;
  countInStatus?: { beat: number; total: number } | null;
  onChange: (next: TabMetronomeConfig) => void;
}> = [];

vi.mock('./MetronomePopoverControl', async () => {
  const actual = await vi.importActual<typeof import('./MetronomePopoverControl')>(
    './MetronomePopoverControl',
  );
  return {
    ...actual,
    MetronomePopoverControl: (props: Parameters<typeof actual.MetronomePopoverControl>[0]) => {
      capturedMetronomeProps.push({
        value: props.value,
        countInStatus: props.countInStatus,
        onChange: props.onChange,
      });
      return actual.MetronomePopoverControl(props);
    },
  };
});

function createPracticeCtx() {
  const base = createInitialPracticeData();
  const data = {
    ...base,
    trackStudio: {
      ...base.trackStudio,
      countInEnabled: true,
    },
    exercisePrefs: {
      ...base.exercisePrefs,
      tabPlayer: {
        ...base.exercisePrefs.tabPlayer,
        metronomeEnabled: false,
        metronomeCountInBeats: 4,
      },
    },
  };
  const setCountInEnabled = vi.fn();
  const updateExercisePrefs = vi.fn();
  const ctx = {
    data,
    setPedalboard: vi.fn(),
    setCountInEnabled,
    updateExercisePrefs,
    setTabPractice: vi.fn(),
    logBpm: vi.fn(),
  } as unknown as PracticeContextValue;
  return { ctx, setCountInEnabled, updateExercisePrefs };
}

describe('Tabs loop count-in across MetronomePopoverControl, TabBuilderEditor, TabPlayer, and MobileTabToolbar', () => {
  beforeEach(() => {
    capturedMetronomeProps.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applyCountInBeatsSelection preserves muted click when countInWithoutClick is true and enables click otherwise', () => {
    const withIndependentCountIn: TabMetronomeConfig = {
      enabled: false,
      beatsPerBar: 0,
      countInBeats: 0,
      countInWithoutClick: true,
      countInOnLoop: true,
    };
    expect(applyCountInBeatsSelection(withIndependentCountIn, 4)).toEqual({
      ...withIndependentCountIn,
      enabled: false,
      countInBeats: 4,
    });
    expect(applyCountInBeatsSelection(withIndependentCountIn, 25)).toEqual({
      ...withIndependentCountIn,
      enabled: false,
      countInBeats: 16,
    });
    expect(applyCountInBeatsSelection(withIndependentCountIn, -3)).toEqual({
      ...withIndependentCountIn,
      enabled: false,
      countInBeats: 0,
    });

    const legacyWithoutFlag: TabMetronomeConfig = {
      enabled: false,
      beatsPerBar: 4,
      countInBeats: 0,
    };
    expect(applyCountInBeatsSelection(legacyWithoutFlag, 4)).toEqual({
      ...legacyWithoutFlag,
      enabled: true,
      countInBeats: 4,
    });
    expect(applyCountInBeatsSelection(legacyWithoutFlag, 0)).toEqual({
      ...legacyWithoutFlag,
      enabled: false,
      countInBeats: 0,
    });
  });

  it('createTabLoopMetronomeConfig and preserveTabLoopMetronomeFlags always enforce countInOnLoop and countInWithoutClick', () => {
    const initial = createTabLoopMetronomeConfig({
      enabled: false,
      beatsPerBar: 0,
      countInEnabled: true,
      savedCountInBeats: 4,
    });
    expect(initial).toMatchObject({
      enabled: false,
      beatsPerBar: 0,
      countInBeats: 4,
      countInWithoutClick: true,
      countInOnLoop: true,
    });

    const updated = preserveTabLoopMetronomeFlags({
      enabled: false,
      beatsPerBar: 4,
      countInBeats: 8,
    });
    expect(updated).toEqual({
      enabled: false,
      beatsPerBar: 4,
      countInBeats: 8,
      countInWithoutClick: true,
      countInOnLoop: true,
    });

    const explicitOff = preserveTabLoopMetronomeFlags({
      enabled: false,
      beatsPerBar: 4,
      countInBeats: 4,
      countInOnLoop: false,
    });
    expect(explicitOff.countInOnLoop).toBe(false);
    expect(explicitOff.countInWithoutClick).toBe(true);

    const defaultOff = preserveTabLoopMetronomeFlags(
      { enabled: false, beatsPerBar: 4, countInBeats: 4 },
      false,
    );
    expect(defaultOff.countInOnLoop).toBe(false);
    expect(defaultOff.countInWithoutClick).toBe(true);
  });

  it('syncLiveLoopRangeChange snaps cursor and restarts playback WITH count-in when outside the loop', () => {
    const setLoop = vi.fn();
    const start = vi.fn();
    const onResetMatch = vi.fn();
    const onPublishCursor = vi.fn();
    const nextRange = { startBar: 2, startStep: 4, endBar: 3, endStep: 7 };

    const restarted = syncLiveLoopRangeChange({
      engine: { setLoop, start },
      currentCursor: { bar: 0, step: 0 },
      nextRange,
      onResetMatch,
      onPublishCursor,
    });

    expect(restarted).toBe(true);
    expect(setLoop).toHaveBeenCalledWith(true, nextRange);
    expect(onResetMatch).toHaveBeenCalledOnce();
    expect(onPublishCursor).toHaveBeenCalledWith({ bar: 2, step: 4 });
    expect(start).toHaveBeenCalledWith({ bar: 2, step: 4 });
    expect(start.mock.calls[0]?.[1]).toBeUndefined();

    // When cursor is already inside the loop, do not restart playback mid-pass.
    setLoop.mockClear();
    start.mockClear();
    onResetMatch.mockClear();
    onPublishCursor.mockClear();

    const stayed = syncLiveLoopRangeChange({
      engine: { setLoop, start },
      currentCursor: { bar: 2, step: 6 },
      nextRange,
      onResetMatch,
      onPublishCursor,
    });

    expect(stayed).toBe(false);
    expect(setLoop).toHaveBeenCalledWith(true, nextRange);
    expect(start).not.toHaveBeenCalled();
    expect(onPublishCursor).not.toHaveBeenCalled();
  });

  it('TabPlayer and TabBuilderEditor enable countInOnLoop and countInWithoutClick and persist muted-click count-in edits', () => {
    const { ctx, updateExercisePrefs, setCountInEnabled } = createPracticeCtx();
    const bars = [createEmptyBar(0, 8, 4), createEmptyBar(1, 8, 4)];

    const playerHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          PracticeContext.Provider,
          { value: ctx },
          createElement(
            I18nProvider,
            null,
            createElement(TabPlayer, {
              track: {
                id: 'trk-loop-countin',
                name: 'Lead',
                role: 'lead',
                bpm: 120,
                tuning: DEFAULT_GUITAR_TUNING_CONFIG,
                bars,
                rawAscii: '',
              },
              onUpdateTrack: vi.fn(),
            }),
          ),
        ),
      ),
    );
    expect(playerHtml).toContain('+4');
    expect(capturedMetronomeProps.length).toBeGreaterThanOrEqual(1);
    const playerMet = capturedMetronomeProps[0]!;
    expect(playerMet.value).toMatchObject({
      enabled: false,
      countInBeats: 4,
      countInWithoutClick: true,
      countInOnLoop: true,
    });
    playerMet.onChange(applyCountInBeatsSelection(playerMet.value, 8));
    expect(updateExercisePrefs).toHaveBeenCalledWith('tabPlayer', {
      metronomeEnabled: false,
      metronomeBeatsPerBar: playerMet.value.beatsPerBar,
      metronomeCountInBeats: 8,
    });
    expect(setCountInEnabled).not.toHaveBeenCalled();

    capturedMetronomeProps.length = 0;
    updateExercisePrefs.mockClear();

    const builderHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          ShortcutHelpContext.Provider,
          { value: { open: vi.fn(), register: () => () => {}, hasScope: () => false } },
          createElement(
            PracticeContext.Provider,
            { value: ctx },
            createElement(
              I18nProvider,
              null,
              createElement(TabBuilderEditor, {
                bars,
                bpm: 120,
                tuning: DEFAULT_GUITAR_TUNING_CONFIG,
                onChangeBars: vi.fn(),
                onChangeBpm: vi.fn(),
              }),
            ),
          ),
        ),
      ),
    );
    expect(builderHtml).toContain('+4');
    expect(capturedMetronomeProps.length).toBeGreaterThanOrEqual(1);
    const builderMet = capturedMetronomeProps[0]!;
    expect(builderMet.value).toMatchObject({
      enabled: false,
      countInBeats: 4,
      countInWithoutClick: true,
      countInOnLoop: true,
    });
    builderMet.onChange(applyCountInBeatsSelection(builderMet.value, 0));
    expect(updateExercisePrefs).toHaveBeenCalledWith('tabPlayer', {
      metronomeEnabled: false,
      metronomeBeatsPerBar: builderMet.value.beatsPerBar,
      metronomeCountInBeats: 0,
    });
    expect(setCountInEnabled).toHaveBeenCalledWith(false);
  });

  it('MobileTabToolbar surfaces the live count-in pill while MobileTabPlaybackPanel suppresses duplicate drawer pills', () => {
    const { ctx } = createPracticeCtx();
    const speedRampConfig = {
      enabled: false,
      startValue: 75,
      targetValue: 100,
      stepValue: 5,
      passesPerStep: 2,
      minAccuracyPct: 0,
    };
    const commonProps = {
      isPlaying: true,
      canStop: true,
      loopEnabled: true,
      metronome: {
        enabled: false,
        beatsPerBar: 0,
        countInBeats: 4,
        countInWithoutClick: true,
        countInOnLoop: true,
      },
      countInStatus: { beat: 2, total: 4 },
      bpm: 120,
      speedRatio: 1,
      speedRampConfig,
      speedRampState: createInitialSpeedRampState(speedRampConfig, TAB_SPEED_RAMP_BOUNDS),
      volume: 0.85,
      sections: [],
      activeDuration: '1/8' as const,
      activeNote: null,
      activeColumnPm: false,
      activeBar: createEmptyBar(0, 8, 4),
      selection: null,
      selectionSummary: null,
      autoAdvance: true,
      guitarInputEnabled: false,
      guitarInputNoteLabel: null,
      matchEnabled: false,
      matchConnecting: false,
      matchInputLabel: 'Mic',
      matchDriverLabel: null,
      matchNoteLabel: null,
      matchHitCount: 0,
      matchTotalCount: 0,
      matchAccuracyPct: 0,
      matchLoopPass: 1,
      canUndo: false,
      canRedo: false,
      canvasId: 'tab-canvas',
      onTogglePlay: vi.fn(),
      onStop: vi.fn(),
      onToggleLoop: vi.fn(),
      onToggleMatch: vi.fn(),
      onChangeMetronome: vi.fn(),
      onChangeBpm: vi.fn(),
      onChangeSpeedRatio: vi.fn(),
      onChangeSpeedRamp: vi.fn(),
      onResetSpeedRamp: vi.fn(),
      onChangeVolume: vi.fn(),
      onJumpToSection: vi.fn(),
      timeSignature: '4/4',
      onChangeTimeSig: vi.fn(),
      onOpenPedalboard: vi.fn(),
      onSelectDuration: vi.fn(),
      onToggleDotted: vi.fn(),
      onToggleTriplet: vi.fn(),
      onToggleTechnique: vi.fn(),
      onSetBendSemitones: vi.fn(),
      onSetBendStyle: vi.fn(),
      onToggleDeadNote: vi.fn(),
      onToggleGhostNote: vi.fn(),
      onToggleLetRing: vi.fn(),
      onToggleAccent: vi.fn(),
      onToggleTie: vi.fn(),
      onClearSelectionOrNote: vi.fn(),
      onToggleAutoAdvance: vi.fn(),
      onToggleGuitarInput: vi.fn(),
      onOpenCommandPalette: vi.fn(),
      onOpenShortcuts: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
    };

    const toolbarHtml = renderToStaticMarkup(
      createElement(
        PracticeContext.Provider,
        { value: ctx },
        createElement(I18nProvider, null, createElement(MobileTabToolbar, commonProps)),
      ),
    );
    expect(toolbarHtml).toContain('data-mobile-tab-toolbar-status="true"');
    expect(toolbarHtml).toContain('Count-in 2/4');

    capturedMetronomeProps.length = 0;
    const panelHtml = renderToStaticMarkup(
      createElement(
        PracticeContext.Provider,
        { value: ctx },
        createElement(
          I18nProvider,
          null,
          createElement(MobileTabPlaybackPanel, {
            ...commonProps,
            speedPct: 100,
            speedSliderId: 'speed-slider',
          }),
        ),
      ),
    );
    expect(capturedMetronomeProps).toHaveLength(1);
    expect(capturedMetronomeProps[0]!.countInStatus).toBeNull();
    expect(panelHtml).not.toContain('Count-in 2/4');
    expect(panelHtml).not.toContain('role="status"');
  });

  it('TabPlayer and TabBuilderEditor honor global countInOnLoopDefault: false and allow per-tab override', () => {
    const { ctx: baseCtx, updateExercisePrefs } = createPracticeCtx();
    const ctx = {
      ...baseCtx,
      data: {
        ...baseCtx.data,
        exercisePrefs: {
          ...baseCtx.data.exercisePrefs,
          tabPlayer: {
            ...baseCtx.data.exercisePrefs.tabPlayer,
            countInOnLoopDefault: false,
          },
        },
      },
    } as PracticeContextValue;
    const bars = [createEmptyBar(0, 8, 4), createEmptyBar(1, 8, 4)];

    renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          PracticeContext.Provider,
          { value: ctx },
          createElement(
            I18nProvider,
            null,
            createElement(TabPlayer, {
              track: {
                id: 'trk-default-off',
                name: 'Rhythm',
                role: 'rhythm',
                bpm: 120,
                tuning: DEFAULT_GUITAR_TUNING_CONFIG,
                bars,
                rawAscii: '',
              },
              onUpdateTrack: vi.fn(),
            }),
          ),
        ),
      ),
    );
    const playerMet = capturedMetronomeProps[0]!;
    expect(playerMet.value.countInOnLoop).toBe(false);
    playerMet.onChange({ ...applyCountInBeatsSelection(playerMet.value, 8), countInOnLoop: undefined });
    expect(updateExercisePrefs).toHaveBeenCalled();

    capturedMetronomeProps.length = 0;
    renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          ShortcutHelpContext.Provider,
          { value: { open: vi.fn(), register: () => () => {}, hasScope: () => false } },
          createElement(
            PracticeContext.Provider,
            { value: ctx },
            createElement(
              I18nProvider,
              null,
              createElement(TabBuilderEditor, {
                bars,
                bpm: 120,
                tuning: DEFAULT_GUITAR_TUNING_CONFIG,
                onChangeBars: vi.fn(),
                onChangeBpm: vi.fn(),
              }),
            ),
          ),
        ),
      ),
    );
    expect(capturedMetronomeProps[0]!.value.countInOnLoop).toBe(false);

    capturedMetronomeProps.length = 0;
    renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          ShortcutHelpContext.Provider,
          { value: { open: vi.fn(), register: () => () => {}, hasScope: () => false } },
          createElement(
            PracticeContext.Provider,
            { value: ctx },
            createElement(
              I18nProvider,
              null,
              createElement(TabBuilderEditor, {
                bars,
                bpm: 120,
                tuning: DEFAULT_GUITAR_TUNING_CONFIG,
                countInOnLoop: true,
                onChangeBars: vi.fn(),
                onChangeBpm: vi.fn(),
              }),
            ),
          ),
        ),
      ),
    );
    expect(capturedMetronomeProps[0]!.value.countInOnLoop).toBe(true);
  });
});
