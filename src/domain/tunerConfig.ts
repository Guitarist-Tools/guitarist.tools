/**
 * Pure domain model for the Polyphonic, Strobe & Multi-Temperament Tuner.
 *
 * Workspace `PracticeData.guitarTuning` stays strictly `4–8` integer MIDI notes so cross-device
 * sync (`src-tauri/src/sync/instrument.rs`) and Tab/Fretboard engines are completely untouched.
 * This layer reads Workspace Tuning by default and adds tuner-scoped extended targets (`4–12`
 * strings), concert `A4`, full-barre capo, 11 temperaments/sweetened presets, scale-length
 * inharmonicity priors, per-string cent trims, and two-strum 12th-fret intonation math.
 */
import type { PolyStringTarget, TunerMode } from '../audio/polyTunerTypes';
import type { SavedTuning } from './savedTunings';
import {
  formatMidiNoteName,
  formatMidiPitchClass,
  formatTuningShortName,
  type GuitarTuningConfig,
} from './tuning';

export type TunerDisplayMode = 'needle' | 'strobe';
export type TunerTargetSource = 'workspace' | 'extended';
export type TunerScaleProfile = 'short' | 'standard' | 'baritone' | 'multiscale';

export type TunerTemperamentId =
  | '12-tet'
  | 'sweetened-electric'
  | 'sweetened-acoustic'
  | 'sweetened-bass'
  | 'buzz-feiten'
  | 'just-5-limit'
  | 'just-7-limit'
  | 'meantone-quarter'
  | 'werckmeister-iii'
  | 'vallotti'
  | 'pythagorean';

export interface TunerExtendedPreset {
  readonly id: string;
  readonly name: string;
  readonly category: 'guitar' | 'bass' | 'pedal-steel' | 'acoustic';
  /** Open-string MIDI notes ordered high-to-low (index 0 = 1st/highest string). */
  readonly midiNotes: readonly number[];
  readonly defaultScale: TunerScaleProfile;
}

export const TUNER_EXTENDED_PRESETS: readonly TunerExtendedPreset[] = [
  // Extended-Range Guitars
  {
    id: 'ext-9-std',
    name: '9-String Guitar Standard (C#1)',
    category: 'guitar',
    midiNotes: [64, 59, 55, 50, 45, 40, 35, 30, 25],
    defaultScale: 'baritone',
  },
  {
    id: 'ext-9-drop-b0',
    name: '9-String Guitar Drop B0',
    category: 'guitar',
    midiNotes: [64, 59, 55, 50, 45, 40, 35, 30, 23],
    defaultScale: 'multiscale',
  },
  {
    id: 'ext-10-std',
    name: '10-String Guitar Standard (G#0)',
    category: 'guitar',
    midiNotes: [64, 59, 55, 50, 45, 40, 35, 30, 25, 20],
    defaultScale: 'multiscale',
  },
  {
    id: 'ext-baritone-b',
    name: 'Baritone Guitar B Standard',
    category: 'guitar',
    midiNotes: [59, 54, 50, 45, 40, 35],
    defaultScale: 'baritone',
  },
  {
    id: 'ext-baritone-a',
    name: 'Baritone Guitar A Standard',
    category: 'guitar',
    midiNotes: [57, 52, 48, 43, 38, 33],
    defaultScale: 'baritone',
  },
  // Extended-Range Basses
  {
    id: 'ext-7-bass-f0',
    name: '7-String Bass (F#0–C3)',
    category: 'bass',
    midiNotes: [48, 43, 38, 33, 28, 23, 18],
    defaultScale: 'multiscale',
  },
  {
    id: 'ext-7-bass-b0',
    name: '7-String Bass (B0–F3)',
    category: 'bass',
    midiNotes: [53, 48, 43, 38, 33, 28, 23],
    defaultScale: 'multiscale',
  },
  // Pedal Steel (10 strings, high-to-low)
  {
    id: 'ext-pedal-e9',
    name: '10-String Pedal Steel E9',
    category: 'pedal-steel',
    midiNotes: [66, 63, 68, 64, 59, 56, 54, 52, 50, 47],
    defaultScale: 'standard',
  },
  {
    id: 'ext-pedal-c6',
    name: '10-String Pedal Steel C6',
    category: 'pedal-steel',
    midiNotes: [67, 64, 60, 57, 55, 52, 48, 45, 41, 36],
    defaultScale: 'standard',
  },
  // Acoustic Family
  {
    id: 'ext-ukulele-high-g',
    name: 'Ukulele Standard (G4 C4 E4 A4)',
    category: 'acoustic',
    midiNotes: [69, 64, 60, 67],
    defaultScale: 'short',
  },
  {
    id: 'ext-mandolin',
    name: 'Mandolin (G3 D4 A4 E5)',
    category: 'acoustic',
    midiNotes: [76, 69, 62, 55],
    defaultScale: 'short',
  },
  {
    id: 'ext-banjo-5',
    name: '5-String Banjo Open G',
    category: 'acoustic',
    midiNotes: [62, 59, 55, 50, 67],
    defaultScale: 'short',
  },
];

