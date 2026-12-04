import { computeMagnitudeSpectrum, scoreTargetsFromSpectrum } from '../audio/harmonicComb';
import { NOTES } from './music';
import type { TabNote } from './tabModel';
import { DEFAULT_GUITAR_TUNING_CONFIG, getStringOpenMidi, type GuitarTuningConfig } from './tuning';

export type OpenChordId =
  | 'G'
  | 'C'
  | 'D'
  | 'Em'
  | 'Am'
  | 'E'
  | 'A'
  | 'Dm'
  | 'F'
  | 'Fmaj7'
  | 'B7'
  | 'E7'
  | 'A7'
  | 'D7'
  | 'G7'
  | 'C7'
  | 'Cadd9';

export interface ChordVoicingSpec {
  readonly id: string;
  readonly name: string;
  readonly rootPc: number;
  /**
   * Standard 6-string fret positions ordered high-e (index 0) to low-E (index 5).
   * `null` = muted string (`X`), `0` = open string (`O`), `1..15` = fretted note.
   */
  readonly frets: readonly (number | null)[];
  /** Optional left-hand finger numbers ordered high-e (0) to low-E (5). */
  readonly fingers: readonly (number | null)[];
  /** Unique pitch classes (0..11) belonging to this chord. */
  readonly pitchClasses: readonly number[];
  /** Optional barre metadata for movable barre shapes (e.g. index finger barring fret N). */
  readonly barre?: {
    readonly fret: number;
    readonly fromString: number; // highest pitched string index (0 = high e)
    readonly toString: number;   // lowest pitched string index (4 = A or 5 = low E)
  };
}

export interface OpenChordDefinition extends ChordVoicingSpec {
  readonly id: OpenChordId;
}

export interface OpenChordProgression {
  readonly id: string;
  /** 1-based popularity rank (1 = most popular open chord progression on guitar). */
  readonly rank: number;
  readonly roman: string;
  readonly keyLabel: string;
  readonly feel: string;
  readonly chords: readonly OpenChordId[];
}

export interface ChordStringTarget {
  readonly stringIndex: number;
  readonly fret: number;
  readonly finger: number | null;
  readonly midiNote: number;
  readonly pitchClass: number;
  readonly noteName: string;
}

export interface OpenChordMatchEvaluation {
  readonly status: 'idle' | 'correct' | 'wrong';
  readonly matchedStrings: readonly number[];
  readonly wrongPitchClasses: readonly number[];
  readonly hitRatio: number;
}

function buildOpenChord(
  id: OpenChordId,
  name: string,
  rootPc: number,
  frets: readonly (number | null)[],
  fingers: readonly (number | null)[],
): OpenChordDefinition {
  const pcs = new Set<number>();
  frets.forEach((fret, stringIndex) => {
    if (fret === null) return;
    const midi = getStringOpenMidi(stringIndex, DEFAULT_GUITAR_TUNING_CONFIG) + fret;
    pcs.add(((midi % 12) + 12) % 12);
  });
  return {
    id,
    name,
    rootPc,
    frets,
    fingers,
    pitchClasses: Array.from(pcs).sort((a, b) => a - b),
  };
}

/**
 * Standard open-position guitar chord voicings (frets 0–4).
 * String index order: 0 = high e, 1 = B, 2 = G, 3 = D, 4 = A, 5 = low E.
 */
