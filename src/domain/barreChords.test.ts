import { describe, expect, it } from 'vitest';
import {
  BARRE_CHORD_PROGRESSIONS,
  BARRE_CHORDS,
  DEFAULT_BARRE_CHORD_PROGRESSION_ID,
  getBarreChordProgression,
  type BarreChordId,
} from './barreChords';
import {
  evaluateChordVoicingAudioFrame,
  evaluatePlayedMidiAgainstVoicing,
  getVoicingStringTargets,
} from './openChords';

function synthesizeBarreChordSignal(chordId: BarreChordId, sampleRate = 48000, length = 4096): Float32Array {
  const voicing = BARRE_CHORDS[chordId];
  const targets = getVoicingStringTargets(voicing);
  const out = new Float32Array(length);
  const amp = 0.65 / Math.max(1, targets.length);

  for (const t of targets) {
    const f0 = 440 * Math.pow(2, (t.midiNote - 69) / 12);
    for (let i = 0; i < length; i += 1) {
      const sec = i / sampleRate;
      const val =
        Math.sin(2 * Math.PI * f0 * sec) * 1.0 +
        Math.sin(2 * Math.PI * f0 * 2 * sec) * 0.55 +
        Math.sin(2 * Math.PI * f0 * 3 * sec) * 0.3 +
        Math.sin(2 * Math.PI * f0 * 4 * sec) * 0.15;
      out[i] = (out[i] ?? 0) + val * amp;
    }
  }
  return out;
}

describe('barreChords domain', () => {
  it('orders popular barre chord progressions from rank 1..16 with valid movable barre voicings', () => {
    expect(BARRE_CHORD_PROGRESSIONS).toHaveLength(16);
    expect(BARRE_CHORD_PROGRESSIONS[0]!.chords).toEqual(['F', 'C', 'Dm', 'Bb']);
    expect(getBarreChordProgression('unknown').id).toBe(DEFAULT_BARRE_CHORD_PROGRESSION_ID);

    BARRE_CHORD_PROGRESSIONS.forEach((prog, idx) => {
      expect(prog.rank).toBe(idx + 1);
      expect(prog.chords.length).toBeGreaterThanOrEqual(3);
      for (const chordId of prog.chords) {
        const chord = BARRE_CHORDS[chordId];
        expect(chord).toBeDefined();
        expect(chord.barre).toBeDefined();
        expect(chord.barre!.fret).toBe(chord.baseFret);
        const expectedCount = chord.shape.startsWith('E-') ? 6 : 5;
        expect(getVoicingStringTargets(chord)).toHaveLength(expectedCount);
      }
    });
  });

  it('matches synthesized barre chords as correct (green) and rejects mismatched chords (red)', () => {
    const fAudio = synthesizeBarreChordSignal('F');
    const bmAudio = synthesizeBarreChordSignal('Bm');
    const gAudio = synthesizeBarreChordSignal('G');
    const dmAudio = synthesizeBarreChordSignal('Dm');

    expect(evaluateChordVoicingAudioFrame(fAudio, 48000, BARRE_CHORDS.F).status).toBe('correct');
    expect(evaluateChordVoicingAudioFrame(gAudio, 48000, BARRE_CHORDS.F).status).toBe('wrong');

    expect(evaluateChordVoicingAudioFrame(bmAudio, 48000, BARRE_CHORDS.Bm).status).toBe('correct');
    expect(evaluateChordVoicingAudioFrame(fAudio, 48000, BARRE_CHORDS.Bm).status).toBe('wrong');

    expect(evaluateChordVoicingAudioFrame(gAudio, 48000, BARRE_CHORDS.G).status).toBe('correct');
    expect(evaluateChordVoicingAudioFrame(dmAudio, 48000, BARRE_CHORDS.Dm).status).toBe('correct');
    expect(evaluateChordVoicingAudioFrame(dmAudio, 48000, BARRE_CHORDS.G).status).toBe('wrong');
  });

  it('evaluates single MIDI notes against movable barre chord windows', () => {
    // Low F (MIDI 41 = low E fret 1) belongs to F barre chord
    const fRoot = evaluatePlayedMidiAgainstVoicing(41, BARRE_CHORDS.F);
    expect(fRoot.isChordTone).toBe(true);
    expect(fRoot.matchingStrings).toContain(5);
    expect(fRoot.openPosition).toEqual({ stringIndex: 5, fret: 1 });

    // B (MIDI 47 = A string fret 2) is NOT in F major barre chord
    const wrong = evaluatePlayedMidiAgainstVoicing(47, BARRE_CHORDS.F);
    expect(wrong.isChordTone).toBe(false);
    expect(wrong.matchingStrings).toHaveLength(0);
  });
});
