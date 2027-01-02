import { scaleForMode, type ChordSequence, type SequenceChord } from './chordSequence';
import { DEFAULT_CHORD_SPEC, findChordVoicings, isChordShapeValid, type ChordSpec } from './chordVoicings';
import type { HandSpanCalibration } from './handSpan';
import { normalizeWorkspaceMode, resolveEffectiveFretCount } from './modes/specs';
import type { FretCountOption } from './modes/types';
import { inferTuningInstrument, type GuitarTuningConfig } from './tuning';
import type { PracticeData } from './types';

export function newChordId(): string {
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
}

export function chordNeckFrets(data: PracticeData, tuning: GuitarTuningConfig): FretCountOption {
  const mode = normalizeWorkspaceMode(data.workspaceMode);
  const instrument = inferTuningInstrument(tuning);
  const override = mode.instrument === instrument ? data.fretCountOverride : data.parkedWorkspaces?.[instrument]?.fretCountOverride;
  return resolveEffectiveFretCount({ ...mode, instrument }, tuning, override);
}

export function retuneSequence(
  sequence: ChordSequence,
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption,
  handSpan?: HandSpanCalibration,
): ChordSequence {
  const sameStrings = tuning.stringCount === sequence.tuning.stringCount
    && tuning.midiNotes.every((midi, i) => midi === sequence.tuning.midiNotes[i]);
  return {
    ...sequence,
    tuning,
    chords: sequence.chords.map((chord) => {
      const frets = chord.frets && isChordShapeValid(chord.spec, tuning, { frets: chord.frets }, numFrets, handSpan)
        ? chord.frets
        : findChordVoicings(chord.spec, tuning, 1, numFrets, undefined, undefined, undefined, handSpan)[0]?.frets ?? null;
      return { ...chord, frets, sourceFrets: sameStrings && frets === chord.frets ? chord.sourceFrets : undefined };
    }),
  };
}

export type StartingSequence = 'blank' | 'dm-f' | 'minor-ii-v';

export function createSequenceChord(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption,
  overlay: SequenceChord['overlay'] = null,
): SequenceChord {
  const frets = findChordVoicings(spec, tuning, 1, numFrets)[0]?.frets ?? null;
  return { id: newChordId(), spec, frets, overlay };
}

export function startSequence(
  kind: StartingSequence,
  tuning: GuitarTuningConfig,
  name: string,
  numFrets: FretCountOption,
): ChordSequence {
  const id = newChordId();
  if (kind === 'minor-ii-v') {
    return {
      id, name, key: { rootPc: 6, mode: 'minor' }, tuning,
      chords: [
        createSequenceChord({ ...DEFAULT_CHORD_SPEC, rootPc: 8, quality: 'm7b5' }, tuning, numFrets, scaleForMode(8, 'melodic-minor', 6)),
        createSequenceChord({ ...DEFAULT_CHORD_SPEC, rootPc: 1, quality: '7alt' }, tuning, numFrets, scaleForMode(1, 'melodic-minor', 7)),
      ],
    };
  }
  if (kind === 'dm-f') {
    const spec: ChordSpec = { rootPc: 2, quality: 'minor', inversion: 1, spacing: 'spread' };
    return {
      id, name, key: { rootPc: 2, mode: 'minor' }, tuning,
      chords: [createSequenceChord(spec, tuning, numFrets)],
    };
  }
  return { id, name, key: null, tuning, chords: [createSequenceChord(DEFAULT_CHORD_SPEC, tuning, numFrets)] };
}