export const A4_QUICK_PRESETS: readonly number[] = [440, 432, 442, 444, 415];
export const TUNER_MIN_A4_HZ = 400;
export const TUNER_MAX_A4_HZ = 480;
export const TUNER_MIN_STRINGS = 4;
export const TUNER_MAX_STRINGS = 12;
export const TUNER_MIN_MIDI = 18; // F#0
export const TUNER_MAX_MIDI = 84; // C6
export const TUNER_MAX_TRIM_CENTS = 50;

export const TEMPERAMENT_IDS: readonly TunerTemperamentId[] = [
  '12-tet',
  'sweetened-electric',
  'sweetened-acoustic',
  'sweetened-bass',
  'buzz-feiten',
  'just-5-limit',
  'just-7-limit',
  'meantone-quarter',
  'werckmeister-iii',
  'vallotti',
  'pythagorean',
];

/** Pitch-class cent deviations relative to `rootPc` (index `0..11`). */
const KEY_TEMPERAMENT_OFFSETS: Readonly<Record<string, readonly number[]>> = {
  // 5-limit Just Intonation (pure major/minor thirds & fifths)
  'just-5-limit': [0, 11.73, 3.91, 15.64, -13.69, -1.96, -9.78, 1.96, 13.69, -15.64, -3.91, -11.73],
  // 7-limit Just Intonation (harmonic 7th for slide, open tunings & blues drones)
  'just-7-limit': [0, 11.73, 3.91, 15.64, -13.69, -1.96, -17.49, 1.96, 13.69, -15.64, -31.17, -11.73],
  // 1/4-comma meantone
  'meantone-quarter': [0, -24.0, -6.84, 10.26, -13.69, 3.42, -20.53, -3.42, -27.37, -10.26, 6.84, -17.11],
  // Werckmeister III well-temperament
  'werckmeister-iii': [0, -9.78, -7.82, -5.87, -9.78, -1.96, -11.73, -3.91, -7.82, -11.73, -3.91, -7.82],
  // Vallotti well-temperament
  vallotti: [0, -5.87, -3.91, -1.96, -7.82, 1.96, -7.82, -1.96, -3.91, -5.87, 0.0, -5.87],
  // Pythagorean (pure 3:2 fifths)
  pythagorean: [0, 13.69, 3.91, -5.87, 7.82, -1.96, 11.73, 1.96, -7.82, 5.87, -3.91, 9.78],
};

export function isKeyAnchoredTemperament(id: TunerTemperamentId): boolean {
  return id in KEY_TEMPERAMENT_OFFSETS;
}

