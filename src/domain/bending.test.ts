import { describe, expect, it } from 'vitest';
import {
  BEND_INTERVALS,
  BendIntonationTracker,
  createBendPrompt,
  formatBendStringFilterLabel,
  getAvailableBendNoteOptions,
  listBendCandidates,
  midiToFrequencyHz,
  normalizeBendStringFilter,
  resolveNextBendPrompt,
  sanitizeBendStringFilterForMode,
  toggleBendStringInFilter,
  type BendPrompt,
} from './bending';

describe('bending domain & intonation tracker', () => {
  it('supports quarter, half, full, 1½-step, and 2-step regular bends', () => {
    const ids = BEND_INTERVALS.map((b) => b.id);
    expect(ids).toEqual(['quarter', 'half', 'full', 'one-half', 'two-step']);
    expect(BEND_INTERVALS.map((b) => b.cents)).toEqual([50, 100, 200, 300, 400]);

    for (const spec of BEND_INTERVALS) {
      const prompt = createBendPrompt({
        mode: 'regular',
        intervalId: spec.id,
        stringFilter: 'all',
        random: () => 0.4,
      });
      expect(prompt.mode).toBe('regular');
      expect(prompt.targetCents).toBe(spec.cents);
      expect(prompt.bendFret).toBeGreaterThanOrEqual(spec.minFret);
      expect(prompt.bendFret).toBeLessThanOrEqual(spec.maxFret);
    }
  });

  it('generates exact Standard E guitar geometry for unison bends (e.g. e-12 + B-15, B-12 + G-14)', () => {
    // B-string bent up full step (+2) to e-string anchor => B fret is always e fret + 3
    const bToE = createBendPrompt({
      mode: 'unison',
      intervalId: 'full',
      stringFilter: 1,
      random: () => 0.5,
    });
    expect(bToE.anchorStringIndex).toBe(0);
    expect(bToE.bendStringIndex).toBe(1);
    expect(bToE.bendFret - (bToE.anchorFret ?? 0)).toBe(3);
    expect(bToE.targetMidiExact - bToE.baseMidi).toBe(2);

    // G-string bent up full step (+2) to B-string anchor => G fret is always B fret + 2
    const gToB = createBendPrompt({
      mode: 'unison',
      intervalId: 'full',
      stringFilter: 2,
      random: () => 0.5,
    });
    expect(gToB.anchorStringIndex).toBe(1);
    expect(gToB.bendStringIndex).toBe(2);
    expect(gToB.bendFret - (gToB.anchorFret ?? 0)).toBe(2);
    expect(gToB.targetMidiExact - gToB.baseMidi).toBe(2);
  });

  it('tracks regular quarter & full bends smoothly and requires holding in tune to lock', () => {
    const prompt: BendPrompt = {
      id: 'test-quarter',
      mode: 'regular',
      interval: BEND_INTERVALS[0]!, // +50¢ quarter bend
      bendStringIndex: 2,
      bendStringLabel: 'G',
      bendFret: 12,
      baseMidi: 67, // G4
      baseNoteName: 'G4',
      targetMidiExact: 67.5,
      targetNoteName: 'G4 +¼',
      targetCents: 50,
    };

    const tracker = new BendIntonationTracker(prompt, 15);

    // Start at unbent G4 (0¢)
    const start = tracker.update(midiToFrequencyHz(67), 1000);
    expect(start.zone).toBe('below');
    expect(start.sawBendRamp).toBe(true);
    expect(start.justLocked).toBe(false);

    // Bend into quarter-bend target (+52¢ => +2¢ error)
    const enter = tracker.update(midiToFrequencyHz(67.52), 1100);
    expect(enter.zone).toBe('in-tune');
    expect(enter.justLocked).toBe(false);

    // Hold steadily for 270ms => locks!
    const locked = tracker.update(midiToFrequencyHz(67.48), 1370);
    expect(locked.zone).toBe('locked');
    expect(locked.justLocked).toBe(true);
    expect(Math.abs(locked.lockedErrorCents ?? 99)).toBeLessThanOrEqual(5);
  });

  it('locks unison bend when both strings settle cleanly onto target pitch', () => {
    const prompt = createBendPrompt({
      mode: 'unison',
      intervalId: 'full',
      stringFilter: 1,
      random: () => 0.5,
    });
    const tracker = new BendIntonationTracker(prompt, 12);
    const targetHz = midiToFrequencyHz(prompt.targetMidiExact);

    // Unison mode allows locking directly when both strings converge to targetHz
    expect(tracker.update(targetHz * Math.pow(2, -4 / 1200), 2000).zone).toBe('in-tune');
    const done = tracker.update(targetHz * Math.pow(2, 2 / 1200), 2360);
    expect(done.zone).toBe('locked');
    expect(done.justLocked).toBe(true);
  });

  it('tracks Hold e-13 + Bend B-16 -> F5 and Hold B-14 + Bend G-16 -> C#5 through unison phase nulls', () => {
    const cases: Array<{ label: string; baseMidi: number; targetMidi: number }> = [
      { label: 'Hold e-13 + Bend B-16 -> F5', baseMidi: 75, targetMidi: 77 },
      { label: 'Hold B-14 + Bend G-16 -> C#5', baseMidi: 71, targetMidi: 73 },
    ];

    for (const c of cases) {
      const prompt: BendPrompt = {
        id: `unison-full-${c.targetMidi}`,
        mode: 'unison',
        interval: BEND_INTERVALS[2]!,
        bendStringIndex: c.targetMidi === 77 ? 1 : 2,
        bendStringLabel: c.targetMidi === 77 ? 'B' : 'G',
        bendFret: 16,
        baseMidi: c.baseMidi,
        baseNoteName: c.targetMidi === 77 ? 'D#5' : 'B4',
        targetMidiExact: c.targetMidi,
        targetNoteName: c.targetMidi === 77 ? 'F5' : 'C#5',
        targetCents: 200,
        anchorStringIndex: c.targetMidi === 77 ? 0 : 1,
        anchorStringLabel: c.targetMidi === 77 ? 'e' : 'B',
        anchorFret: c.targetMidi === 77 ? 13 : 14,
      };
      const tracker = new BendIntonationTracker(prompt, 15);
      const targetHz = midiToFrequencyHz(c.targetMidi);

      // Overshooting +46c must remain sharp and never lock
      const sharp = tracker.update(targetHz * Math.pow(2, 46 / 1200), 1000);
      expect(sharp.zone, c.label).toBe('sharp');
      expect(sharp.justLocked, c.label).toBe(false);

      // Settle into unison, hit a momentary 180-deg phase-cancellation 2*f0 frame + brief glitch, then lock
      expect(tracker.update(targetHz * Math.pow(2, -3 / 1200), 1100).zone, c.label).toBe('in-tune');
      // 2nd harmonic (2*f0) from 180-deg unison phase cancellation folds cleanly into in-tune
      const octaveFolded = tracker.update(targetHz * 2 * Math.pow(2, 2 / 1200), 1220);
      expect(octaveFolded.zone, c.label).toBe('in-tune');
      // Brief (< 75ms) out-of-range beat-null dropout does not wipe hold progress
      const briefNull = tracker.update(targetHz * 0.5, 1260);
      expect(briefNull.holdProgress, c.label).toBeGreaterThan(0.4);
      expect(tracker.update(targetHz, 1300).zone, c.label).toBe('in-tune');

      const locked = tracker.update(targetHz * Math.pow(2, 1 / 1200), 1460);
      expect(locked.zone, c.label).toBe('locked');
      expect(locked.justLocked, c.label).toBe(true);
    }
  });

  it('walks sequentially from startMidi to endMidi (ascending and descending) and wraps cleanly', () => {
    const asc = listBendCandidates({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2, // G string (MIDI 55), full bends frets 7..17 => MIDI 62..72
      startMidi: 64, // E4 (G-9)
      endMidi: 67, // G4 (G-12)
      deduplicateByPitch: true,
    });
    expect(asc.map((p) => p.baseMidi)).toEqual([64, 65, 66, 67]);
    expect(asc.map((p) => p.bendFret)).toEqual([9, 10, 11, 12]);

    const step0 = resolveNextBendPrompt({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2,
      orderMode: 'sequential',
      startMidi: 64,
      endMidi: 67,
      sequenceIndex: 0,
    });
    expect(step0.prompt.baseMidi).toBe(64);
    expect(step0.sequenceTotal).toBe(4);

    // Wraps index 4 back to 0 (startMidi)
    const wrapped = resolveNextBendPrompt({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2,
      orderMode: 'sequential',
      startMidi: 64,
      endMidi: 67,
      sequenceIndex: 4,
    });
    expect(wrapped.prompt.baseMidi).toBe(64);
    expect(wrapped.sequenceIndex).toBe(0);

    // Reversing startMidi > endMidi walks descending cleanly
    const desc = listBendCandidates({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 2,
      startMidi: 67,
      endMidi: 64,
      deduplicateByPitch: true,
    });
    expect(desc.map((p) => p.baseMidi)).toEqual([67, 66, 65, 64]);
  });

  it('constrains random bend assignments strictly to the configured note interval', () => {
    const options = getAvailableBendNoteOptions({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: 'all',
    });
    expect(options.length).toBeGreaterThan(10);

    for (let i = 0; i < 15; i++) {
      const assigned = resolveNextBendPrompt({
        mode: 'regular',
        intervalId: 'full',
        stringFilter: 'all',
        orderMode: 'random',
        startMidi: 65,
        endMidi: 69,
        random: () => (i * 0.17) % 1,
      });
      expect(assigned.prompt.baseMidi).toBeGreaterThanOrEqual(65);
      expect(assigned.prompt.baseMidi).toBeLessThanOrEqual(69);
    }
  });

  it('supports multi-string selection toggling, normalization, unison sanitization, and candidate filtering', () => {
    // Toggling from 'all' selects a single string, adding a second forms a sorted array, selecting all resets to 'all'
    const onlyG = toggleBendStringInFilter('all', 2, 'regular');
    expect(onlyG).toBe(2);
    const bAndG = toggleBendStringInFilter(onlyG, 1, 'regular');
    expect(bAndG).toEqual([1, 2]);
    expect(formatBendStringFilterLabel(bAndG)).toBe('B + G');

    // Selecting remaining strings collapses cleanly back to 'all'
    const three = toggleBendStringInFilter(bAndG, 0, 'regular');
    expect(three).toEqual([0, 1, 2]);
    expect(toggleBendStringInFilter(three, 3, 'regular')).toBe('all');

    // Unison mode strips string 0 (high e) cleanly
    expect(sanitizeBendStringFilterForMode([0, 1, 2], 'unison')).toEqual([1, 2]);
    expect(sanitizeBendStringFilterForMode(0, 'unison')).toBe('all');
    expect(normalizeBendStringFilter([2, 1, 2, 99])).toEqual([1, 2]);

    // Candidates respect multi-string selection strictly
    const bgCandidates = listBendCandidates({
      mode: 'regular',
      intervalId: 'full',
      stringFilter: [1, 2],
    });
    expect(bgCandidates.length).toBeGreaterThan(0);
    expect(new Set(bgCandidates.map((p) => p.bendStringIndex))).toEqual(new Set([1, 2]));
  });
});
