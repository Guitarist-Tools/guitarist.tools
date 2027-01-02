import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { blankTab } from '../../domain/studyTab';
import { newStudy } from '../../domain/studies';
import { createEmptyBar } from '../../domain/tabBars';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../../domain/tuning';
import { translateFromDict, type InterpolationVars } from '../../i18n/loader';
import { en, type TranslationKey } from '../../i18n/locales/en';
import { I18nContext, type I18nContextValue } from '../../i18n/useI18n';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { CompactTab } from '../studies/CompactTab';
import { TabBuilderCanvas } from '../tabBuilder/TabBuilderCanvas';
import { TabArticulationOverlay } from './TabArticulationOverlay';
import { TabPlayer } from './TabPlayer';
import { TabSheetView } from './TabSheetView';

function wrapEn(children: ReactNode) {
  const i18nValue: I18nContextValue = {
    locale: 'en',
    isLoadingLocale: false,
    setLocale: () => undefined,
    t: (key: TranslationKey, vars?: InterpolationVars) => translateFromDict(en, key, vars),
  };
  const baseData = createInitialPracticeData();
  const data = {
    ...baseData,
    exercisePrefs: {
      ...baseData.exercisePrefs,
      tabPlayer: {
        ...baseData.exercisePrefs.tabPlayer,
        loopEnabled: true,
      },
    },
  };
  const practiceValue = {
    data,
    setPedalboard: vi.fn(),
    setCountInEnabled: vi.fn(),
    updateExercisePrefs: vi.fn(),
  } as unknown as PracticeContextValue;

  return createElement(
    I18nContext.Provider,
    { value: i18nValue },
    createElement(PracticeContext.Provider, { value: practiceValue }, children),
  );
}

function makeOffsetBars(startBarNumber: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const bar = createEmptyBar(index, 4, 16);
    bar.barNumber = startBarNumber + index;
    bar.columns[0]!.notes = [{ stringIndex: 0, fret: 12, midiNote: 76, durationSteps: 2 }];
    return bar;
  });
}

function mixedMeterExcerpt() {
  return [
    { ...createEmptyBar(0), beats: undefined, section: 'Intro' },
    createEmptyBar(1, 4, 16, { beatType: 4, bpm: 96, section: 'Verse' }),
    createEmptyBar(2, 3, 12, { section: 'Bridge', bpm: 112 }),
    createEmptyBar(3, 3, 6, { beatType: 8 }),
    createEmptyBar(4, 3, 6, { beatType: 8 }),
    createEmptyBar(5),
  ].map((bar, index) => ({ ...bar, barNumber: 57 + index }));
}