export const OPEN_CHORDS: Readonly<Record<OpenChordId, OpenChordDefinition>> = {
  G: buildOpenChord('G', 'G', 7, [3, 0, 0, 0, 2, 3], [3, null, null, null, 1, 2]),
  C: buildOpenChord('C', 'C', 0, [0, 1, 0, 2, 3, null], [null, 1, null, 2, 3, null]),
  D: buildOpenChord('D', 'D', 2, [2, 3, 2, 0, null, null], [2, 3, 1, null, null, null]),
  Em: buildOpenChord('Em', 'Em', 4, [0, 0, 0, 2, 2, 0], [null, null, null, 3, 2, null]),
  Am: buildOpenChord('Am', 'Am', 9, [0, 1, 2, 2, 0, null], [null, 1, 3, 2, null, null]),
  E: buildOpenChord('E', 'E', 4, [0, 0, 1, 2, 2, 0], [null, null, 1, 3, 2, null]),
  A: buildOpenChord('A', 'A', 9, [0, 2, 2, 2, 0, null], [null, 3, 2, 1, null, null]),
  Dm: buildOpenChord('Dm', 'Dm', 2, [1, 3, 2, 0, null, null], [1, 3, 2, null, null, null]),
  F: buildOpenChord('F', 'F', 5, [1, 1, 2, 3, null, null], [1, 1, 2, 3, null, null]),
  Fmaj7: buildOpenChord('Fmaj7', 'Fmaj7', 5, [0, 1, 2, 3, null, null], [null, 1, 2, 3, null, null]),
  B7: buildOpenChord('B7', 'B7', 11, [2, 0, 2, 1, 2, null], [4, null, 3, 1, 2, null]),
  E7: buildOpenChord('E7', 'E7', 4, [0, 0, 1, 0, 2, 0], [null, null, 1, null, 2, null]),
  A7: buildOpenChord('A7', 'A7', 9, [0, 2, 0, 2, 0, null], [null, 3, null, 2, null, null]),
  D7: buildOpenChord('D7', 'D7', 2, [2, 1, 2, 0, null, null], [3, 1, 2, null, null, null]),
  G7: buildOpenChord('G7', 'G7', 7, [1, 0, 0, 0, 2, 3], [1, null, null, null, 2, 3]),
  C7: buildOpenChord('C7', 'C7', 0, [0, 1, 3, 2, 3, null], [null, 1, 4, 2, 3, null]),
  Cadd9: buildOpenChord('Cadd9', 'Cadd9', 0, [3, 3, 0, 2, 3, null], [4, 3, null, 1, 2, null]),
};

/**
 * The 16 most common open-chord guitar progressions capturing ~95% of popular acoustic,
 * rock, pop, folk, country, and blues repertoire — ordered strictly by popularity.
 */
export const OPEN_CHORD_PROGRESSIONS: readonly OpenChordProgression[] = [
  { id: 'axis-g', rank: 1, roman: 'I – V – vi – IV', keyLabel: 'G', feel: 'Pop / Rock', chords: ['G', 'D', 'Em', 'C'] },
  { id: 'axis-c', rank: 2, roman: 'I – V – vi – IV', keyLabel: 'C', feel: 'Pop / Folk', chords: ['C', 'G', 'Am', 'F'] },
  { id: 'three-chord-g', rank: 3, roman: 'I – IV – V', keyLabel: 'G', feel: 'Folk / Country', chords: ['G', 'C', 'D'] },
  { id: 'three-chord-c', rank: 4, roman: 'I – IV – V', keyLabel: 'C', feel: 'Pop / Folk', chords: ['C', 'F', 'G'] },
  { id: 'three-chord-a', rank: 5, roman: 'I – IV – V', keyLabel: 'A', feel: 'Rock / Blues', chords: ['A', 'D', 'E'] },
  { id: 'three-chord-d', rank: 6, roman: 'I – IV – V', keyLabel: 'D', feel: 'Acoustic Rock', chords: ['D', 'G', 'A'] },
  { id: 'sensitive-g', rank: 7, roman: 'vi – IV – I – V', keyLabel: 'Em', feel: 'Anthem / Rock', chords: ['Em', 'C', 'G', 'D'] },
  { id: 'sensitive-c', rank: 8, roman: 'vi – IV – I – V', keyLabel: 'Am', feel: 'Modern Pop', chords: ['Am', 'F', 'C', 'G'] },
  { id: 'fifties-g', rank: 9, roman: 'I – vi – IV – V', keyLabel: 'G', feel: '50s Classic', chords: ['G', 'Em', 'C', 'D'] },
  { id: 'fifties-c', rank: 10, roman: 'I – vi – IV – V', keyLabel: 'C', feel: '50s Classic', chords: ['C', 'Am', 'F', 'G'] },
  { id: 'mixolydian-d', rank: 11, roman: 'I – ♭VII – IV', keyLabel: 'D', feel: 'Classic Rock', chords: ['D', 'C', 'G'] },
  { id: 'mixolydian-a', rank: 12, roman: 'I – ♭VII – IV', keyLabel: 'A', feel: 'Classic Rock', chords: ['A', 'G', 'D'] },
  { id: 'blues-e', rank: 13, roman: 'I – IV – V7', keyLabel: 'E', feel: 'Open Blues', chords: ['E', 'A', 'B7', 'E'] },
  { id: 'acoustic-em', rank: 14, roman: 'i – ♭III – ♭VII – IV', keyLabel: 'Em', feel: '90s Acoustic', chords: ['Em', 'G', 'D', 'A'] },
  { id: 'andalusian-am', rank: 15, roman: 'i – ♭VII – ♭VI – V', keyLabel: 'Am', feel: 'Minor Turnaround', chords: ['Am', 'G', 'F', 'E'] },
  { id: 'ii-v-i-c', rank: 16, roman: 'ii – V – I', keyLabel: 'C', feel: 'Jazz / Singer', chords: ['Dm', 'G', 'C'] },
];

