import { describe, expect, it } from 'vitest';
import { DEFAULT_EXERCISE_PREFS } from '../domain/exercisePrefs';
import { HAND_SPAN_PRESETS } from '../domain/handSpan';
import { resolveWorkspaceMode } from '../domain/modes/specs';
import { DEFAULT_BASS_TUNING_CONFIG, DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { lookupChords, lookupScales, parseNoteMidi, solveChordVoicings } from './theory';

const guitar = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' }, { stringCount: 6 });
const bass = resolveWorkspaceMode({ instrument: 'bass', profile: 'advanced' }, { stringCount: 4 });
const guitarData = { guitarTuning: DEFAULT_GUITAR_TUNING_CONFIG, exercisePrefs: DEFAULT_EXERCISE_PREFS };
const wideGuitarData = { ...guitarData, handSpan: HAND_SPAN_PRESETS.wide };

describe('MCP theory lookups', () => {
  it.each([
    ['C', 'C', 'major'],
    ['CM', 'C', 'major'],
    ['Cm', 'Cm', 'minor'],
    ['A', 'A', 'major'],
    ['C6/9', 'C6/9', '69'],
    ['B-flat', 'B♭', 'major'],
    ['Bbmaj7', 'B♭maj7', 'maj7'],
    ['Dm/F', 'Dm/F', 'minor'],
  ])('parses %s as a single pitched chord', (query, symbol, quality) => {
    expect(lookupChords(guitar, guitarData, { query, voicingLimit: 0 }))
      .toMatchObject({ symbol, spec: { quality } });
  });

  it('handles Object.prototype keys and quality browse terms without misparsing roots', () => {
    for (const query of ['toString', 'constructor', 'valueOf', 'altered', 'alt', 'add', 'dominant']) {
      const res = lookupChords(guitar, guitarData, { query, voicingLimit: 0 });
      expect('choices' in res).toBe(true);
      expect('root' in res).toBe(false);
    }
    expect(() => lookupChords(guitar, guitarData, { root: 'C', quality: 'major', bass: 'E', inversion: 1 }))
      .toThrow(/bass or inversion/i);
  });

  it('returns bass grips that honor an inversion and the tuning string count', () => {
    const result = lookupChords(bass, { ...guitarData, guitarTuning: DEFAULT_BASS_TUNING_CONFIG }, {
      root: 'F', quality: 'major', inversion: 1, voicingLimit: 2,
    });
    expect(result).toMatchObject({ instrument: 'bass', symbol: 'F/A', bass: 'A' });
    if (!('voicings' in result)) throw new Error('Expected a resolved chord with voicings.');
    expect(result.voicings).toHaveLength(2);
    expect(result.voicings?.[0]?.frets).toHaveLength(4);
  });

  it('finds D Dorian with its modal notes and fingering positions', () => {
    const result = lookupScales(guitar, guitarData, { query: 'D Dorian' });
    expect(result.total).toBe(1);
    const match = result.matches[0]!;
    expect(match.name).toBe('D Dorian');
    expect(match.notes.map(({ name }) => name)).toEqual(['D', 'E', 'F', 'G', 'A', 'B', 'C']);
    expect(match.fretsByString).toHaveLength(6);
  });

  it('parses scientific pitch strings and integer MIDI pitches via parseNoteMidi', () => {
    expect(parseNoteMidi(60, 'topMidi')).toBe(60);
    expect(parseNoteMidi('C4', 'topNote')).toBe(60);
    expect(parseNoteMidi('F#5', 'topNote')).toBe(78);
    expect(parseNoteMidi('F♯5', 'topNote')).toBe(78);
    expect(parseNoteMidi('Bb3', 'topNote')).toBe(58);
    expect(parseNoteMidi('Eb4', 'topNote')).toBe(63);
    expect(parseNoteMidi('Cb4', 'topNote')).toBe(59);
    expect(parseNoteMidi('B#3', 'topNote')).toBe(60);
    expect(() => parseNoteMidi('C', 'topNote')).toThrow(/octave/i);
    expect(() => parseNoteMidi(128, 'topMidi')).toThrow(/0 to 127/i);
    expect(() => parseNoteMidi('G10', 'topNote')).toThrow(/0 to 127/i);
  });

  it('parses new jazz qualities and upper-structure polychord strings', () => {
    for (const [query, quality] of [
      ['C5', '5'],
      ['Cquartal', 'quartal'],
      ['C4ths', 'quartal'],
      ['Cmaj7#5', 'maj7#5'],
      ['Cm69', 'm69'],
      ['Cm6/9', 'm69'],
      ['Cshell7', 'shell7'],
      ['C(♭7)', 'shell7'],
      ['C(7)', 'shellMaj7'],
      ['Etritone', 'tritone'],
      ['E(♭5)', 'tritone'],
      ['C7', '7'],
    ] as const) {
      expect(lookupChords(guitar, guitarData, { query, voicingLimit: 0 })).toMatchObject({
        spec: { quality },
      });
    }

    for (const query of ['D over C(♭7)', 'D over Cshell7', 'D over E(♭5)', 'D over Etritone']) {
      const result = lookupChords(guitar, wideGuitarData, { query, voicingLimit: 4 });
      if (!('voicings' in result)) throw new Error(`Expected polychord voicings for ${query}`);
      expect(result.voicings.length).toBeGreaterThan(0);
      expect(result.spec.lower).toBeDefined();
      expect(result.handSpan).toEqual(HAND_SPAN_PRESETS.wide);
      expect(result.handSpanReach).toBe('1–5 · 5–10 · 7–12 · 12–18');
      for (const v of result.voicings) {
        expect(v.pitches.length).toBeGreaterThanOrEqual(4);
        expect(v.topMidi).toBe(v.pitches.at(-1));
        expect(v.spanFrets).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('supports lower object, rejects conflicting topNote/topMidi, and auto-extends melody lookups', () => {
    expect(() => lookupChords(guitar, wideGuitarData, {
      query: 'Bmaj7', topNote: 'C#5', topMidi: 73,
    })).toThrow(/topNote.*topMidi/i);

    const poly = lookupChords(guitar, wideGuitarData, {
      root: 'D', quality: 'major', lower: { root: 'E', quality: 'tritone' }, voicingLimit: 3,
    });
    if (!('voicings' in poly)) throw new Error('Expected polychord voicings.');
    expect(poly.spec.lower).toEqual({ rootPc: 4, quality: 'tritone' });
    expect(poly.voicings.length).toBeGreaterThan(0);

    const extended = lookupChords(guitar, wideGuitarData, {
      query: 'Bmaj7', topNote: 'C#5', autoExtend: true, voicingLimit: 6,
    });
    if (!('voicings' in extended)) throw new Error('Expected auto-extended voicings.');
    expect(extended.voicings.length).toBeGreaterThan(0);
    expect(extended.voicings[0]!.spec.quality).toBe('maj9');
    expect(extended.voicings[0]!.topMidi).toBe(73);
    expect(extended.voicings[0]!.followCost).toBeNull();
  });

  it('solves Giant Steps with pinned top melody notes and respects followNotes reachability', () => {
    const giantSteps = solveChordVoicings(guitar, wideGuitarData, {
      chords: [
        { chord: 'Bmaj7', topNote: 'F#4', autoExtend: true },
        { chord: 'D7', topNote: 'F#4', autoExtend: true },
        { chord: 'Gmaj7', topNote: 'B4', autoExtend: true },
        { chord: 'Bb7', topNote: 'D5', autoExtend: true, followNotes: ['C5', 'Bb4'] },
      ],
      options: { bassMotion: 'smooth', loop: false, maxProposals: 3 },
    });
    expect(giantSteps.blockedIndex).toBe(-1);
    expect(giantSteps.handSpan).toEqual(HAND_SPAN_PRESETS.wide);
    expect(giantSteps.proposals.length).toBeGreaterThan(0);
    const firstProposal = giantSteps.proposals[0]!;
    expect(firstProposal.steps).toHaveLength(4);
    expect(firstProposal.steps[0]!.topMidi).toBe(66);
    expect(firstProposal.steps[1]!.topMidi).toBe(66);
    expect(firstProposal.steps[2]!.topMidi).toBe(71);
    expect(firstProposal.steps[3]!.topMidi).toBe(74);
    expect(firstProposal.steps[3]!.followCost).not.toBeNull();
    expect(Number.isFinite(firstProposal.steps[3]!.followCost)).toBe(true);
    expect(firstProposal.steps[0]!.motionFromPrev).toBe(0);
    expect(firstProposal.steps[1]!.motionFromPrev).toBeGreaterThanOrEqual(0);
    expect(firstProposal.totalMotion).toBe(
      firstProposal.steps.reduce((sum, step) => sum + step.motionFromPrev, 0),
    );
  });

  it('validates solve_chord_voicings inputs and supports midiNotes tuning override', () => {
    expect(() => solveChordVoicings(guitar, guitarData, {
      chords: [{ chord: 'Cmaj7', followNotes: ['D5'] }],
    })).toThrow(/topNote or topMidi/i);

    expect(() => solveChordVoicings(guitar, guitarData, {
      chords: [{ chord: 'Cmaj7', topNote: 'E4', topMidi: 64 }],
    })).toThrow(/topNote.*topMidi/i);

    const dropD = solveChordVoicings(guitar, wideGuitarData, {
      chords: [{ spec: { rootPc: 2, quality: 'maj7', inversion: 0, spacing: 'any' } }],
      midiNotes: [64, 59, 55, 50, 45, 38],
      options: { loop: false, maxProposals: 2 },
    });
    expect(dropD.tuning.presetId).toBe('6-drop-d');
    expect(dropD.blockedIndex).toBe(-1);
    expect(dropD.proposals[0]!.steps[0]!.frets).toHaveLength(6);
  });

  it('rejects oversized chord queries quickly without ReDoS and bounds wide 8-string solves', () => {
    const start = performance.now();
    expect(() => lookupChords(guitar, guitarData, {
      query: `A${' '.repeat(10_000)}X`,
    })).toThrow(/at most 128 characters/i);
    expect(performance.now() - start).toBeLessThan(100);

    const solveStart = performance.now();
    const res = solveChordVoicings(guitar, wideGuitarData, {
      chords: Array.from({ length: 16 }, () => ({ chord: 'G7' })),
      midiNotes: [64, 59, 55, 50, 45, 40, 35, 30],
      options: { extensions: true, root: 'optional', bass: 'free', voicingFamily: 'quartal', maxProposals: 3 },
    });
    expect(res.proposals.length).toBeLessThanOrEqual(3);
    expect(performance.now() - solveStart).toBeLessThan(4000);
  });
});
