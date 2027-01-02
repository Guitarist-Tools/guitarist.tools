import { describe, expect, it } from 'vitest';
import { DEFAULT_GUITAR_TUNING_CONFIG } from './tuning';
import { createEmptyBar } from './tabBars';
import type { TabBar, TabNote } from './tabModel';
import {
  applyRevoicedGrip,
  extractRevoiceContext,
  parseChordNameToSpec,
  pickDiceVoicing,
  rankRevoiceCandidates,
} from './tabRevoice';

const tuning = DEFAULT_GUITAR_TUNING_CONFIG;

function makeNote(stringIndex: number, fret: number, extra: Partial<TabNote> = {}): TabNote {
  return {
    stringIndex,
    fret,
    midiNote: tuning.midiNotes[stringIndex]! + fret,
    durationSteps: 4,
    ...extra,
  };
}

function makeChordMelodyBar(): TabBar[] {
  const bar0 = createEmptyBar(0, 4, 16);
  // Beat 1: Bbmaj7 (drop 2 on strings 4-3-2-1: x 1 3 2 3 x -> Bb2, F3, A3, D4) with melody D4 on string 1.
  // Actually let's use F5 (midi 77) on string 0 fret 13, or C5/A4:
  // x x 8 10 10 10 -> Bb3(58), F4(65), A4(69), D5(74)
  bar0.columns[0] = {
    ...bar0.columns[0]!,
    chordName: 'B♭maj7',
    chordSpec: { rootPc: 10, quality: 'maj7', inversion: 0, spacing: 'any' },
    notes: [
      makeNote(3, 8, { durationSteps: 8, voice: 2 }), // Bb3
      makeNote(2, 10, { durationSteps: 8, voice: 2 }), // F4
      makeNote(1, 10, { durationSteps: 8, voice: 2 }), // A4
      makeNote(0, 10, { durationSteps: 4, voice: 1, vibratoKind: 'standard', technique: 'v' }), // D5
    ],
  };
  // Trailing single-note melody strictly between beat 1 and beat 3.
  bar0.columns[4] = {
    ...bar0.columns[4]!,
    notes: [makeNote(0, 12, { durationSteps: 2, voice: 1 })], // E5
  };
  bar0.columns[6] = {
    ...bar0.columns[6]!,
    notes: [makeNote(0, 13, { durationSteps: 2, voice: 1 })], // F5
  };
  // Beat 3: Gm7 (next chord column)
  bar0.columns[8] = {
    ...bar0.columns[8]!,
    chordName: 'Gm7',
    notes: [
      makeNote(4, 10, { durationSteps: 8 }), // G3
      makeNote(3, 8, { durationSteps: 8 }), // Bb3
      makeNote(2, 10, { durationSteps: 8 }), // F4
      makeNote(1, 8, { durationSteps: 8 }), // G4
    ],
  };
  return [bar0];
}

describe('parseChordNameToSpec', () => {
  it('parses standard, jazz, altered, slash, and polychord symbols', () => {
    expect(parseChordNameToSpec('B♭maj7')).toEqual({
      rootPc: 10,
      quality: 'maj7',
      inversion: 0,
      spacing: 'any',
    });
    expect(parseChordNameToSpec('F#m7b5')).toEqual({
      rootPc: 6,
      quality: 'm7b5',
      inversion: 0,
      spacing: 'any',
    });
    expect(parseChordNameToSpec('G7alt')).toEqual({
      rootPc: 7,
      quality: '7alt',
      inversion: 0,
      spacing: 'any',
    });
    expect(parseChordNameToSpec('C6/9')).toEqual({
      rootPc: 0,
      quality: '69',
      inversion: 0,
      spacing: 'any',
    });
    expect(parseChordNameToSpec('Dm7/F')).toEqual({
      rootPc: 2,
      quality: 'm7',
      inversion: 1,
      spacing: 'any',
      bassPc: undefined,
    });
    expect(parseChordNameToSpec('C/Bb')).toEqual({
      rootPc: 0,
      quality: 'major',
      inversion: 0,
      spacing: 'any',
      bassPc: 10,
    });
    expect(parseChordNameToSpec('D over C')).toEqual({
      rootPc: 2,
      quality: 'major',
      lower: { rootPc: 0, quality: 'major' },
      inversion: 0,
      spacing: 'any',
    });
    expect(parseChordNameToSpec('Cmaj7#11')).toEqual({
      rootPc: 0,
      quality: 'maj7#11',
      inversion: 0,
      spacing: 'any',
    });
  });

  it('rejects empty and non-chord text', () => {
    expect(parseChordNameToSpec('')).toBeNull();
    expect(parseChordNameToSpec('N.C.')).toBeNull();
    expect(parseChordNameToSpec('Clean tone')).toBeNull();
  });
});

