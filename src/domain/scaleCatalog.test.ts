import { describe, expect, it } from 'vitest';
import { BendIntonationTracker, createBendPrompt } from './bending';
import {
  build3NpsPositionCells,
  createUnifiedFretNoteGetter,
} from './fretboardModel';
import { buildLegatoSteps } from './legato';
import { resolveWorkspaceMode } from './modes/specs';
import {
  createBlockFromPresetId,
  formatWidgetSummary,
  getVisibleExercisePresets,
} from './routineWidgets';
import {
  type HarmonicSelection,
  normalizeHarmonicSelection,
  PENTATONIC_SCALES,
  resolveChordToneControls,
  resolveHarmonicCollection,
} from './scaleCatalog';
import {
  buildUnifiedHeatmapSnapshot,
  createUnifiedHeatmapNoteGetter,
} from './scaleHeatmap';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  DEFAULT_GUITAR_TUNING_CONFIG,
  getDefaultTuningForInstrument,
  getDefaultTuningForStringCount,
} from './tuning';

describe('scaleCatalog: parent-family modes, symmetric, pentatonics, bebop, and enharmonic spelling', () => {
  it.each<{ scale: HarmonicSelection; expected: string[] }>([
    { scale: { kind: 'family-mode', family: 'melodic-minor', modeDegree: 7, parentRootPc: 5 },
      expected: ['1', '3', 'b5', 'b7', 'b9', '#9', 'b13'] },
    { scale: { kind: 'family-mode', family: 'harmonic-minor', modeDegree: 7, parentRootPc: 3 },
      expected: ['1', 'b3', 'b5', 'bb7', 'b9', 'b11', 'b13'] },
    { scale: { kind: 'symmetric', variant: 'whole-tone', collectionIndex: 1 },
      expected: ['1', '3', '#5', 'b7', '9', '#11'] },
    { scale: { kind: 'pentatonic', variant: 'iwato', rootPc: 2 },
      expected: ['1', 'b5', 'b7', 'b9', '11'] },
    { scale: { kind: 'bebop-blues', variant: 'dominant-bebop', rootPc: 0 },
      expected: ['1', '3', '5', 'b7', '7', '9', '11', '13'] },
    { scale: { kind: 'bebop-blues', variant: 'major-blues', rootPc: 0 },
      expected: ['1', 'b3', '3', '5', '9', '13'] },
  ])('offers one chord button per spelled degree in $scale', ({ scale, expected }) => {
    const collection = resolveHarmonicCollection(scale);
    const { chips } = resolveChordToneControls(collection, []);
    expect(chips.map((chip) => chip.id)).toEqual(expected);
    expect(new Set(chips.map((chip) => chip.semitone))).toEqual(new Set(collection.intervals));
  });

  it('restores old selections using the available spelling and ignores unavailable pitches', () => {
    const collection = resolveHarmonicCollection({
      kind: 'family-mode', family: 'melodic-minor', modeDegree: 7, parentRootPc: 5,
    });
    expect(resolveChordToneControls(collection, ['b3', '#9', '5']).highlightedDegrees).toEqual(['#9']);
    expect(resolveChordToneControls(collection, ['5']).highlightedDegrees).toEqual([]);
  });

  it('rotates F Melodic Minor to its 7th mode (E Altered) on the exact same pitch classes with contextual spelling', () => {
    const fMelodic = resolveHarmonicCollection({
      kind: 'family-mode',
      parentRootPc: 5, // F
      family: 'melodic-minor',
      modeDegree: 1,
    });
    expect(fMelodic.displayTitle).toBe('F Melodic Minor');
    expect(fMelodic.pitchClasses.map((pc) => fMelodic.noteNameByPc.get(pc))).toEqual([
      'F',
      'G',
      'A♭',
      'B♭',
      'C',
      'D',
      'E',
    ]);

    const eAltered = resolveHarmonicCollection({
      kind: 'family-mode',
      parentRootPc: 5, // F
      family: 'melodic-minor',
      modeDegree: 7,
    });
    expect(eAltered.rootPc).toBe(4); // E
    expect(eAltered.displayTitle).toBe('E Altered (Super Locrian)');
    expect(eAltered.parentTitle).toBe('Mode 7 of F Melodic Minor');
    expect(eAltered.pitchClassSet).toEqual(fMelodic.pitchClassSet);
    expect(eAltered.degreeLabelByPc.get(4)).toBe('1');
    expect(eAltered.degreeLabelByPc.get(8)).toBe('3');
    expect(eAltered.degreeLabelByPc.get(2)).toBe('♭7');
    expect(eAltered.degreeLabelByPc.get(7)).toBe('♯9');
    expect(eAltered.noteNameByPc.get(8)).toBe('G♯');
    expect(eAltered.noteNameByPc.get(2)).toBe('D');
  });

  it('spells C Dominant Bebop with both Bb and B and supports symmetric and Japanese pentatonic catalogs', () => {
    const cBebop = resolveHarmonicCollection({
      kind: 'bebop-blues',
      variant: 'dominant-bebop',
      rootPc: 0, // C
    });
    expect(cBebop.noteNameByPc.get(10)).toBe('B♭');
    expect(cBebop.noteNameByPc.get(11)).toBe('B');
    expect(cBebop.degreeLabelByPc.get(10)).toBe('♭7');
    expect(cBebop.degreeLabelByPc.get(11)).toBe('7');

    const wt0 = resolveHarmonicCollection({ kind: 'symmetric', variant: 'whole-tone', collectionIndex: 0 });
    const wt1 = resolveHarmonicCollection({ kind: 'symmetric', variant: 'whole-tone', collectionIndex: 1 });
    expect(wt0.pitchClassSet.size).toBe(6);
    expect(wt1.pitchClassSet.size).toBe(6);
    expect([...wt0.pitchClassSet].some((pc) => wt1.pitchClassSet.has(pc))).toBe(false);

    const dim2 = resolveHarmonicCollection({ kind: 'symmetric', variant: 'diminished-hw', collectionIndex: 2 });
    expect(dim2.pitchClassSet.size).toBe(8);
    expect(dim2.parentTitle).toBe('Collection 3 of 3');

    expect(PENTATONIC_SCALES.ryukyu.formula).toBe('1 3 4 5 7');
    expect(PENTATONIC_SCALES.iwato.intervals).toEqual([0, 1, 5, 6, 10]);
    expect(PENTATONIC_SCALES.kumoi.intervals).toEqual([0, 2, 3, 7, 9]);
    expect(PENTATONIC_SCALES['inaka-bushi'].intervals).toEqual([0, 1, 5, 7, 10]);
  });

  it('sanitizes malformed HarmonicSelection payloads safely', () => {
    expect(normalizeHarmonicSelection(null)).toEqual({
      kind: 'family-mode',
      parentRootPc: 0,
      family: 'major',
      modeDegree: 1,
    });
    expect(
      normalizeHarmonicSelection({ kind: 'family-mode', parentRootPc: -1, family: 'invalid', modeDegree: 99 }),
    ).toEqual({
      kind: 'family-mode',
      parentRootPc: 11,
      family: 'major',
      modeDegree: 7,
    });
    expect(
      normalizeHarmonicSelection({ kind: 'symmetric', variant: 'whole-tone', collectionIndex: 5 }),
    ).toMatchObject({ kind: 'symmetric', variant: 'whole-tone', collectionIndex: 1 });
    expect(
      normalizeHarmonicSelection({ kind: 'pentatonic', variant: 'toString', rootPc: 0 }),
    ).toEqual({ kind: 'pentatonic', variant: 'major', rootPc: 0 });
    expect(
      normalizeHarmonicSelection({ kind: 'bebop-blues', variant: 'constructor', rootPc: 0 }),
    ).toEqual({ kind: 'bebop-blues', variant: 'dominant-bebop', rootPc: 0 });
  });

  it('preserves sharp-key mode rotations and sharp minor spellings without duplicate letters', () => {
    const fSharpMinor = resolveHarmonicCollection({
      kind: 'family-mode',
      parentRootPc: 9, // A Major
      family: 'major',
      modeDegree: 6,
    });
    expect(fSharpMinor.rootName).toBe('F♯');
    expect(fSharpMinor.pitchClasses.map((pc) => fSharpMinor.noteNameByPc.get(pc))).toEqual([
      'F♯',
      'G♯',
      'A',
      'B',
      'C♯',
      'D',
      'E',
    ]);

    const cSharpMinor = resolveHarmonicCollection({
      kind: 'family-mode',
      parentRootPc: 4, // E Major
      family: 'major',
      modeDegree: 6,
    });
    expect(cSharpMinor.rootName).toBe('C♯');
    expect(cSharpMinor.pitchClasses.map((pc) => cSharpMinor.noteNameByPc.get(pc))).toEqual([
      'C♯',
      'D♯',
      'E',
      'F♯',
      'G♯',
      'A',
      'B',
    ]);

    const fSharpLocrian = resolveHarmonicCollection({
      kind: 'family-mode',
      parentRootPc: 7, // G Major
      family: 'major',
      modeDegree: 7,
    });
    expect(fSharpLocrian.rootName).toBe('F♯');
    expect(fSharpLocrian.pitchClasses.map((pc) => fSharpLocrian.noteNameByPc.get(pc))).toEqual([
      'F♯',
      'G',
      'A',
      'B',
      'C',
      'D',
      'E',
    ]);

    const fSharpHarmMinor = resolveHarmonicCollection({
      kind: 'family-mode',
      parentRootPc: 6, // F# Harmonic Minor
      family: 'harmonic-minor',
      modeDegree: 1,
    });
    expect(fSharpHarmMinor.rootName).toBe('F♯');
    expect(fSharpHarmMinor.pitchClasses.map((pc) => fSharpHarmMinor.noteNameByPc.get(pc))).toEqual([
      'F♯',
      'G♯',
      'A',
      'B',
      'C♯',
      'D',
      'E♯',
    ]);

    const wtExplicit = resolveHarmonicCollection({
      kind: 'symmetric',
      variant: 'whole-tone',
      collectionIndex: 0,
      rootPc: 1,
    });
    expect(wtExplicit.parentTitle).toBe('Collection 2 of 2');
  });
});

