import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHORD_SPEC } from '../../domain/chordCatalog';
import { fromSequence, newStudy, type Study } from '../../domain/studies';
import { blankTab } from '../../domain/studyTab';
import { resolveStudy } from '../../domain/studyTimeline';
import { createEmptyBar } from '../../domain/tabBars';
import { createInitialPracticeData } from '../../state/storage';
import { TabPlaybackCursorContext } from '../../state/practiceContext';

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, string | number>) => (params ? `${key}:${JSON.stringify(params)}` : key) }),
}));

vi.mock('../../state/store', () => ({
  usePractice: () => ({ data: createInitialPracticeData(), saveStudies: vi.fn() }),
}));

vi.mock('../../state/practiceContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/practiceContext')>();
  return {
    ...actual,
    useSavedTunings: () => [],
  };
});

import { ChordTab } from './ChordTab';
import { CompactTab, CompactTabMeasure } from './CompactTab';

function makeHarmonyStudy(): Study {
  const study = newStudy('guitar', 'study-chord-tab-unit');
  study.harmony = fromSequence(study, {
    id: 'seq-1',
    name: 'Two Chords',
    tuning: study.tuning,
    key: null,
    chords: [
      { id: 'c1', spec: { ...DEFAULT_CHORD_SPEC, rootPc: 0, quality: 'maj7' }, frets: [0, 0, 0, 2, 3, null], overlay: null },
      { id: 'c2', spec: { ...DEFAULT_CHORD_SPEC, rootPc: 7, quality: '7' }, frets: [1, 0, 0, 0, 2, 3], overlay: null },
    ],
  });
  return study;
}

describe('CompactTab & ChordTab accessibility and highlight behavior', () => {
  it('holds the cursor at the barline during playback and restores the precise step on pause', () => {
    const tab = blankTab(makeHarmonyStudy(), 'Two Bars');
    tab.bars = [createEmptyBar(0), createEmptyBar(1)];
    const render = (bar: number, step: number, isPlaying = true) => renderToStaticMarkup(
      <TabPlaybackCursorContext value="bar">
        <CompactTab tab={tab} bar={bar} step={step} isPlaying={isPlaying} />
      </TabPlaybackCursorContext>,
    );
    const first = render(0, 0);
    expect(first).toContain('data-bar-index="0" data-bar-playhead="true"');
    expect(first).not.toContain('<mark');
    expect(render(0, 4)).toEqual(first);
    const next = render(1, 0);
    expect(next).toContain('data-bar-index="1" data-bar-playhead="true"');
    expect(next.match(/data-bar-playhead/g)).toHaveLength(1);
    expect(render(1, 4, false)).toContain('<mark');
    expect(render(1, 4, false)).not.toEqual(render(1, 0, false));
    expect(render(1, -1)).not.toContain('data-bar-playhead');
  });

  it('separates sr-only chord names, omits frets on unvoiced chords, and renders × for dead notes', () => {
    const study = makeHarmonyStudy();
    const tab = blankTab(study, 'Test Tab');
    const measure = tab.bars[0]!;
    measure.columns[0]!.chordName = 'Cmaj7';
    measure.columns[0]!.notes = [
      { stringIndex: 0, fret: 0, midiNote: 64, durationSteps: 4 },
      { stringIndex: 2, fret: 5, midiNote: 60, durationSteps: 4, dead: true },
      { stringIndex: 4, fret: 3, midiNote: 48, durationSteps: 4 },
    ];
    measure.columns[4]!.chordName = 'N.C.';
    measure.columns[4]!.notes = [];

    const html = renderToStaticMarkup(
      createElement(CompactTabMeasure, {
        tab,
        measure,
        index: 0,
        width: 320,
        fingering: false,
        isActive: false,
        activeStep: -1,
        isEnd: true,
        isTouchAnchor: false,
        isSelected: undefined,
        isFocused: false,
        interactive: false,
      }),
    );

    // Leading ' · ' prevents heading + chord concatenation, dead note prints '×', unvoiced omits fret string.
    expect(html).toContain('<span class="sr-only"> · Cmaj7 × 3 × × × 0</span>');
    expect(html).toContain('<span class="sr-only"> · N.C.</span>');
  });

  it('gives ChordTab a distinct region aria-label from default CompactTab bars', () => {
    const study = makeHarmonyStudy();
    const tab = blankTab(study, 'Single Bar');
    const defaultHtml = renderToStaticMarkup(
      createElement(CompactTab, { tab, bar: 0, step: -1 }),
    );
    expect(defaultHtml).toContain('role="region" aria-label="study.bars"');

    const timeline = resolveStudy(study);
    const chordHtml = renderToStaticMarkup(
      createElement(ChordTab, { study, timeline, countIn: false, selected: 0, tempo: 120 }),
    );
    expect(chordHtml).toContain('role="region" aria-label="study.chordTab"');
  });

  it('does not highlight bar 0 step 0 when stopped and selected chord is outside the active bar range', () => {
    const study = makeHarmonyStudy();
    study.tab = blankTab(study, 'Two Bars');
    study.tab.bars = [createEmptyBar(0), createEmptyBar(1)];
    // Active 1-bar slice only covers the first chord (Cmaj7, index 0); G7 (index 1) is outside.
    const timeline = resolveStudy(study, 0, { from: 1, to: 1 });

    // Stopped with selected = 1 (G7 is outside the sliced range): no <mark> highlight.
    const outsideHtml = renderToStaticMarkup(
      createElement(ChordTab, { study, timeline, countIn: false, selected: 1, tempo: 120 }),
    );
    expect(outsideHtml).not.toContain('<mark');

    // Stopped with selected = 0 (Cmaj7 is inside the sliced range): <mark> highlights step 0.
    const insideHtml = renderToStaticMarkup(
      createElement(ChordTab, { study, timeline, countIn: false, selected: 0, tempo: 120 }),
    );
    expect(insideHtml).toContain('<mark');

    // Playing bar 1 even with no matching occurrence: <mark> highlights bar start.
    const playingHtml = renderToStaticMarkup(
      createElement(ChordTab, { study, timeline, playingBar: 1, countIn: false, selected: 1, tempo: 120 }),
    );
    expect(playingHtml).toContain('<mark');
  });
});