describe('offset barNumber consistency across tab sheet, loop handles, player, and editor canvas', () => {
  it('renders printed bar numbers in TabSheetView column tooltips and loop slider aria-valuetext', () => {
    const bars = makeOffsetBars(57, 16);
    const html = renderToStaticMarkup(
      wrapEn(
        createElement(TabSheetView, {
          bars,
          bpm: 163,
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          activeCursor: { bar: 15, step: 14 },
          matchMap: {},
          loopEnabled: true,
          loopRange: { startBar: 0, startStep: 0, endBar: 15, endStep: 14 },
          isPlaying: false,
          onLoopRangeChange: () => undefined,
          onJumpToPos: () => undefined,
        }),
      ),
    );

    expect(html).toContain('colLaneLooped');
    expect(html).toContain('aria-label="Bar 57"');
    expect(html).toContain('aria-label="Bar 72"');
    expect(html).toContain('Bar 57.1 — click to move cursor, drag to set loop');
    expect(html).toContain('Bar 72.15 — click to move cursor, drag to set loop');
    expect(html).not.toContain('Bar 1.1 —');
    expect(html).not.toContain('Bar 16.15 —');
    expect(html).toContain('aria-valuetext="Bar 57, step 1"');
    expect(html).toContain('aria-valuetext="Bar 72, step 15"');
    expect(html).not.toContain('aria-valuetext="Bar 1, step 1"');
    expect(html).not.toContain('aria-valuetext="Bar 16, step 15"');
  });

  it('renders printed bar numbers in TabBuilderCanvas loop handle aria-valuetext', () => {
    const bars = makeOffsetBars(57, 4);
    const html = renderToStaticMarkup(
      wrapEn(
        createElement(TabBuilderCanvas, {
          id: 'offset-canvas',
          bars,
          baseBpm: 163,
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          cursor: { barIndex: 0, stepInBar: 0, stringIndex: 0 },
          selection: null,
          loopBounds: { startBar: 0, startStep: 0, endBar: 3, endStep: 15 },
          playCursor: null,
          isPlaying: false,
          barValidations: [],
          editingLabelBarIndex: null,
          editingTempoBarIndex: null,
          onSelectCell: () => undefined,
          onSelectionChange: () => undefined,
          onSeekPlayCursor: () => undefined,
          onEditBarLabel: () => undefined,
          onCommitBarLabel: () => undefined,
          onCancelBarLabel: () => undefined,
          onEditBarTempo: () => undefined,
          onCommitBarTempo: () => undefined,
          onCancelBarTempo: () => undefined,
          onBarContextMenu: () => undefined,
          onInspectBarValidation: () => undefined,
          onKeyDown: () => undefined,
        }),
      ),
    );

    expect(html).toContain('aria-valuetext="Bar 57, step 1"');
    expect(html).toContain('aria-valuetext="Bar 60, step 16"');
    expect(html).not.toContain('aria-valuetext="Bar 1, step 1"');
  });

  it('formats TabPlayer loop hint using printed bar numbers on offset tracks', () => {
    const bars = makeOffsetBars(57, 4);
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        wrapEn(
          createElement(TabPlayer, {
            track: {
              id: 'trk-offset',
              name: 'Guitar Solo',
              role: 'lead',
              bpm: 163,
              tuning: DEFAULT_GUITAR_TUNING_CONFIG,
              rawAscii: '',
              bars,
            },
            onUpdateTrack: () => undefined,
          }),
        ),
      ),
    );

    expect(html).toContain('Loop 57.1–60.16.');
    expect(html).toContain('aria-valuetext="Bar 57, step 1"');
    expect(html).toContain('aria-valuetext="Bar 60, step 16"');
    expect(html).not.toContain('colLaneLooped');
    expect(html).not.toContain('measureStaffLooped');
    expect(html).not.toContain('Loop 1.1–1.16.');
  });

  it('keeps a whole synced TAB excerpt highlighted when selected on a longer timeline', () => {
    const bars = makeOffsetBars(57, 2);
    bars[1]!.columns = [];
    const render = (highlightWholeTabLoop: boolean) => renderToStaticMarkup(wrapEn(createElement(TabSheetView, {
      bars, bpm: 120, activeCursor: null, matchMap: {}, loopEnabled: true, isPlaying: false,
      loopRange: { startBar: 0, startStep: 0, endBar: 1, endStep: 15 },
      highlightWholeTabLoop,
      onLoopRangeChange: vi.fn(),
      onJumpToPos: vi.fn(),
    })));
    const synced = render(true);
    expect(synced).toContain('measureStaffLooped');
    expect(synced).toContain('colLaneLooped');
    const standalone = render(false);
    expect(standalone).not.toContain('measureStaffLooped');
    expect(standalone).not.toContain('colLaneLooped');
    expect(standalone).toContain('aria-valuetext="Bar 58, step 16"');
  });

  it('renders printed bar headings in CompactTab for offset excerpts', () => {
    const study = newStudy('guitar', 'compact-offset');
    const bars = makeOffsetBars(57, 4);
    const tab = { ...blankTab(study, 'Solo'), bars };
    const html = renderToStaticMarkup(
      wrapEn(
        createElement(CompactTab, {
          tab,
          bar: 0,
          step: 0,
          range: { from: 0, to: 3 },
          onRange: () => undefined,
        }),
      ),
    );

    expect(html).toContain('<b>Bar 57</b>');
    expect(html).toContain('<b>Bar 60</b>');
    expect(html).not.toContain('<b>Bar 1</b>');
    expect(html).not.toContain('<b>Bar 4</b>');
  });

  it('shows the opening time signature and each meter change in CompactTab', () => {
    const tab = blankTab(newStudy('guitar'), 'Excerpt');
    tab.bars = mixedMeterExcerpt();

    const html = renderToStaticMarkup(wrapEn(createElement(CompactTab, { tab, bar: 1, step: 0 })));
    expect(html).toContain('<b>Bar 57</b> · 4/4 · Intro');
    expect(html).toContain('96 BPM · Verse');
    expect(html.match(/<b>Bar \d+<\/b> · \d+\/\d+/g)).toEqual([
      '<b>Bar 57</b> · 4/4',
      '<b>Bar 59</b> · 3/4',
      '<b>Bar 60</b> · 3/8',
      '<b>Bar 62</b> · 4/4',
    ]);
  });

  it('keeps the opening meter at the TAB clef and marks only changes across system breaks', () => {
    const html = renderToStaticMarkup(wrapEn(createElement(TabSheetView, {
      bars: mixedMeterExcerpt(),
      bpm: 96,
      zoom: 2, // Two bars per system, with changes both within and between systems.
      activeCursor: null,
      matchMap: {},
      loopEnabled: false,
      loopRange: null,
      isPlaying: false,
      onLoopRangeChange: () => undefined,
      onJumpToPos: () => undefined,
    })));

    expect(html.match(/<span>4<\/span><span>4<\/span>/g)).toHaveLength(1);
    expect(html.match(/>\d+\/\d+<\/span>/g)).toEqual(['>3/4</span>', '>3/8</span>', '>4/4</span>']);
    expect(html).toContain('aria-label="Bar 57 · Intro" aria-description="4/4"');
    expect(html).toContain('aria-label="Bar 59 · Bridge · 112 BPM" aria-description="3/4"');
    expect(html).toContain('· ♩=112');
    expect(html).toContain('aria-label="Bar 60" aria-description="3/8"');
    expect(html).toContain('aria-label="Bar 62" aria-description="4/4"');
  });

  it('renders engraved chord symbols at 12.5px scaled cleanly by zoom', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[0]!.chordName = 'Ebmaj7';
    bar.columns[0]!.notes = [{ stringIndex: 0, fret: 7, midiNote: 71, durationSteps: 8 }];

    const html1 = renderToStaticMarkup(
      createElement(TabArticulationOverlay, {
        bar,
        measureWidthPx: 200,
        horizontalPaddingPx: 4,
        rowHeightPx: 15.2,
        stringCount: 6,
        zoom: 1,
      }),
    );
    const html15 = renderToStaticMarkup(
      createElement(TabArticulationOverlay, {
        bar,
        measureWidthPx: 300,
        horizontalPaddingPx: 4,
        rowHeightPx: 15.2 * 1.5,
        stringCount: 6,
        zoom: 1.5,
      }),
    );

    expect(html1).toContain('font-size="12.5"');
    expect(html1).toContain('Ebmaj7');
    expect(html15).toContain('font-size="18.75"');
  });

  it('forwards neighbor lead padding props through TabArticulationOverlay for cross-barline TAB ties', () => {
    const bar0 = createEmptyBar(0, 4, 8);
    bar0.columns[7]!.notes = [{ stringIndex: 0, fret: 7, midiNote: 71, durationSteps: 1 }];
    const bar1 = createEmptyBar(1, 4, 8);
    bar1.columns[0]!.notes = [{ stringIndex: 0, fret: 7, midiNote: 71, durationSteps: 8, tied: true }];

    const withoutPad = renderToStaticMarkup(
      createElement(TabArticulationOverlay, {
        bar: bar0,
        nextBarFirstCol: bar1.columns[0],
        tieTargetBar: bar1,
        tieTargetWidthPx: 200,
        measureWidthPx: 200,
        horizontalPaddingPx: 4,
        rowHeightPx: 15.2,
        stringCount: 6,
        zoom: 1,
      }),
    );
    const withPad = renderToStaticMarkup(
      createElement(TabArticulationOverlay, {
        bar: bar0,
        nextBarFirstCol: bar1.columns[0],
        tieTargetBar: bar1,
        tieTargetWidthPx: 200,
        tieTargetLeadPadPx: 20,
        measureWidthPx: 200,
        horizontalPaddingPx: 4,
        rowHeightPx: 15.2,
        stringCount: 6,
        zoom: 1,
      }),
    );
    expect(withPad).not.toBe(withoutPad);
  });
});