export const DEFAULT_OPEN_CHORD_PROGRESSION_ID = OPEN_CHORD_PROGRESSIONS[0]!.id;

export function getOpenChordProgression(id: string): OpenChordProgression {
  return OPEN_CHORD_PROGRESSIONS.find((p) => p.id === id) ?? OPEN_CHORD_PROGRESSIONS[0]!;
}

/** Resolves all sounding string positions and MIDI targets for any chord voicing in the given tuning. */
export function getVoicingStringTargets(
  voicing: ChordVoicingSpec,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): readonly ChordStringTarget[] {
  const out: ChordStringTarget[] = [];
  for (let s = 0; s < Math.min(6, tuning.stringCount); s += 1) {
    const fret = voicing.frets[s] ?? null;
    if (fret === null) continue;
    const midiNote = getStringOpenMidi(s, tuning) + fret;
    const pc = ((midiNote % 12) + 12) % 12;
    out.push({
      stringIndex: s,
      fret,
      finger: voicing.fingers[s] ?? null,
      midiNote,
      pitchClass: pc,
      noteName: NOTES[pc] ?? '',
    });
  }
  return out;
}

/** Resolves all sounding string positions and MIDI targets for an open chord in the given tuning. */
export function getChordStringTargets(
  chordId: OpenChordId,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): readonly ChordStringTarget[] {
  return getVoicingStringTargets(OPEN_CHORDS[chordId], tuning);
}

/** Builds `TabNote[]` targets suitable for `scoreTargetsWithHarmonicComb`. */
export function openChordToTabNotes(
  chordId: OpenChordId,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): readonly TabNote[] {
  return getChordStringTargets(chordId, tuning).map((t) => ({
    stringIndex: t.stringIndex,
    fret: t.fret,
    midiNote: t.midiNote,
  }));
}

/**
 * Finds the best fretboard cell `(stringIndex, fret)` inside `[minFret..maxFret]` for a played MIDI note,
 * so wrong notes light up at their physical spot inside the visible fretboard window.
 */
export function findPositionInWindowForMidi(
  midiNote: number,
  minFret = 0,
  maxFret = 4,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): { stringIndex: number; fret: number } | null {
  const rounded = Math.round(midiNote);
  let best: { stringIndex: number; fret: number } | null = null;
  for (let s = 0; s < Math.min(6, tuning.stringCount); s += 1) {
    const fret = rounded - getStringOpenMidi(s, tuning);
    if (fret >= minFret && fret <= maxFret) {
      if (!best || fret < best.fret) {
        best = { stringIndex: s, fret };
      }
    }
  }
  return best;
}

/**
 * Finds the best open-position fret `(stringIndex, fret)` in frets 0–4 for a played MIDI note.
 */
export function findOpenPositionForMidi(
  midiNote: number,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): { stringIndex: number; fret: number } | null {
  return findPositionInWindowForMidi(midiNote, 0, 4, tuning);
}

/**
 * Polyphonic real-time chord evaluator for any open or movable barre chord voicing.
 * Combines FFT harmonic-comb per-string scoring with harmonic-aware 12-pitch-class chroma
 * filtering so target chords light up green and off-chord strums reliably light up red.
 */
