import { describe, expect, it } from 'vitest';
import { DEFAULT_CHORD_SPEC } from './chordCatalog';
import { normalizeChordSequences } from './chordSequence';
import { transposeSequence } from './chordTranspose';
import { DEFAULT_GUIDE_TONES, guideChord, normalizeGuideTonesSettings } from './guideTones';
import { GuideToneSession, guideLine, guideNoteGetter, guideSequence, guideTarget } from './guideTonesPractice';
import { getTuningConfigByPresetId } from './tuning';

const defaults = DEFAULT_GUIDE_TONES.chords;
const [dm, g, c] = defaults.map((chord) => guideTarget(chord, 0));

describe('Guide Tones Through Changes', () => {
  it('starts with both common-tone lines over ii–V–I', () => {
    expect([dm?.symbol, g?.symbol, c?.symbol]).toEqual(['Dm7', 'G7', 'Cmaj7']);
    expect(guideLine(defaults, 3).map((chord) => guideTarget(chord, 0).note)).toEqual(['F', 'F', 'E']);
    expect(guideLine(defaults, 7).map((chord) => guideTarget(chord, 0).note)).toEqual(['C', 'B', 'B']);
  });

  it('uses a saved transposed sequence and maps the target to the current tuning', () => {
    const tuning = getTuningConfigByPresetId('7-drop-a')!;
    const [sequence] = normalizeChordSequences([{
      id: 'saved-1', name: 'Changes', tuning, key: null,
      chords: defaults.map(({ spec }, i) => ({ id: String(i), spec, frets: null })),
    }]);
    const shifted = transposeSequence(sequence!, 2, 'position', 24)!;
    const settings = normalizeGuideTonesSettings(JSON.parse(JSON.stringify(guideSequence(shifted))));
    expect(settings.sequenceId).toBe('saved-1');
    const targets = settings.chords.map((chord) => guideTarget(chord, 0));
    expect(targets.map(({ note }) => note)).toEqual(['G', 'G', 'F♯']);
    const getNote = guideNoteGetter(targets[0]!);
    const lowestOpen = tuning.midiNotes.at(-1)!;
    expect(getNote(6, 10, lowestOpen + 10)?.label).toBe('G');
    expect(getNote(6, 11, lowestOpen + 11)).toBeNull();
    expect(settings.chords.map((chord) => guideTarget(chord, -2).note)).toEqual(['F', 'F', 'E']);
    expect(sequence!.chords[0]!.spec.rootPc).toBe(2);
    expect(shifted.chords[0]!.spec.rootPc).toBe(4);
  });

  it('respects enharmonic roles and leaves chords with neither guide ungraded', () => {
    expect(guideChord({ ...DEFAULT_CHORD_SPEC, quality: '6' }, 7).degree).toBe(3);
    expect(guideChord({ ...DEFAULT_CHORD_SPEC, quality: '7sus4' }, 3).degree).toBe(7);
    const diminished = guideChord({ ...DEFAULT_CHORD_SPEC, quality: 'dim7' }, 7);
    expect(guideTarget(diminished, 0)).toMatchObject({ pc: 9, degree: '♭♭7' });
    const altered = guideChord({ ...DEFAULT_CHORD_SPEC, quality: '7#9' }, 3);
    expect(guideTarget(altered, 0)).toMatchObject({ pc: 4, degree: '3' });
    const open = guideChord({ ...DEFAULT_CHORD_SPEC, quality: 'sus2' }, 3);
    expect(open.degree).toBeNull();
    const run = new GuideToneSession();
    run.begin(guideTarget(open, 0), 0);
    expect(run.close()).toBeNull();
    expect(run.metrics().attempts).toBeUndefined();
  });

  it('normalizes corrupt backups and guards against impossible targets', () => {
    expect(normalizeGuideTonesSettings({ chords: [null, { spec: { quality: 'bad' } }] }))
      .toEqual(DEFAULT_GUIDE_TONES);
    const settings = normalizeGuideTonesSettings({
      chords: [{ spec: DEFAULT_CHORD_SPEC, degree: 7 }], transpose: Infinity,
    });
    expect(settings.transpose).toBe(0);
    expect(settings.chords[0]?.degree).toBe(3);
  });

  it('accepts held F across Dm7 and G7, then grades E in any octave at the change', () => {
    const run = new GuideToneSession();
    run.begin(dm!, 0);
    for (let t = 0; t <= 200; t += 20) run.observe(65, t);
    expect(run.close()).toBe(true);
    for (let t = 220; t <= 1990; t += 20) run.observe(65, t);
    run.begin(g!, 2000);
    expect(run.close()).toBe(true);
    // Chromatic approach notes within the bar do not add attempts or misses.
    run.observe(61, 3500);
    run.observe(62, 3630);
    run.observe(63, 3920);
    run.begin(c!, 4000);
    run.observe(52, 4050);
    run.observe(52, 4090);
    expect(run.close()).toBe(true);
    expect(run.close()).toBeNull();
    run.finishCycle();
    expect(run.metrics()).toMatchObject({
      attempts: 3, hits: 3, misses: 0, accuracyPct: 100, bestStreak: 3, completedCycles: 1,
    });
  });

  it('rejects stale, glancing or late pitch and cancels a pending change on pause', () => {
    const run = new GuideToneSession();
    run.observe(65, 50);
    run.observe(65, 100);
    run.begin(dm!, 1000);
    run.observe(65, 1010);
    run.observe(66, 1020);
    run.observe(65, 1250);
    run.observe(65, 1300);
    expect(run.close()).toBe(false);
    run.begin(g!, 3000);
    run.pause();
    expect(run.close()).toBeNull();
    expect(run.metrics()).toMatchObject({ attempts: 1, misses: 1, missedTargets: { 'Dm7 · F': 1 } });
  });
});