describe('unified 3-layer fretboard model, 24-fret heatmap, and 4–8 string drills', () => {
  it('highlights selected chord tones (3, b7, #9) on E Altered while dimming remaining scale tones through fret 24', () => {
    const getNote = createUnifiedFretNoteGetter({
      harmonic: { kind: 'family-mode', parentRootPc: 5, family: 'melodic-minor', modeDegree: 7 },
      mask: { kind: 'full-neck' },
      overlay: { kind: 'chord-tones', highlightedDegrees: ['3', 'b7', '#9'] },
      labelMode: 'notes',
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
      numFrets: 24,
    });

    // High e string (E4 = 64): fret 4 = G#4 (3rd -> highlight), fret 10 = D5 (b7 -> highlight), fret 24 = E6 (root not highlighted -> dimmed)
    expect(getNote(0, 4, 68)).toMatchObject({ label: 'G♯', tier: 'highlight' });
    expect(getNote(0, 10, 74)).toMatchObject({ label: 'D', tier: 'highlight' });
    expect(getNote(0, 3, 67)).toMatchObject({ label: 'G', tier: 'highlight' }); // #9
    expect(getNote(0, 24, 88)).toMatchObject({ label: 'E', tier: 'dimmed' });
  });

  it('builds 3NPS cells, unified heatmaps, and legato 3NPS patterns cleanly on 4- and 5-string bass', () => {
    const eMinor = resolveHarmonicCollection({
      kind: 'family-mode',
      parentRootPc: 7, // G major -> mode 6 = E Aeolian
      family: 'major',
      modeDegree: 6,
    });

    const bassCells = build3NpsPositionCells(eMinor, 0, DEFAULT_BASS_TUNING_CONFIG, 24);
    expect(bassCells.size).toBe(12); // 4 strings × 3 notes per string

    const snap = buildUnifiedHeatmapSnapshot({ 28: 4, 31: 2, 29: 1 }, eMinor);
    expect(snap.inScaleCount).toBe(6);
    expect(snap.outsideScaleCount).toBe(1);

    const heatmapGetter = createUnifiedHeatmapNoteGetter({
      collection: eMinor,
      mask: { kind: 'full-neck' },
      labelMode: 'notes',
      tuning: DEFAULT_BASS_TUNING_CONFIG,
      numFrets: 24,
      snapshot: snap,
    });
    expect(heatmapGetter(3, 0, 28)?.heatTone).toBe('in-scale');
    expect(heatmapGetter(3, 1, 29)?.heatTone).toBe('outside');

    const bass4Legato = buildLegatoSteps('scale-3nps', 5, 1, DEFAULT_BASS_TUNING_CONFIG);
    expect(bass4Legato).toHaveLength(12);
    expect(bass4Legato.every((s) => s.stringIndex >= 0 && s.stringIndex < 4)).toBe(true);

    const bass5Legato = buildLegatoSteps('scale-3nps', 5, 1, getDefaultTuningForInstrument('bass', 5));
    expect(bass5Legato).toHaveLength(15);

    const guitar7Legato = buildLegatoSteps('scale-3nps', 5, 2, getDefaultTuningForStringCount(7));
    expect(guitar7Legato).toHaveLength(21);

    const guitar8Legato = buildLegatoSteps('scale-3nps', 5, 2, getDefaultTuningForStringCount(8));
    expect(guitar8Legato).toHaveLength(24);
  });

  it('supports bass-guide, classic, and voicingGrips overlays in createUnifiedFretNoteGetter', () => {
    const bassGuideGetter = createUnifiedFretNoteGetter({
      harmonic: { kind: 'family-mode', parentRootPc: 0, family: 'major', modeDegree: 1 },
      mask: { kind: 'full-neck' },
      overlay: { kind: 'bass-guide', showRoot5thOctave: true, showGuideTones: true },
      labelMode: 'notes',
      tuning: DEFAULT_BASS_TUNING_CONFIG,
      numFrets: 24,
    });
    // String 2 = A1 (33): fret 3 = C2 (root), fret 7 = E2 (3rd -> highlight), fret 10 = G2 (5th -> accent), fret 5 = D2 (dimmed)
    expect(bassGuideGetter(2, 3, 36)?.tier).toBe('root');
    expect(bassGuideGetter(2, 7, 40)?.tier).toBe('highlight');
    expect(bassGuideGetter(2, 10, 43)?.tier).toBe('accent');
    expect(bassGuideGetter(2, 5, 38)?.tier).toBe('dimmed');

    const gripGetter = createUnifiedFretNoteGetter({
      harmonic: { kind: 'family-mode', parentRootPc: 0, family: 'major', modeDegree: 1 },
      mask: { kind: 'fret-range', minFret: 10, maxFret: 2 },
      overlay: {
        kind: 'classic',
        scaleType: 'major',
        showPentatonic: true,
        showTriads: true,
        showBlueNote: false,
      },
      labelMode: 'notes',
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
      voicingGrips: [{ stringIndex: 0, fret: 3 }],
    });
    // Ordered/clamped fret-range [10, 10] still renders fret 10 safely
    expect(gripGetter(0, 10, 74)).not.toBeNull();
  });

  it('allows BendIntonationTracker to track bass fundamentals below 65 Hz cleanly', () => {
    const prompt = createBendPrompt({
      mode: 'regular',
      intervalId: 'half',
      stringFilter: 3, // E1 on 4-string bass (MIDI 28 = 41.20 Hz)
      tuning: DEFAULT_BASS_TUNING_CONFIG,
      random: () => 0,
    });
    const tracker = new BendIntonationTracker(prompt);
    const baseHz = 440 * Math.pow(2, (prompt.baseMidi - 69) / 12);
    const targetHz = 440 * Math.pow(2, (prompt.baseMidi + prompt.targetCents / 100 - 69) / 12);
    expect(targetHz).toBeLessThan(65);
    tracker.update(baseHz, 0);
    const res = tracker.update(targetHz, 120);
    expect(res.zone).toBe('in-tune');
  });

  it('filters CAGED routine presets in Advanced and Bass modes while keeping decoupled scale-heatmap', () => {
    const advanced = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' });
    const bass = resolveWorkspaceMode({ instrument: 'bass', profile: 'classic' });

    const advPresets = getVisibleExercisePresets(advanced);
    expect(advPresets.some((p) => p.id === 'caged' || p.id === 'caged-shapes')).toBe(false);
    expect(advPresets.some((p) => p.id === 'scale-heatmap')).toBe(true);

    const bassPresets = getVisibleExercisePresets(bass);
    expect(bassPresets.some((p) => p.id === 'bending' || p.id === 'caged')).toBe(false);
    expect(bassPresets.some((p) => p.id === 'scale-heatmap')).toBe(true);

    const block = createBlockFromPresetId('scale-heatmap')!;
    expect(block.widget?.type).toBe('scale-heatmap');
    expect(formatWidgetSummary(block)).toContain('Heatmap');
  });
});