describe('extractRevoiceContext', () => {
  it('extracts chordSpec, topMidi, neighbors, and followNotes across bars', () => {
    const bars = makeChordMelodyBar();
    const ctx = extractRevoiceContext(bars, { barIndex: 0, stepInBar: 0, stringIndex: 0 }, tuning);
    expect(ctx).not.toBeNull();
    expect(ctx!.source).toBe('chordSpec');
    expect(ctx!.topMidi).toBe(74); // D5
    expect(ctx!.currentFrets).toEqual([10, 10, 10, 8, null, null]);
    expect(ctx!.prevChordFrets).toBeNull();
    expect(ctx!.nextChordFrets).toEqual([null, 8, 10, 8, 10, null]);
    expect(ctx!.followNotes).toEqual([76, 77]); // E5, F5
    expect(ctx!.isTwoVoice).toBe(true);
  });

  it('falls back to chordName and detected chords when chordSpec is absent', () => {
    const bars = makeChordMelodyBar();
    const ctxName = extractRevoiceContext(bars, { barIndex: 0, stepInBar: 8, stringIndex: 1 }, tuning);
    expect(ctxName).not.toBeNull();
    expect(ctxName!.source).toBe('chordName');
    expect(ctxName!.spec.rootPc).toBe(7);
    expect(ctxName!.spec.quality).toBe('m7');
    expect(ctxName!.prevChordFrets).toEqual([10, 10, 10, 8, null, null]);

    // Remove chordName & chordSpec on beat 1 to verify note detection fallback (Em triad).
    const bar = createEmptyBar(0, 4, 16);
    bar.columns[0] = {
      ...bar.columns[0]!,
      notes: [makeNote(5, 0), makeNote(4, 2), makeNote(3, 2), makeNote(2, 0)],
    };
    const ctxDetected = extractRevoiceContext([bar], { barIndex: 0, stepInBar: 0, stringIndex: 2 }, tuning);
    expect(ctxDetected).not.toBeNull();
    expect(ctxDetected!.source).toBe('detected');
    expect(ctxDetected!.spec.quality).toBe('minor');
  });

  it('returns null when cursor has no resolvable chord context', () => {
    const bar = createEmptyBar(0, 4, 16);
    bar.columns[0] = { ...bar.columns[0]!, notes: [makeNote(0, 5)] };
    expect(extractRevoiceContext([bar], { barIndex: 0, stepInBar: 0, stringIndex: 0 }, tuning)).toBeNull();
  });
});