export function evaluateChordVoicingAudioFrame(
  samples: Float32Array,
  sampleRate: number,
  voicing: ChordVoicingSpec,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): OpenChordMatchEvaluation {
  if (samples.length < 512 || sampleRate <= 0) {
    return { status: 'idle', matchedStrings: [], wrongPitchClasses: [], hitRatio: 0 };
  }

  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i] ?? 0;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms < 0.008) {
    return { status: 'idle', matchedStrings: [], wrongPitchClasses: [], hitRatio: 0 };
  }

  const targets = getVoicingStringTargets(voicing, tuning);
  const tabNotes = targets.map((t) => ({
    stringIndex: t.stringIndex,
    fret: t.fret,
    midiNote: t.midiNote,
  }));
  // Compute a single 8192-point magnitude spectrum shared by both harmonic-comb and chroma scoring.
  const { magnitudes, binHz, totalEnergy } = computeMagnitudeSpectrum(samples, sampleRate);
  const comb = scoreTargetsFromSpectrum(magnitudes, binHz, totalEnergy, tabNotes);

  const matchedStrings: number[] = [];
  targets.forEach((t, idx) => {
    const score = comb.notes[idx];
    if (!score) return;
    const isBassString = t.midiNote <= 52;
    const stringDetected =
      score.matched ||
      (isBassString
        ? score.snr >= 1.25 && score.fundamentalRatio >= 0.14 && Math.abs(score.centsError) <= 135
        : score.snr >= 2.4 && score.fundamentalRatio >= 0.14 && Math.abs(score.centsError) <= 75);
    if (stringDetected) {
      matchedStrings.push(t.stringIndex);
    }
  });

  // Compute 12-pitch-class harmonic chroma vector spanning open & movable barre fundamentals (MIDI 40..80)
  const chordPcSet = new Set(targets.map((t) => t.pitchClass));
  const targetOvertones: number[] = [];
  for (const t of targets) {
    const tf0 = 440 * Math.pow(2, (t.midiNote - 69) / 12);
    for (let h = 1; h <= 4; h += 1) {
      targetOvertones.push(tf0 * h);
    }
  }
  const isTargetOvertone = (freqHz: number): boolean =>
    targetOvertones.some((ov) => Math.abs(ov - freqHz) <= Math.max(ov * 0.032, binHz * 1.6));

  const minTargetMidi = Math.min(...targets.map((t) => t.midiNote));
  const maxTargetMidi = Math.max(...targets.map((t) => t.midiNote));
  const scanLo = Math.max(40, minTargetMidi - 5);
  const scanHi = Math.min(82, Math.max(72, maxTargetMidi + 5));

  const chroma = new Float64Array(12);
  let maxChroma = 0;
  for (let midi = scanLo; midi <= scanHi; midi += 1) {
    const f0 = 440 * Math.pow(2, (midi - 69) / 12);
    const pc = ((midi % 12) + 12) % 12;
    const isInChord = chordPcSet.has(pc);
    if (!isInChord && isTargetOvertone(f0)) continue;

    const bin = Math.round(f0 / binHz);
    if (bin <= 1 || bin >= magnitudes.length - 1) continue;
    const m = magnitudes[bin]!;
    const e = m * m;
    chroma[pc] = (chroma[pc] ?? 0) + e;
    if (chroma[pc]! > maxChroma) maxChroma = chroma[pc]!;
  }

  let inChordEnergy = 0;
  let outChordEnergy = 0;
  const wrongPitchClasses: number[] = [];
  let presentTargetPcs = 0;

  for (let pc = 0; pc < 12; pc += 1) {
    const e = chroma[pc] ?? 0;
    if (chordPcSet.has(pc)) {
      inChordEnergy += e;
      if (maxChroma > 0 && e >= maxChroma * 0.12) {
        presentTargetPcs += 1;
      }
    } else {
      outChordEnergy += e;
      if (maxChroma > 0 && e >= maxChroma * 0.38) {
        wrongPitchClasses.push(pc);
      }
    }
  }

  const requiredPcs = Math.min(chordPcSet.size, 3);
  const hitRatio = targets.length > 0 ? matchedStrings.length / targets.length : 0;
  const cleanRatio = inChordEnergy / Math.max(1e-12, inChordEnergy + outChordEnergy);
  const enoughStrings = matchedStrings.length >= Math.max(3, Math.ceil(targets.length * 0.6));

  if (
    enoughStrings &&
    presentTargetPcs >= requiredPcs &&
    wrongPitchClasses.length === 0 &&
    cleanRatio >= 0.65
  ) {
    return {
      status: 'correct',
      matchedStrings,
      wrongPitchClasses: [],
      hitRatio,
    };
  }

  if (wrongPitchClasses.length > 0 || cleanRatio < 0.58 || presentTargetPcs < requiredPcs) {
    return {
      status: 'wrong',
      matchedStrings,
      wrongPitchClasses,
      hitRatio,
    };
  }

  return {
    status: 'idle',
    matchedStrings,
    wrongPitchClasses: [],
    hitRatio,
  };
}

