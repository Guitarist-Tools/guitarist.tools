import { describe, expect, it } from 'vitest';
import {
  advancedHeatmapMetrics,
  DEFAULT_ADVANCED_HEATMAP,
  normalizeAdvancedHeatmapSettings,
  resolveAdvancedHeatmap,
} from './advancedHeatmap';
import {
  buildUnifiedHeatmapSnapshot,
  createUnifiedHeatmapNoteGetter,
  ScaleHeatmapSession,
} from './scaleHeatmap';
import { GUITAR_TUNING_PRESETS } from './tuning';

describe('Advanced free play', () => {
  it('starts on the full neck and ignores legacy masks or invalid settings', () => {
    expect(DEFAULT_ADVANCED_HEATMAP.positionMask).toBe('full-neck');
    expect(normalizeAdvancedHeatmapSettings({ positionMask: 'caged', family: 'bad' }))
      .toEqual(DEFAULT_ADVANCED_HEATMAP);
    expect(normalizeAdvancedHeatmapSettings({ positionMask: 'bass-cell', modeDegree: Infinity }))
      .toEqual(DEFAULT_ADVANCED_HEATMAP);
  });

  it('adapts string pairs, positions and ranges to the current instrument', () => {
    const resolve = (positionMask: string) => resolveAdvancedHeatmap(
      normalizeAdvancedHeatmapSettings({
        category: 'symmetric', symmetricVariant: 'whole-tone', positionMask,
        positionIndex: 7, fretMin: 20, fretMax: 24,
      }),
      6, 22,
    );
    expect(resolve('horizontal').mask).toEqual({ kind: 'horizontal', stringIndices: [2, 3] });
    expect(resolve('berklee').mask).toEqual({ kind: 'berklee', positionIndex: 1 });
    expect(resolve('3nps').mask).toEqual({ kind: '3nps', positionIndex: 1 });
    expect(resolve('fret-range').mask).toEqual({ kind: 'fret-range', minFret: 19, maxFret: 22 });
  });

  it('shows exactly three notes per string on an alternate tuning', () => {
    const tuning = GUITAR_TUNING_PRESETS.find((p) => p.id === '7-drop-a')!;
    const { collection, mask } = resolveAdvancedHeatmap({
      ...DEFAULT_ADVANCED_HEATMAP, positionMask: '3nps', family: 'melodic-minor', modeDegree: 7,
    }, 7, 24);
    const getNote = createUnifiedHeatmapNoteGetter({
      collection, mask, tuning: { ...tuning, presetId: tuning.id }, numFrets: 24,
      labelMode: 'notes', snapshot: buildUnifiedHeatmapSnapshot({}, collection),
    });
    for (const [index, midi] of tuning.midiNotes.entries()) {
      const cells = Array.from({ length: 25 }, (_, fret) => getNote(index, fret, midi + fret));
      expect(cells.filter(Boolean)).toHaveLength(3);
    }
  });

  it('counts chromatic approaches in the distribution without grading or changing degree coverage', () => {
    const { collection, mask } = resolveAdvancedHeatmap(DEFAULT_ADVANCED_HEATMAP, 6, 24);
    const session = new ScaleHeatmapSession();
    for (const [i, midi] of [60, 61, 62, 61, 72].entries()) {
      session.recordOnset(i * 200);
      session.recordPitchSample(midi, i * 200);
      session.recordPitchSample(midi, i * 200 + 40);
    }
    const snapshot = buildUnifiedHeatmapSnapshot(session.getCountsByMidi(), collection);
    expect(snapshot.countsByPitchClass).toEqual({ 0: 2, 1: 2, 2: 1 });
    expect(advancedHeatmapMetrics(snapshot)).toEqual({
      attempts: 5, coverageCompleted: 2, coverageTotal: 7,
    });
    const note = createUnifiedHeatmapNoteGetter({
      collection, mask, snapshot, labelMode: 'notes', freePlay: true,
    })(1, 2, 61);
    expect(note?.heatTone).not.toBe('outside');
    expect(note?.tooltipDetail).toContain('2× (40%)');
  });
});