export interface TunerPreferences {
  readonly mode: TunerMode;
  readonly display: TunerDisplayMode;
  readonly targetSource: TunerTargetSource;
  readonly extendedPresetId: string;
  readonly customStringCount: number;
  readonly customMidiNotes: readonly number[];
  readonly a4Hz: number;
  readonly capoFret: number;
  readonly temperament: TunerTemperamentId;
  readonly temperamentRootPc: number;
  readonly scaleProfile: TunerScaleProfile;
  /** Manual cent trims indexed low-to-high (`0` = lowest string). */
  readonly stringCentTrims: readonly number[];
}

export const DEFAULT_TUNER_PREFS: TunerPreferences = {
  mode: 'auto',
  display: 'needle',
  targetSource: 'workspace',
  extendedPresetId: 'ext-9-std',
  customStringCount: 9,
  customMidiNotes: [64, 59, 55, 50, 45, 40, 35, 30, 25],
  a4Hz: 440,
  capoFret: 0,
  temperament: '12-tet',
  temperamentRootPc: 0,
  scaleProfile: 'standard',
  stringCentTrims: [],
};

const STORAGE_KEY = 'gt_poly_tuner_prefs_v1';
const PREFS_EVENT = 'guitarist-tools:poly-tuner-prefs-changed';

export function normalizeTunerPrefs(raw: Partial<TunerPreferences> | null | undefined): TunerPreferences {
  const mode: TunerMode =
    raw?.mode === 'poly' || raw?.mode === 'chromatic' ? raw.mode : 'auto';
  const display: TunerDisplayMode = raw?.display === 'strobe' ? 'strobe' : 'needle';
  const targetSource: TunerTargetSource =
    raw?.targetSource === 'extended' ? 'extended' : 'workspace';
  const extendedPresetId =
    typeof raw?.extendedPresetId === 'string' && raw.extendedPresetId.trim().length > 0
      ? raw.extendedPresetId
      : DEFAULT_TUNER_PREFS.extendedPresetId;
  const customStringCount = Math.max(
    TUNER_MIN_STRINGS,
    Math.min(TUNER_MAX_STRINGS, Math.round(raw?.customStringCount ?? 9)),
  );
  const rawMidi = Array.isArray(raw?.customMidiNotes) ? raw.customMidiNotes : DEFAULT_TUNER_PREFS.customMidiNotes;
  const cleanMidi = rawMidi
    .slice(0, TUNER_MAX_STRINGS)
    .map((m) =>
      typeof m === 'number' && Number.isFinite(m)
        ? Math.max(TUNER_MIN_MIDI, Math.min(TUNER_MAX_MIDI, Math.round(m)))
        : 40,
    );
  while (cleanMidi.length < customStringCount) {
    const lowest = cleanMidi[cleanMidi.length - 1] ?? 40;
    cleanMidi.push(Math.max(TUNER_MIN_MIDI, lowest - 5));
  }
  const a4Raw = typeof raw?.a4Hz === 'number' && Number.isFinite(raw.a4Hz) ? raw.a4Hz : 440;
  const a4Hz = Math.round(Math.max(TUNER_MIN_A4_HZ, Math.min(TUNER_MAX_A4_HZ, a4Raw)) * 10) / 10;
  const capoFret = Math.max(0, Math.min(12, Math.round(raw?.capoFret ?? 0)));
  const temperament: TunerTemperamentId =
    raw?.temperament && (TEMPERAMENT_IDS as readonly string[]).includes(raw.temperament)
      ? raw.temperament
      : '12-tet';
  const temperamentRootPc = (((Math.round(raw?.temperamentRootPc ?? 0)) % 12) + 12) % 12;
  const scaleProfile: TunerScaleProfile =
    raw?.scaleProfile === 'short' ||
    raw?.scaleProfile === 'baritone' ||
    raw?.scaleProfile === 'multiscale'
      ? raw.scaleProfile
      : 'standard';
  const stringCentTrims = Array.isArray(raw?.stringCentTrims)
    ? raw.stringCentTrims.slice(0, TUNER_MAX_STRINGS).map((c) => {
        if (typeof c !== 'number' || !Number.isFinite(c)) return 0;
        return Math.round(Math.max(-TUNER_MAX_TRIM_CENTS, Math.min(TUNER_MAX_TRIM_CENTS, c)) * 10) / 10;
      })
    : [];

  return {
    mode,
    display,
    targetSource,
    extendedPresetId,
    customStringCount,
    customMidiNotes: cleanMidi,
    a4Hz,
    capoFret,
    temperament,
    temperamentRootPc,
    scaleProfile,
    stringCentTrims,
  };
}

