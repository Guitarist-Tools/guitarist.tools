import { describe, expect, it } from 'vitest';
import { HarmonicAnalysis, normalizeHarmonicSummary } from './harmonicAnalysis';
import { parseBackup, serializeBackup } from './backup';
import { sanitizePracticeMetrics } from './practiceActivity';
import { createInitialPracticeData } from '../state/storage';

describe('harmonic review', () => {
  it('counts one attack while splitting a sustained F across Dm7 and G7, then includes a chromatic approach', () => {
    const recorder = new HarmonicAnalysis();
    recorder.chord(0, 'Dm7', 100, 2);
    recorder.chord(1, 'G7', 195, 7);
    recorder.sample(60, 50); // count-in
    for (const at of [100, 150, 200, 250]) recorder.sample(65, at);
    recorder.sample(66, 270);
    recorder.stop(310);
    expect(recorder.read()?.positions).toEqual([
      { index: 0, symbol: 'Dm7', rootPc: 2, tones: [[5, 1, 95]] },
      { index: 1, symbol: 'G7', rootPc: 7, tones: [[5, 0, 75], [6, 1, 40]] },
    ]);
  });

  it('follows compensated pitch times and distinguishes repeated positions, key rotation and repicking', () => {
    const recorder = new HarmonicAnalysis();
    recorder.chord(0, 'D♭', 100);
    recorder.chord(1, 'D♭', 300);
    recorder.chord(0, 'G♭', 350);
    recorder.chord(1, 'G♭', 430);
    recorder.sample(61, 120);
    recorder.pick(190);
    recorder.sample(61, 205);
    recorder.sample(61, 280);
    recorder.sample(65, 305);
    recorder.sample(66, 350);
    recorder.stop(380); // the last chord was queued but never played
    expect(recorder.read()?.positions).toEqual([
      { index: 0, symbol: 'D♭', rootPc: 1, tones: [[1, 2, 180]] },
      { index: 1, symbol: 'D♭', rootPc: 1, tones: [[1, 0, 5], [5, 1, 45]] },
      { index: 0, symbol: 'G♭', rootPc: 6, tones: [[6, 1, 30]] },
    ]);
  });

  it('cuts off silence, ignores out-of-order frames, and aggregates loops and short resumes', () => {
    const recorder = new HarmonicAnalysis();
    recorder.chord(0, 'C', 0);
    recorder.chord(1, 'F', 500);
    expect(recorder.read()).toBeUndefined();
    recorder.sample(Number.NaN, 0);
    recorder.sample(48, 20);
    recorder.sample(60, 5);
    recorder.sample(61, Infinity);
    recorder.chord(0, 'C', 800);
    recorder.sample(48, 850);
    recorder.stop(900);
    const first = recorder.read();
    recorder.chord(0, 'C', 1200);
    recorder.sample(60, 1210);
    recorder.stop(1240);
    expect(first?.positions[0]?.tones).toEqual([[0, 2, 150]]);
    expect(recorder.read()?.positions.map((row) => row.tones)).toEqual([[[0, 3, 180]], []]);
  });

  it('keeps the effective study tempo at fractional and accelerated speeds', () => {
    expect(sanitizePracticeMetrics({ studyRevision: 'a', bpm: 81 * 0.75 }).bpm).toBe(60.75);
    expect(sanitizePracticeMetrics({ studyRevision: 'b', bpm: 400 * 1.5 }).bpm).toBe(600);
    expect(sanitizePracticeMetrics({ bpm: 600 }).bpm).toBe(400);
  });

  it('bounds imported summaries, discards raw samples and preserves ungraded pinned history in backups', () => {
    const position = { index: 3, symbol: 'Cmaj7', rootPc: 0, tones: [[0, 3, 450]] };
    const polluted = { positions: [
      ...[NaN, 25, -1].map((rootPc) => ({ ...position, rootPc })),
      { ...position, tones: [...position.tones, [0, 5, 999], [1, Infinity, 42], [12, 2, 1]], rawAudio: [1, 2] },
    ] };
    expect(normalizeHarmonicSummary(polluted)).toEqual({ positions: [position] });
    const metrics = sanitizePracticeMetrics({ studyRevision: 'rev-a', completedCycles: 2, harmonicSummary: polluted });
    const base = createInitialPracticeData();
    const now = new Date().toISOString();
    const backup = serializeBackup({ ...base, practiceActivities: [{
      id: 'act-1', source: 'exercise', category: 'chords', exerciseType: 'study', itemId: 'custom-1',
      title: 'My changes', startedAtIso: now, endedAtIso: now, durationSec: 30, metrics,
    }] });
    const restored = parseBackup(backup, base);
    expect(restored.ok && restored.data.practiceActivities[0]?.metrics).toEqual({
      studyRevision: 'rev-a', completedCycles: 2, harmonicSummary: { positions: [position] },
    });
  });
});