/** Polyphonic real-time open-chord evaluator. */
export function evaluateOpenChordAudioFrame(
  samples: Float32Array,
  sampleRate: number,
  chordId: OpenChordId,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): OpenChordMatchEvaluation {
  return evaluateChordVoicingAudioFrame(samples, sampleRate, OPEN_CHORDS[chordId], tuning);
}

/** Evaluates a single detected MIDI pitch against any open or movable barre chord voicing. */
export function evaluatePlayedMidiAgainstVoicing(
  midiNote: number,
  voicing: ChordVoicingSpec,
  minFret = 0,
  maxFret = 4,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): {
  readonly isChordTone: boolean;
  readonly pitchClass: number;
  readonly matchingStrings: readonly number[];
  readonly openPosition: { readonly stringIndex: number; readonly fret: number } | null;
} {
  const pc = ((Math.round(midiNote) % 12) + 12) % 12;
  const targets = getVoicingStringTargets(voicing, tuning);
  const matchingStrings = targets
    .filter((t) => t.pitchClass === pc)
    .map((t) => t.stringIndex);

  return {
    isChordTone: matchingStrings.length > 0,
    pitchClass: pc,
    matchingStrings,
    openPosition: findPositionInWindowForMidi(midiNote, minFret, maxFret, tuning),
  };
}

/**
 * Evaluates a single detected MIDI pitch against the active open chord.
 */
export function evaluatePlayedMidiAgainstOpenChord(
  midiNote: number,
  chordId: OpenChordId,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): {
  readonly isChordTone: boolean;
  readonly pitchClass: number;
  readonly matchingStrings: readonly number[];
  readonly openPosition: { readonly stringIndex: number; readonly fret: number } | null;
} {
  return evaluatePlayedMidiAgainstVoicing(midiNote, OPEN_CHORDS[chordId], 0, 4, tuning);
}

/** Computes the 4-fret visible window (`startFret..startFret+3`) for any open or movable barre voicing. */
export function resolveVoicingFretWindow(voicing: ChordVoicingSpec): {
  readonly isOpenWindow: boolean;
  readonly startFret: number;
  readonly frets: readonly number[];
} {
  const fretted = voicing.frets.filter((f): f is number => f !== null && f > 0);
  const minFret = fretted.length > 0 ? Math.min(...fretted) : 1;
  const maxFret = fretted.length > 0 ? Math.max(...fretted) : 4;
  const hasOpenStrings = voicing.frets.some((f) => f === 0);

  if (hasOpenStrings || (maxFret <= 4 && !voicing.barre)) {
    return { isOpenWindow: true, startFret: 1, frets: [1, 2, 3, 4] };
  }
  const base = Math.max(1, voicing.barre?.fret ?? minFret);
  return {
    isOpenWindow: base === 1 && !voicing.barre,
    startFret: base,
    frets: [base, base + 1, base + 2, base + 3],
  };
}

/** Advances the circular chord index by one step, reporting whether a full progression loop completed. */
export function advanceOpenChordCycle(
  currentIndex: number,
  progressionLength: number,
): { readonly nextIndex: number; readonly completedCycle: boolean } {
  const safeLen = Math.max(1, progressionLength);
  const nextIndex = (currentIndex + 1) % safeLen;
  return {
    nextIndex,
    completedCycle: nextIndex === 0,
  };
}