export function loadTunerPrefs(): TunerPreferences {
  if (typeof window === 'undefined') return DEFAULT_TUNER_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_TUNER_PREFS;
    return normalizeTunerPrefs(JSON.parse(raw) as Partial<TunerPreferences>);
  } catch {
    return DEFAULT_TUNER_PREFS;
  }
}

export function saveTunerPrefs(patch: Partial<TunerPreferences>): TunerPreferences {
  const next = normalizeTunerPrefs({ ...loadTunerPrefs(), ...patch });
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent<TunerPreferences>(PREFS_EVENT, { detail: next }));
      }
    } catch {
      // Ignore storage quota errors.
    }
  }
  return next;
}

export function subscribeTunerPrefs(listener: (prefs: TunerPreferences) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<TunerPreferences>).detail;
    listener(detail ?? loadTunerPrefs());
  };
  window.addEventListener(PREFS_EVENT, handler);
  return () => {
    if (typeof window.removeEventListener === 'function') {
      window.removeEventListener(PREFS_EVENT, handler);
    }
  };
}

const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'] as const;

/** Estimates wound/plain string stiffness inharmonicity `B_s` from sounded MIDI pitch & scale profile. */
export function estimateInharmonicityB(midi: number, scale: TunerScaleProfile): number {
  // Base curve matches physical steel-core guitar & bass strings (low wound strings have higher B).
  let base: number;
  if (midi <= 22) base = 0.00052; // F#0..A#0
  else if (midi <= 26) base = 0.00042; // B0..D1
  else if (midi <= 31) base = 0.00030; // D#1..G1
  else if (midi <= 36) base = 0.00018; // G#1..C2
  else if (midi <= 42) base = 0.00009; // C#2..F#2
  else if (midi <= 48) base = 0.000055; // G2..C3
  else if (midi <= 54) base = 0.000035; // C#3..F#3
  else if (midi <= 59) base = 0.000022; // G3..B3
  else base = 0.000015; // C4+

  // Longer scale length lowers inharmonicity (B proportional to 1 / L^2).
  if (scale === 'short') return base * 1.18;
  if (scale === 'baritone') return base * 0.80;
  if (scale === 'multiscale') return midi <= 42 ? base * 0.72 : base * 0.96;
  return base;
}