describe('rankRevoiceCandidates & pickDiceVoicing', () => {
  it('ranks melody-pinned candidates keeping topMidi on top', () => {
    const bars = makeChordMelodyBar();
    const ctx = extractRevoiceContext(bars, { barIndex: 0, stepInBar: 0, stringIndex: 0 }, tuning)!;
    const candidates = rankRevoiceCandidates(ctx, tuning, 22, undefined, { pinMelody: true, limit: 16 });
    expect(candidates.length).toBeGreaterThan(1);
    for (const c of candidates) {
      expect(Math.max(...c.pitches)).toBe(74);
    }
    for (let i = 1; i < candidates.length; i += 1) {
      expect(candidates[i]!.motionScore).toBeGreaterThanOrEqual(candidates[i - 1]!.motionScore);
    }
  });

  it('filters by voicingFamily and supports rootless/extensions', () => {
    const bar = createEmptyBar(0, 4, 16);
    bar.columns[0] = {
      ...bar.columns[0]!,
      chordName: 'Cmaj7',
      notes: [makeNote(4, 3), makeNote(3, 5), makeNote(2, 4), makeNote(1, 5)], // C3, G3, B3, E4
    };
    const ctx = extractRevoiceContext([bar], { barIndex: 0, stepInBar: 0, stringIndex: 1 }, tuning)!;
    const drop2 = rankRevoiceCandidates(ctx, tuning, 22, undefined, {
      pinMelody: false,
      voicingFamily: 'drop2',
      limit: 12,
    });
    expect(drop2.length).toBeGreaterThan(0);
    expect(drop2.every((c) => c.families.some((f) => f.kind === 'drop2'))).toBe(true);

    const rootless = rankRevoiceCandidates(ctx, tuning, 22, undefined, {
      pinMelody: false,
      rootless: true,
      allowExtensions: true,
      limit: 12,
    });
    expect(rootless.length).toBeGreaterThan(0);
    expect(rootless.every((c) => c.spec.rootless)).toBe(true);
  });

  it('cycles through diverse non-current candidates in pickDiceVoicing', () => {
    const bars = makeChordMelodyBar();
    const ctx = extractRevoiceContext(bars, { barIndex: 0, stepInBar: 0, stringIndex: 0 }, tuning)!;
    const candidates = rankRevoiceCandidates(ctx, tuning, 22, undefined, { pinMelody: false, limit: 12 });
    const recent: string[] = [];
    const nonCurrentCount = candidates.filter((c) => !c.isCurrent).length;
    expect(nonCurrentCount).toBeGreaterThan(2);

    const first = pickDiceVoicing(candidates, ctx.currentFrets, recent);
    expect(first).not.toBeNull();
    expect(first!.isCurrent).toBe(false);
    recent.push(first!.key);

    const second = pickDiceVoicing(candidates, ctx.currentFrets, recent);
    expect(second).not.toBeNull();
    expect(second!.key).not.toBe(first!.key);
    recent.push(second!.key);

    // Exhausting recentKeys wraps cleanly instead of returning null.
    const allKeys = candidates.map((c) => c.key);
    const wrapped = pickDiceVoicing(candidates, ctx.currentFrets, allKeys);
    expect(wrapped).not.toBeNull();
    expect(wrapped!.isCurrent).toBe(false);
  });
});

