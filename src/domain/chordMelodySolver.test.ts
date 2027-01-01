import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHORD_SPEC,
  canOmitRoot,
  formatChordNote,
  getChordIntervalLabel,
  getChordQuality,
  isChordShapeValid,
  validRootPolicy,
  type ChordQualityId,
  type ChordSpec,
} from './chordCatalog';
import { colorVariantsForMelody } from './chordColors';
import type { ChordSequence } from './chordSequence';
import { findChordVoicings, followNotesCost } from './chordVoicings';
import { HAND_SPAN_PRESETS, maxReachableFret } from './handSpan';
import {
  compactVoicingOptions,
  gripPitches,
  pruneVoicingOptions,
  solveVoicings,
  validVoicingOptions,
} from './sequenceVoicings';
import { DEFAULT_GUITAR_TUNING_CONFIG as standard6 } from './tuning';
import { identifyVoicingFamilies } from './voicingFamily';

const WIDE = HAND_SPAN_PRESETS.wide!;

const NEW_QUALITIES: readonly ChordQualityId[] = [
  '5',
  'maj7#5', 'maj7b5', 'dimMaj7',
  'madd9', 'm69', '69#11', 'm11b5', 'quartal',
  '7#9b13', '7b9#11', '13#11', '13b9#11',
  'shell3', 'shellm3', 'shell7', 'shellMaj7', 'tritone',
];

describe('jazz chord catalog extensions', () => {
  it('registers all 18 new qualities with playable 6-string voicings', () => {
    for (const id of NEW_QUALITIES) {
      const q = getChordQuality(id);
      expect(q.id).toBe(id);
      const spec: ChordSpec = { ...DEFAULT_CHORD_SPEC, quality: id };
      const voicings = findChordVoicings(spec, standard6, 4, 24);
      expect(voicings.length, id).toBeGreaterThan(0);
      for (const shape of voicings) {
        expect(isChordShapeValid(spec, standard6, shape, 24), id).toBe(true);
      }
    }
  });

  it('spells C quartal as C–F–B♭–E♭ rather than enharmonic D♯', () => {
    const cQuartal: ChordSpec = { ...DEFAULT_CHORD_SPEC, rootPc: 0, quality: 'quartal' };
    expect(getChordIntervalLabel(15, 'quartal')).toBe('♭3');
    const spelled = [0, 5, 10, 3].map((pc) => formatChordNote(pc, 'auto', cQuartal));
    expect(spelled).toEqual(['C', 'F', 'B♭', 'E♭']);
  });

  it('rejects rootless mode for 2-note shells and power chords', () => {
    const dyads: readonly ChordQualityId[] = ['5', 'shell3', 'shellm3', 'shell7', 'shellMaj7', 'tritone'];
    for (const id of dyads) {
      const spec: ChordSpec = { ...DEFAULT_CHORD_SPEC, quality: id };
      expect(canOmitRoot(spec), id).toBe(false);
      expect(validRootPolicy({ ...spec, rootless: true, inversion: 1 }), id).toBe(false);
      expect(findChordVoicings({ ...spec, rootless: true, inversion: 1 }, standard6, 4, 24), id).toEqual([]);
    }
    expect(canOmitRoot({ ...DEFAULT_CHORD_SPEC, quality: 'major' })).toBe(true);
  });

  it('finds playable 6-string upper-structure polychords over 2-note shells with wide handSpan', () => {
    const dOverEtritone: ChordSpec = {
      rootPc: 2, quality: 'major', inversion: 0, spacing: 'any',
      lower: { rootPc: 4, quality: 'tritone' },
    };
    const dOverCshell7: ChordSpec = {
      rootPc: 2, quality: 'major', inversion: 0, spacing: 'any',
      lower: { rootPc: 0, quality: 'shell7' },
    };
    for (const spec of [dOverEtritone, dOverCshell7]) {
      const shapes = findChordVoicings(spec, standard6, 6, 24, null, undefined, undefined, WIDE);
      expect(shapes.length).toBeGreaterThan(0);
      for (const shape of shapes) {
        expect(isChordShapeValid(spec, standard6, shape, 24, WIDE)).toBe(true);
      }
    }
  });
});