/** Computes the system temperament cent offset for a single sounded string pitch. */
export function computeTemperamentOffsetCents(
  temperament: TunerTemperamentId,
  soundedMidi: number,
  rootPc: number,
  stringIndexHighToLow: number,
  stringCount: number,
): number {
  if (temperament === '12-tet') return 0;

  if (temperament === 'sweetened-electric') {
    // Classic electric guitar sweetened nut/B-string compensation (subtle warm major thirds).
    const offsetsFromHigh = [-1.0, -1.8, -1.2, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    return offsetsFromHigh[stringIndexHighToLow] ?? 0;
  }

  if (temperament === 'sweetened-acoustic') {
    // Slightly flatter wound G/D/A to offset higher acoustic saddle/nut stretch.
    const offsetsFromHigh = [0.0, -1.5, -2.2, -1.8, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    return offsetsFromHigh[stringIndexHighToLow] ?? 0;
  }

  if (temperament === 'sweetened-bass') {
    // Gentle low-end stretch compensation preventing sharp attack beating on heavy bass strings.
    const posFromLow = Math.max(0, stringCount - 1 - stringIndexHighToLow);
    if (soundedMidi <= 26) return -2.0;
    if (posFromLow === 0) return -1.5;
    if (posFromLow === 1) return -0.8;
    return 0;
  }

  if (temperament === 'buzz-feiten') {
    // Published Buzz Feiten open-string compensation offsets (cents) high-to-low (E B G D A E).
    const offsetsFromHigh = [0.0, 1.0, -2.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    return offsetsFromHigh[stringIndexHighToLow] ?? 0;
  }

  const table = KEY_TEMPERAMENT_OFFSETS[temperament];
  if (table) {
    const pc = ((soundedMidi % 12) + 12) % 12;
    const rel = ((pc - rootPc) % 12 + 12) % 12;
    return table[rel] ?? 0;
  }
  return 0;
}

export interface ResolvedTunerString {
  /** Low-to-high display index (`0` = lowest string). */
  readonly lowIndex: number;
  /** High-to-low guitar string index (`0` = 1st/highest string). */
  readonly stringIndex: number;
  readonly midi: number;
  readonly soundedMidi: number;
  readonly note: string;
  readonly label: string;
  readonly name: string;
  readonly systemOffsetCents: number;
  readonly trimCents: number;
  readonly totalOffsetCents: number;
  readonly targetHz: number;
  readonly inharmonicityB: number;
  readonly captureCents: number;
}

export interface ResolvedTunerSpec {
  readonly tuningName: string;
  readonly stringCount: number;
  readonly strings: readonly ResolvedTunerString[];
  readonly dspTargets: readonly PolyStringTarget[];
  readonly openLabelsSummary: string;
}

export function resolveTunerStrings(
  prefs: TunerPreferences,
  workspaceTuning: GuitarTuningConfig,
  savedTunings?: readonly SavedTuning[],
): ResolvedTunerSpec {
  let midiHighToLow: readonly number[];
  let tuningName: string;

  if (prefs.targetSource === 'extended') {
    const preset = TUNER_EXTENDED_PRESETS.find((p) => p.id === prefs.extendedPresetId);
    if (preset) {
      midiHighToLow = preset.midiNotes;
      tuningName = preset.name;
    } else {
      midiHighToLow = prefs.customMidiNotes.slice(0, prefs.customStringCount);
      const savedMatch = savedTunings?.find(
        (entry) =>
          entry.tuning.midiNotes.length === midiHighToLow.length &&
          entry.tuning.midiNotes.every((m, idx) => m === midiHighToLow[idx]),
      );
      tuningName = savedMatch ? savedMatch.name : `${midiHighToLow.length}-String Custom`;
    }
  } else {
    midiHighToLow = workspaceTuning.midiNotes;
    tuningName = formatTuningShortName(workspaceTuning, savedTunings);
  }

  const count = midiHighToLow.length;
  const strings: ResolvedTunerString[] = [];
  const dspTargets: PolyStringTarget[] = [];

  for (let lowIdx = 0; lowIdx < count; lowIdx += 1) {
    const highIdx = count - 1 - lowIdx;
    const midi = midiHighToLow[highIdx] ?? 40;
    const soundedMidi = midi + prefs.capoFret;
    const systemOffsetCents =
      Math.round(
        computeTemperamentOffsetCents(
          prefs.temperament,
          soundedMidi,
          prefs.temperamentRootPc,
          highIdx,
          count,
        ) * 10,
      ) / 10;
    const trimCents = prefs.stringCentTrims[lowIdx] ?? 0;
    const totalOffsetCents = Math.round((systemOffsetCents + trimCents) * 10) / 10;
    const targetHz =
      prefs.a4Hz * 2 ** (((soundedMidi - 69) * 100 + totalOffsetCents) / 1200);
    const inharmonicityB = estimateInharmonicityB(soundedMidi, prefs.scaleProfile);
    const captureCents = 75;

    strings.push({
      lowIndex: lowIdx,
      stringIndex: highIdx,
      midi,
      soundedMidi,
      note: formatMidiPitchClass(soundedMidi),
      label: formatMidiNoteName(soundedMidi),
      name: ORDINALS[highIdx] ?? `${highIdx + 1}th`,
      systemOffsetCents,
      trimCents,
      totalOffsetCents,
      targetHz,
      inharmonicityB,
      captureCents,
    });
    dspTargets.push({
      targetHz,
      inharmonicityB,
      captureCents,
    });
  }

  return {
    tuningName,
    stringCount: count,
    strings,
    dspTargets,
    openLabelsSummary: strings.map((s) => s.label).join(' · '),
  };
}

export type IntonationVerdict = 'intonated' | 'move-back' | 'move-forward';

export interface SaddleIntonationResult {
  readonly openCents: number;
  readonly twelfthCents: number;
  readonly deltaCents: number;
  readonly verdict: IntonationVerdict;
}

/** Evaluates saddle adjustment from open-string vs 12th-fret cents readings. */
export function evaluateSaddleIntonation(
  openCents: number,
  twelfthCents: number,
  toleranceCents = 2.0,
): SaddleIntonationResult {
  const deltaCents = Math.round((twelfthCents - openCents) * 10) / 10;
  let verdict: IntonationVerdict = 'intonated';
  if (deltaCents > toleranceCents) {
    // 12th fret plays sharp -> lengthen vibrating string -> move saddle back away from neck.
    verdict = 'move-back';
  } else if (deltaCents < -toleranceCents) {
    // 12th fret plays flat -> shorten vibrating string -> move saddle forward toward neck.
    verdict = 'move-forward';
  }
  return {
    openCents: Math.round(openCents * 10) / 10,
    twelfthCents: Math.round(twelfthCents * 10) / 10,
    deltaCents,
    verdict,
  };
}

export const POLY_LOCK_ENTER_CENTS = 3.0;
export const POLY_LOCK_EXIT_CENTS = 4.3;
export const POLY_CLOSE_CENTS = 9.0;
export const POLY_LED_STEPS = 7;

export type PolyLedTone = 'good' | 'close' | 'off' | 'idle';

export interface PolyLedSegment {
  /** `+7..+1` sharp above center, `0` center match bar, `-1..-7` flat below center. */
  readonly step: number;
  readonly lit: boolean;
  readonly opacity: number;
  readonly tone: PolyLedTone;
}

/** Schmitt-trigger lock hysteresis: enters green at `±3.0¢`, holds until `±4.3¢`. */
export function resolvePolyStringLock(cents: number, wasLocked: boolean): boolean {
  const abs = Math.abs(cents);
  return wasLocked ? abs <= POLY_LOCK_EXIT_CENTS : abs <= POLY_LOCK_ENTER_CENTS;
}

/**
 * Maps signed cents non-linearly into `[-7, +7]` so players get high visual resolution
 * near `0¢` (zoomed fine zone `3..10¢`) and compressed coarse range far from target (`25..50¢+`).
 */
export function centsToZoomedLedPosition(cents: number): number {
  if (!Number.isFinite(cents) || cents === 0) return 0;
  const sign = cents < 0 ? -1 : 1;
  const abs = Math.min(50, Math.abs(cents));
  let mag: number;
  if (abs <= 3) {
    mag = abs / 3;
  } else if (abs <= 10) {
    mag = 1.0 + ((abs - 3) / 7) * 3.2;
  } else if (abs <= 25) {
    mag = 4.2 + ((abs - 10) / 15) * 1.6;
  } else {
    mag = 5.8 + ((abs - 25) / 25) * 1.2;
  }
  return sign * mag;
}

/** Builds 15 vertical LED descriptors ordered top-to-bottom (`+7..-7`) for a poly string lane. */
export function computePolyLedSegments(
  cents: number,
  locked: boolean,
  level: number,
): readonly PolyLedSegment[] {
  const absCents = Math.abs(cents);
  const pos = centsToZoomedLedPosition(cents);
  const absPos = Math.abs(pos);
  const dir = pos > 0 ? 1 : pos < 0 ? -1 : 0;
  const clampedLevel = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
  const levelBoost = 0.78 + 0.22 * clampedLevel;
  const activeTone: PolyLedTone = absCents <= POLY_CLOSE_CENTS ? 'close' : 'off';

  const segments: PolyLedSegment[] = [];
  for (let step = POLY_LED_STEPS; step >= -POLY_LED_STEPS; step -= 1) {
    if (step === 0) {
      segments.push({
        step: 0,
        lit: locked,
        opacity: locked ? 1 : 0.3,
        tone: locked ? 'good' : 'idle',
      });
      continue;
    }

    if (locked) {
      if (absCents >= 1.2 && step === (cents > 0 ? 1 : -1)) {
        const microOpacity = 0.18 + 0.24 * Math.min(1, (absCents - 1.2) / 1.8);
        segments.push({
          step,
          lit: true,
          opacity: Math.round(microOpacity * 100) / 100,
          tone: 'good',
        });
      } else {
        segments.push({ step, lit: false, opacity: 0.14, tone: 'idle' });
      }
      continue;
    }

    const s = Math.abs(step);
    const sameSide = (step > 0 && dir > 0) || (step < 0 && dir < 0);
    if (!sameSide || absPos === 0) {
      segments.push({ step, lit: false, opacity: 0.14, tone: 'idle' });
      continue;
    }

    const fullSteps = Math.floor(absPos);
    const frac = absPos - fullSteps;
    if (s <= fullSteps) {
      const opacity = (0.72 + 0.28 * (s / Math.max(1, absPos))) * levelBoost;
      segments.push({
        step,
        lit: true,
        opacity: Math.round(Math.min(1, opacity) * 100) / 100,
        tone: activeTone,
      });
    } else if (s === fullSteps + 1 && frac > 0.01) {
      const opacity = Math.max(0.22, frac * 0.9) * levelBoost;
      segments.push({
        step,
        lit: true,
        opacity: Math.round(Math.min(1, opacity) * 100) / 100,
        tone: activeTone,
      });
    } else {
      segments.push({ step, lit: false, opacity: 0.14, tone: 'idle' });
    }
  }
  return segments;
}

export interface PolyConsensusEntry {
  readonly label: string;
  readonly cents: number;
  readonly locked: boolean;
}

export type PolyInstrumentConsensus =
  | { readonly state: 'waiting' }
  | { readonly state: 'in-tune'; readonly avgAbsCents: number; readonly activeCount: number }
  | {
      readonly state: 'adjust';
      readonly worstLabel: string;
      readonly worstCents: number;
      readonly offCount: number;
    };

/**
 * Evaluates whole-instrument tuning status so players can see when all ringing strings
 * are physically in tune together rather than chasing ±0.5¢ micro-beating.
 */
export function evaluatePolyInstrumentConsensus(
  entries: readonly (PolyConsensusEntry | null)[],
  totalStrings: number,
): PolyInstrumentConsensus {
  const active = entries.filter((entry): entry is PolyConsensusEntry => entry !== null);
  if (active.length === 0) {
    return { state: 'waiting' };
  }

  let sumAbs = 0;
  let sumSq = 0;
  let offCount = 0;
  let worst = active[0]!;
  for (const entry of active) {
    const abs = Math.abs(entry.cents);
    sumAbs += abs;
    sumSq += entry.cents * entry.cents;
    if (!entry.locked && abs > 3.8) {
      offCount += 1;
    }
    if (abs > Math.abs(worst.cents)) {
      worst = entry;
    }
  }

  const minStrings = Math.min(Math.max(1, totalStrings), Math.max(3, Math.ceil(totalStrings * 0.65)));
  const rms = Math.sqrt(sumSq / active.length);
  const avgAbsCents = Math.round((sumAbs / active.length) * 10) / 10;

  if (active.length >= minStrings && offCount === 0 && rms <= 2.5) {
    return { state: 'in-tune', avgAbsCents, activeCount: active.length };
  }

  return {
    state: 'adjust',
    worstLabel: worst.label,
    worstCents: Math.round(worst.cents * 10) / 10,
    offCount: Math.max(1, offCount),
  };
}