describe('applyRevoicedGrip', () => {
  it('preserves melody articulation/voice, accompaniment voice, updates chord metadata, and trims overlaps', () => {
    const bar = createEmptyBar(0, 4, 16);
    // Earlier sustained note on string 2 that would overlap step 4 if left untrimmed.
    bar.columns[0] = {
      ...bar.columns[0]!,
      notes: [makeNote(2, 5, { durationSteps: 8, voice: 2 })],
    };
    // Target chord at step 4 with melody A4 (midi 69) on string 1 with vibrato and voice 1.
    bar.columns[4] = {
      ...bar.columns[4]!,
      chordName: 'Fmaj7',
      chordSpec: { rootPc: 5, quality: 'maj7', inversion: 0, spacing: 'any' },
      notes: [
        makeNote(4, 8, { durationSteps: 8, voice: 2 }), // F3
        makeNote(3, 7, { durationSteps: 8, voice: 2 }), // A3
        makeNote(2, 9, { durationSteps: 8, voice: 2 }), // E4
        makeNote(1, 10, { durationSteps: 4, voice: 1, technique: 'v', vibratoKind: 'standard' }), // A4
      ],
    };
    // Later note on string 3 at step 8 caps new accompaniment duration to 4 steps.
    bar.columns[8] = {
      ...bar.columns[8]!,
      notes: [makeNote(3, 5, { durationSteps: 4, voice: 2 })],
    };

    const nextSpec = { rootPc: 5, quality: 'maj7' as const, inversion: 0, spacing: 'any' as const };
    // Put A4 (69) on string 0 fret 5, plus bass/inner voices on strings 2, 3, 4.
    const nextFrets = [5, null, 5, 3, null, null]; // F3(s3 f3=53), C4(s2 f5=60), A4(s0 f5=69)
    const updated = applyRevoicedGrip([bar], { barIndex: 0, stepInBar: 4, stringIndex: 0 }, nextSpec, nextFrets, tuning, 'flats');

    const prevNote = updated[0]!.columns[0]!.notes[0]!;
    expect(prevNote.durationSteps).toBe(4); // Trimmed from 8 to stop at step 4!

    const target = updated[0]!.columns[4]!;
    expect(target.chordSpec).toEqual(nextSpec);
    expect(target.chordName).toBe('Fmaj7');

    const melody = target.notes.find((n) => n.stringIndex === 0)!;
    expect(melody.midiNote).toBe(69);
    expect(melody.voice).toBe(1);
    expect(melody.technique).toBe('v');
    expect(melody.vibratoKind).toBe('standard');
    expect(melody.durationSteps).toBe(4);

    const bass = target.notes.find((n) => n.stringIndex === 3)!;
    expect(bass.voice).toBe(2);
    expect(bass.technique).toBeUndefined();
    expect(bass.durationSteps).toBe(4); // Capped by later event at step 8!

    const inner = target.notes.find((n) => n.stringIndex === 2)!;
    expect(inner.voice).toBe(2);
    expect(inner.durationSteps).toBe(8);
  });

  it('preserves Voice 1 on unpinned 2-voice revoice and strips stale tied/finger/trillFret', () => {
    const bar = createEmptyBar(0, 4, 16);
    bar.columns[4] = {
      ...bar.columns[4]!,
      chordName: 'Fmaj7',
      chordSpec: { rootPc: 5, quality: 'maj7', inversion: 0, spacing: 'any' },
      notes: [
        makeNote(4, 8, { durationSteps: 8, voice: 2 }),
        makeNote(1, 10, { durationSteps: 4, voice: 1, tied: true, finger: '4', trillFret: 12 }),
      ],
    };
    // New grip places highest note E4 (s0 f0 = 64) lower than original top A4 (69)
    const nextSpec = { rootPc: 5, quality: 'maj7' as const, inversion: 0, spacing: 'any' as const };
    const nextFrets = [0, null, 2, 3, null, null]; // F3(s3 f3=53), A3(s2 f2=57), E4(s0 f0=64)
    const updated = applyRevoicedGrip(
      [bar],
      { barIndex: 0, stepInBar: 4, stringIndex: 0 },
      nextSpec,
      nextFrets,
      tuning,
      'flats',
    );
    const notes = updated[0]!.columns[4]!.notes;
    const top = notes.find((n) => n.stringIndex === 0)!;
    expect(top.voice).toBe(1);
    expect(top.tied).toBeUndefined();
    expect(top.finger).toBeUndefined();
    expect(top.trillFret).toBeUndefined();
    expect(notes.filter((n) => n.stringIndex !== 0).every((n) => n.voice === 2)).toBe(true);
  });
});

describe('hasRevoiceTarget', () => {
  it('returns true only for chord columns or columns with chordSpec/chordName', async () => {
    const { hasRevoiceTarget } = await import('./tabRevoice');
    const bar = createEmptyBar(0, 4, 8);
    expect(hasRevoiceTarget(bar, 0)).toBe(false);
    bar.columns[0]!.notes = [makeNote(0, 5)];
    expect(hasRevoiceTarget(bar, 0)).toBe(false);
    bar.columns[2]!.chordName = 'Cmaj7';
    expect(hasRevoiceTarget(bar, 2)).toBe(true);
    bar.columns[4]!.chordSpec = { rootPc: 0, quality: 'major', inversion: 0, spacing: 'any' };
    expect(hasRevoiceTarget(bar, 4)).toBe(true);
  });
});