describe('melody-pinned voicing solver', () => {
  it('enforces exact topMidi octave and auto-extends Bmaj7 with melody C#5 (73) to Bmaj9', () => {
    const bMaj7: ChordSpec = { rootPc: 11, quality: 'maj7', inversion: 0, spacing: 'any' };
    const variants = colorVariantsForMelody(bMaj7, 73, 'include', false);
    expect(variants.map((v) => v.quality)).toContain('maj9');
    expect(variants.every((v) => getChordQuality(v.quality).required.includes(4)
      && getChordQuality(v.quality).required.includes(11))).toBe(true);

    const seq: ChordSequence = {
      id: 'melody-ext', name: 'Bmaj7 melody C#5', key: { rootPc: 11, mode: 'major' }, tuning: standard6,
      chords: [{ id: 'b1', spec: bMaj7, frets: null, overlay: null }],
    };
    const solved = solveVoicings(
      seq,
      { melodyTargets: [{ topMidi: 73, autoExtend: true }], loop: false },
      24,
      WIDE,
    );
    expect(solved.blocked).toBe(-1);
    const first = solved.best!.chords[0]!;
    expect(first.spec.quality).toBe('maj9');
    expect(gripPitches(first.frets!, standard6).at(-1)).toBe(73);
    expect(isChordShapeValid(first.spec, standard6, { frets: first.frets! }, 24, WIDE)).toBe(true);
  });

  it('protects polychords and explicit slash bass in colorVariantsForMelody', () => {
    const poly: ChordSpec = { rootPc: 2, quality: 'major', inversion: 0, spacing: 'any', lower: { rootPc: 0, quality: 'shell7' } };
    const slash: ChordSpec = { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any', bassPc: 7 };
    expect(colorVariantsForMelody(poly, 74, 'optional', true)).toEqual([poly]);
    expect(colorVariantsForMelody(slash, 71, 'rootless', true)).toEqual([slash]);
  });

  it('picks a grip for the 4th chord whose trailing quarter note is reachable within handSpan', () => {
    // Harmonic rhythm: half - half - half - quarter - quarter over 4 chords.
    // On chord 4 (Cmaj7), top melody hits E4 (64), followed by trailing quarter note F#4 (66).
    const seq: ChordSequence = {
      id: 'trailing-note',
      name: 'Half-Half-Half-Quarter-Quarter',
      key: { rootPc: 0, mode: 'major' },
      tuning: standard6,
      chords: [
        { id: 'c1', spec: { rootPc: 2, quality: 'm7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
        { id: 'c2', spec: { rootPc: 7, quality: '7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
        { id: 'c3', spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
        { id: 'c4', spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
      ],
    };
    const trailingMidi = 66; // F#4
    const solved = solveVoicings(
      seq,
      {
        loop: false,
        melodyTargets: [
          { topMidi: 69 },
          { topMidi: 67 },
          { topMidi: 66, autoExtend: true },
          { topMidi: 64, followNotes: [trailingMidi] },
        ],
      },
      24,
      WIDE,
    );
    expect(solved.blocked).toBe(-1);
    const fourth = solved.best!.chords[3]!;
    const frets = fourth.frets!;
    const minFret = Math.min(...frets.filter((f): f is number => f !== null && f > 0));
    const maxReach = maxReachableFret(minFret, 24, WIDE);
    const topStringIndex = frets.findIndex((f) => f !== null);
    const cost = followNotesCost(frets, [trailingMidi], standard6, 24, WIDE);
    expect(cost).toBeLessThan(2.5);
    const canReachWithoutDropping = standard6.midiNotes.some((open, string) => {
      const f = trailingMidi - open;
      return f >= 0 && f <= 24 && string <= topStringIndex && (f === 0 || (f >= minFret && f <= maxReach));
    });
    expect(canReachWithoutDropping).toBe(true);
    expect(gripPitches(frets, standard6).at(-1)).toBe(64);
  });

  it('produces moving/stepwise bass lines under walking bassMotion compared to smooth', () => {
    const seq: ChordSequence = {
      id: 'walk',
      name: 'Walking vs Smooth',
      key: { rootPc: 0, mode: 'major' },
      tuning: standard6,
      chords: [
        { id: 'c1', spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
        { id: 'c2', spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
        { id: 'c3', spec: { rootPc: 2, quality: 'm7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
        { id: 'c4', spec: { rootPc: 7, quality: '7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
      ],
    };
    const smooth = solveVoicings(seq, { bassMotion: 'smooth', loop: false }, 24, WIDE).best!;
    const walking = solveVoicings(seq, { bassMotion: 'walking', loop: false }, 24, WIDE).best!;
    const bassSteps = (solved: ChordSequence) => {
      const basses = solved.chords.map((c) => gripPitches(c.frets!, standard6)[0]!);
      return basses.slice(1).map((b, i) => Math.abs(b - basses[i]!));
    };
    const smoothSteps = bassSteps(smooth);
    const walkingSteps = bassSteps(walking);
    expect(walkingSteps.filter((d) => d === 0).length)
      .toBeLessThan(smoothSteps.filter((d) => d === 0).length);
    expect(walkingSteps.filter((d) => d === 1 || d === 2).length)
      .toBeGreaterThan(smoothSteps.filter((d) => d === 1 || d === 2).length);
  });

  it('filters candidates by voicingFamily and honors maxProposals', () => {
    const seq: ChordSequence = {
      id: 'fam',
      name: 'Drop 2',
      key: { rootPc: 0, mode: 'major' },
      tuning: standard6,
      chords: [
        { id: 'c1', spec: { rootPc: 2, quality: 'm7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
        { id: 'c2', spec: { rootPc: 7, quality: '7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
      ],
    };
    const solved = solveVoicings(seq, { voicingFamily: 'drop2', maxProposals: 4, loop: false }, 24, WIDE);
    expect(solved.blocked).toBe(-1);
    expect(solved.proposals.length).toBeGreaterThan(0);
    expect(solved.proposals.length).toBeLessThanOrEqual(4);
    for (const proposal of solved.proposals) {
      for (const chord of proposal.chords) {
        expect(identifyVoicingFamilies(chord.spec, standard6, chord.frets!).some((f) => f.kind === 'drop2')).toBe(true);
      }
    }
  });

  it('validates, compacts, and prunes new VoicingOptions fields', () => {
    const opts = {
      bassMotion: 'walking' as const,
      voicingFamily: 'quartal' as const,
      maxProposals: 5,
      melodyTargets: [{ topMidi: 71, followNotes: [73], autoExtend: true }, null],
    };
    expect(validVoicingOptions(opts)).toBe(true);
    expect(validVoicingOptions({ maxProposals: 0 })).toBe(false);
    expect(validVoicingOptions({ maxProposals: 7 })).toBe(false);
    expect(validVoicingOptions({ bassMotion: 'zigzag' })).toBe(false);
    expect(validVoicingOptions({ voicingFamily: 'cluster' })).toBe(false);
    expect(validVoicingOptions({ melodyTargets: [{ topMidi: 128 }] })).toBe(false);
    expect(validVoicingOptions({ melodyTargets: [{ topMidi: 70, extra: true }] })).toBe(false);
    expect(compactVoicingOptions(opts)).toEqual(opts);

    const oneChord = [{ id: 'c1', spec: DEFAULT_CHORD_SPEC, frets: null, overlay: null }];
    expect(pruneVoicingOptions(opts, oneChord)).toEqual({
      bassMotion: 'walking',
      voicingFamily: 'quartal',
      maxProposals: 5,
    });
  });

  it('solves 32-chord Giant Steps melody-pinned progression with wide handSpan in < 150 ms', () => {
    // Classic 32-chord Giant Steps harmony (2x 16-bar choruses / harmonic rhythm steps)
    const changes: readonly [number, ChordQualityId, number][] = [
      [11, 'maj7', 78], [2, '7', 76], [7, 'maj7', 74], [10, '7', 73],
      [3, 'maj7', 74], [9, 'm7', 71], [2, '7', 72], [7, 'maj7', 74],
      [10, '7', 73], [3, 'maj7', 74], [6, '7', 75], [11, 'maj7', 75],
      [5, 'm7', 72], [10, '7', 74], [3, 'maj7', 74], [9, 'm7', 72],
      [2, '7', 72], [7, 'maj7', 71], [1, 'm7', 68], [6, '7', 70],
      [11, 'maj7', 71], [5, 'm7', 72], [10, '7', 74], [3, 'maj7', 74],
      [1, 'm7', 73], [6, '7', 75], [11, 'maj7', 75], [9, 'm7', 72],
      [2, '7', 72], [7, 'maj7', 71], [1, 'm7', 73], [6, '7', 75],
    ];
    const seq: ChordSequence = {
      id: 'giant-steps',
      name: 'Giant Steps 32-chord',
      key: { rootPc: 11, mode: 'major' },
      tuning: standard6,
      chords: changes.map(([rootPc, quality], i) => ({
        id: `gs-${i}`,
        spec: { rootPc, quality, inversion: 0, spacing: 'any' },
        frets: null,
        overlay: null,
      })),
    };
    const melodyTargets = changes.map(([, , topMidi]) => ({ topMidi, autoExtend: true }));

    const start = performance.now();
    const solved = solveVoicings(seq, { melodyTargets, root: 'optional', loop: true }, 24, WIDE);
    const elapsedMs = performance.now() - start;

    expect(solved.blocked).toBe(-1);
    expect(solved.best?.chords).toHaveLength(32);
    solved.best!.chords.forEach((chord, i) => {
      expect(gripPitches(chord.frets!, standard6).at(-1)).toBe(changes[i]![2]);
      expect(isChordShapeValid(chord.spec, standard6, { frets: chord.frets! }, 24, WIDE)).toBe(true);
    });
    console.info(`Giant Steps 32-chord melody-pinned wide-span solve: ${elapsedMs.toFixed(1)} ms`);
    expect(elapsedMs).toBeLessThan(150);
  });
});
