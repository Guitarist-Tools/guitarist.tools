import { describe, expect, it } from 'vitest';
import {
  buildLegatoSteps,
  doesLegatoMidiMatch,
  LEGATO_DRILLS,
  LegatoSessionTracker,
} from './legato';
import { getDefaultTuningForInstrument, getTuningConfigByPresetId } from './tuning';

describe('legato domain drills & AM4 pick-discipline tracker', () => {
  it('builds valid 3NPS and trill patterns with exact articulations', () => {
    expect(LEGATO_DRILLS.length).toBe(6);

    const climb = buildLegatoSteps('hammer-climb', 7);
    expect(climb).toHaveLength(9);
    expect(climb.filter((s) => s.articulation === 'pick')).toHaveLength(3);
    expect(climb.filter((s) => s.articulation === 'h')).toHaveLength(6);

    const fullScale = buildLegatoSteps('scale-3nps', 7);
    expect(fullScale).toHaveLength(18);
    expect(fullScale.filter((s) => s.articulation === 'pick')).toHaveLength(6);
  });

  it('tracks rapid hammer-pull rolls, calculates NPS, and audits legato purity via CoreAudio onsets', () => {
    const steps = buildLegatoSteps('hp-roll', 7, 2); // G: 7(pick) 9(h) 10(h) 9(p) 7(p) 9(h)
    const tracker = new LegatoSessionTracker(steps);

    // Play step 0 with a real pick onset
    tracker.recordPickOnset(1000, 0.12);
    expect(tracker.recordPitch(steps[0]!.midiNote, 1008).advanced).toBe(true);

    // Hammer-on & pull-off steps 1..4 smoothly with NO extra pick onset
    expect(tracker.recordPitch(steps[1]!.midiNote, 1108).advanced).toBe(true);
    expect(tracker.recordPitch(steps[2]!.midiNote, 1208).advanced).toBe(true);
    expect(tracker.recordPitch(steps[3]!.midiNote, 1308).advanced).toBe(true);
    expect(tracker.recordPitch(steps[4]!.midiNote, 1408).advanced).toBe(true);

    // Complete step 5 cleanly -> 1 rep done at ~10 NPS (150 BPM 16ths), 100% purity!
    const done = tracker.recordPitch(steps[5]!.midiNote, 1508);
    expect(done.advanced).toBe(true);
    expect(done.snapshot.justCompletedRep).toBe(true);
    expect(done.snapshot.repsCompleted).toBe(1);
    expect(done.snapshot.legatoPurityPct).toBe(100);
    expect(done.snapshot.notesPerSec).toBeCloseTo(10, 0);
    expect(done.snapshot.equivalent16thBpm).toBeGreaterThanOrEqual(145);

    // Now on rep 2, accidentally re-pick step 1 (a hammer-on) -> purity drops below 100%!
    tracker.recordPickOnset(1600, 0.12);
    tracker.recordPitch(steps[0]!.midiNote, 1608);
    tracker.recordPickOnset(1700, 0.14);
    const repicked = tracker.recordPitch(steps[1]!.midiNote, 1708);
    expect(repicked.snapshot.legatoPurityPct).toBeLessThan(100);
    expect(repicked.snapshot.repickedStepIndices).toContain(1);
  });

  it('accepts ±1 octave harmonic flips on hammer-ons without falsely matching adjacent frets', () => {
    const steps = buildLegatoSteps('hammer-climb', 5); // G5(60) -> G7(62 h) -> G8(63 h) ...
    const tracker = new LegatoSessionTracker(steps);

    expect(doesLegatoMidiMatch(62, 62)).toBe(true);
    expect(doesLegatoMidiMatch(74, 62)).toBe(true); // 2nd harmonic (+12)
    expect(doesLegatoMidiMatch(50, 62)).toBe(true); // sub-harmonic (-12)
    expect(doesLegatoMidiMatch(63, 62)).toBe(false); // adjacent fret must not match

    tracker.recordPickOnset(1000, 0.12);
    expect(tracker.recordPitch(steps[0]!.midiNote, 1005).advanced).toBe(true);
    // Hammer-on reports 2nd harmonic (+12 semitones) -> still advances cleanly!
    expect(tracker.recordPitch(steps[1]!.midiNote + 12, 1110).advanced).toBe(true);
    // Next hammer-on reports exact fundamental -> advances cleanly!
    expect(tracker.recordPitch(steps[2]!.midiNote, 1215).advanced).toBe(true);
    expect(tracker.getSnapshot().cursor).toBe(3);
  });

  it('preserves anchored-index 3NPS finger box on 6/7-string guitars while using interval-derived 3NPS on 6-string bass', () => {
    const project = (steps: ReturnType<typeof buildLegatoSteps>) =>
      steps.map((s) => [s.stringIndex, s.fret, s.finger]);

    const guitar6 = getDefaultTuningForInstrument('guitar', 6);
    const guitar7 = getDefaultTuningForInstrument('guitar', 7);
    const expectedClimb = [
      [2, 7, 1], [2, 9, 3], [2, 10, 4],
      [1, 7, 1], [1, 8, 2], [1, 10, 4],
      [0, 7, 1], [0, 8, 2], [0, 10, 4],
    ];
    const expectedPull = [
      [0, 10, 4], [0, 8, 2], [0, 7, 1],
      [1, 10, 4], [1, 8, 2], [1, 7, 1],
      [2, 10, 4], [2, 9, 3], [2, 7, 1],
    ];

    expect(project(buildLegatoSteps('hammer-climb', 7, 2, guitar6))).toEqual(expectedClimb);
    expect(project(buildLegatoSteps('pull-cascade', 7, 2, guitar6))).toEqual(expectedPull);
    expect(project(buildLegatoSteps('hammer-climb', 7, 2, guitar7))).toEqual(expectedClimb);

    // 6-string bass (all fourths B0-E1-A1-D2-G2-C3) uses natural-minor interval derivation
    const bass6 = getTuningConfigByPresetId('6-bass-standard')!;
    const legacyBass6 = { ...bass6, instrument: undefined };
    const expectedBass6Climb = [
      [2, 7, 1], [2, 9, 3], [2, 10, 4],
      [1, 7, 1], [1, 9, 3], [1, 10, 4],
      [0, 7, 1], [0, 9, 3], [0, 11, 4],
    ];
    const expectedBass6Pull = [
      [0, 11, 4], [0, 9, 3], [0, 7, 1],
      [1, 10, 4], [1, 9, 3], [1, 7, 1],
      [2, 10, 4], [2, 9, 3], [2, 7, 1],
    ];
    expect(project(buildLegatoSteps('hammer-climb', 7, 2, bass6))).toEqual(expectedBass6Climb);
    expect(project(buildLegatoSteps('pull-cascade', 7, 2, bass6))).toEqual(expectedBass6Pull);
    expect(project(buildLegatoSteps('hammer-climb', 7, 2, legacyBass6))).toEqual(expectedBass6Climb);
  });
});
