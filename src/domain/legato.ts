import { NOTES } from './music';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  inferTuningInstrument,
  type GuitarTuningConfig,
} from './tuning';

export type LegatoDrillId =
  | 'hammer-climb'
  | 'pull-cascade'
  | 'hp-roll'
  | 'trill-34'
  | 'trill-12'
  | 'scale-3nps';

export type LegatoArticulation = 'pick' | 'h' | 'p';

export interface LegatoStep {
  index: number;
  stringIndex: number; // 0 = high e ... 5 = low E
  stringLabel: string;
  fret: number;
  midiNote: number;
  noteName: string;
  articulation: LegatoArticulation;
  /** Suggested fretting finger (1=index, 2=middle, 3=ring, 4=pinky). */
  finger: 1 | 2 | 3 | 4;
}

export interface LegatoDrillSpec {
  id: LegatoDrillId;
  name: string;
  shortName: string;
  tagline: string;
  defaultBpm: number;
  singleStringCustomizable: boolean;
  tip: string;
}

export const LEGATO_DRILLS: readonly LegatoDrillSpec[] = [
  {
    id: 'hammer-climb',
    name: 'Hammer-On Climb (3NPS)',
    shortName: 'Hammer Climb',
    tagline: 'Pick only note 1 on each string, then hammer frets 2 & 3 with firm fingertip snap',
    defaultBpm: 95,
    singleStringCustomizable: false,
    tip: 'Keep your index finger anchored while hammering with middle/ring and pinky — aim for identical volume across all 3 notes.',
  },
  {
    id: 'pull-cascade',
    name: 'Pull-Off Cascade (3NPS)',
    shortName: 'Pull-Off Cascade',
    tagline: 'Pick only the highest note per string and snap downward with crisp pull-offs',
    defaultBpm: 95,
    singleStringCustomizable: false,
    tip: 'Pre-plant lower fingers before pulling off. Flick slightly downward across the string instead of lifting straight up.',
  },
  {
    id: 'hp-roll',
    name: 'Continuous H/P Roll (1-3-4-3-1)',
    shortName: 'H/P Roll',
    tagline: 'Classic rock/metal single-string legato loop — pick once, keep the string singing',
    defaultBpm: 110,
    singleStringCustomizable: true,
    tip: 'Relax your fretting thumb behind the neck and keep every hammer-on and pull-off rhythmically even without re-picking.',
  },
  {
    id: 'trill-34',
    name: 'Ring–Pinky Trill (3–4)',
    shortName: '3–4 Trill',
    tagline: 'Rapid h/p alternation building ring and pinky independence & stamina',
    defaultBpm: 100,
    singleStringCustomizable: true,
    tip: 'Keep movements tiny (hover 3–4 mm above the fret). Stop and shake out your hand if you feel forearm tension.',
  },
  {
    id: 'trill-12',
    name: 'Index–Middle Trill (1–2)',
    shortName: '1–2 Trill',
    tagline: 'High-speed semitone/whole-step trill for crisp hammer-pull precision',
    defaultBpm: 120,
    singleStringCustomizable: true,
    tip: 'Match the volume of every pull-off to the hammer-on so the trill sounds like a smooth, even stream.',
  },
  {
    id: 'scale-3nps',
    name: 'Full 6-String 3NPS Legato',
    shortName: '6-String 3NPS',
    tagline: 'Complete minor scale legato ascent across all 6 strings (only 6 picks for 18 notes)',
    defaultBpm: 88,
    singleStringCustomizable: false,
    tip: 'Use your picking hand palm to lightly mute lower strings as you cross upward so unused strings stay silent.',
  },
];

export function getLegatoDrillSpec(id: LegatoDrillId): LegatoDrillSpec {
  return LEGATO_DRILLS.find((d) => d.id === id) ?? LEGATO_DRILLS[0]!;
}

function makeStep(
  index: number,
  stringIndex: number,
  fret: number,
  articulation: LegatoArticulation,
  finger: 1 | 2 | 3 | 4,
  tuning: GuitarTuningConfig,
  stringLabels: readonly string[],
): LegatoStep {
  const clampedStr = Math.max(0, Math.min(tuning.stringCount - 1, stringIndex));
  const clampedFret = Math.max(0, Math.min(24, fret));
  const midiNote = (tuning.midiNotes[clampedStr] ?? 55) + clampedFret;
  const noteName = `${NOTES[((midiNote % 12) + 12) % 12] ?? ''}${Math.floor(midiNote / 12) - 1}`;
  return {
    index,
    stringIndex: clampedStr,
    stringLabel: stringLabels[clampedStr] ?? 'G',
    fret: clampedFret,
    midiNote,
    noteName,
    articulation,
    finger,
  };
}

const NATURAL_MINOR_INTERVALS: ReadonlySet<number> = new Set([0, 2, 3, 5, 7, 8, 10]);

/** Derives a natural-minor 3NPS sequence across `stringIndices` (low-to-high) from tuning intervals. */
function buildNaturalMinor3NpsRaw(
  stringIndices: readonly number[],
  baseFret: number,
  tuning: GuitarTuningConfig,
  descending: boolean,
): Array<[number, number, LegatoArticulation, 1 | 2 | 3 | 4]> {
  const firstString = stringIndices[0];
  if (firstString === undefined) return [];
  const rootMidi = (tuning.midiNotes[firstString] ?? 40) + baseFret;
  const rootPc = ((rootMidi % 12) + 12) % 12;

  const perString: Array<{ str: number; frets: [number, number, number] }> = [];
  let cursorMidi = rootMidi;

  for (const s of stringIndices) {
    const openMidi = tuning.midiNotes[s] ?? 40;
    const frets: number[] = [];
    let searchMidi = Math.max(openMidi, cursorMidi);
    const maxMidi = openMidi + 24;
    while (frets.length < 3 && searchMidi <= maxMidi) {
      const rel = (((searchMidi % 12) + 12) % 12 - rootPc + 12) % 12;
      if (NATURAL_MINOR_INTERVALS.has(rel)) {
        frets.push(searchMidi - openMidi);
        cursorMidi = searchMidi + 1;
      }
      searchMidi++;
    }
    if (frets.length === 3) {
      perString.push({ str: s, frets: [frets[0]!, frets[1]!, frets[2]!] });
    }
  }

  const out: Array<[number, number, LegatoArticulation, 1 | 2 | 3 | 4]> = [];
  const ordered = descending ? [...perString].reverse() : perString;
  for (const { str, frets } of ordered) {
    const [f0, f1, f2] = frets;
    const midFinger: 2 | 3 = f1 - f0 === 1 ? 2 : 3;
    if (descending) {
      out.push([str, f2, 'pick', 4], [str, f1, 'p', midFinger], [str, f0, 'p', 1]);
    } else {
      out.push([str, f0, 'pick', 1], [str, f1, 'h', midFinger], [str, f2, 'h', 4]);
    }
  }
  return out;
}

/**
 * Generates the exact fret/string/articulation sequence for a legato drill at a chosen
 * base fret position (`baseFret`, e.g. 5, 7, 9, 12), single-string index, and tuning (4–8 strings).
 */
export function buildLegatoSteps(
  drillId: LegatoDrillId,
  baseFret: number,
  singleStringIndex = 2,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): LegatoStep[] {
  const f = Math.max(3, Math.min(15, Math.round(baseFret)));
  const stringLabels = getTuningStringLabels(tuning);
  const clampedSingle = Math.max(0, Math.min(tuning.stringCount - 1, singleStringIndex));
  const raw: Array<[number, number, LegatoArticulation, 1 | 2 | 3 | 4]> = [];
  const topThreeStrings = [Math.min(2, tuning.stringCount - 1), Math.min(1, tuning.stringCount - 1), 0];
  const allStringsLowToHigh = Array.from(
    { length: tuning.stringCount },
    (_, i) => tuning.stringCount - 1 - i,
  );

  const isGuitarTuning = inferTuningInstrument(tuning) === 'guitar' && tuning.stringCount >= 6;

  switch (drillId) {
    case 'hammer-climb':
      if (isGuitarTuning) {
        // Anchored-index 3NPS box on top 3 guitar strings: G(f, f+2, f+3), B(f, f+1, f+3), e(f, f+1, f+3)
        raw.push(
          [2, f, 'pick', 1], [2, f + 2, 'h', 3], [2, f + 3, 'h', 4],
          [1, f, 'pick', 1], [1, f + 1, 'h', 2], [1, f + 3, 'h', 4],
          [0, f, 'pick', 1], [0, f + 1, 'h', 2], [0, f + 3, 'h', 4],
        );
      } else {
        raw.push(...buildNaturalMinor3NpsRaw(topThreeStrings, f, tuning, false));
      }
      break;

    case 'pull-cascade':
      if (isGuitarTuning) {
        // Descending anchored-index 3NPS box on top 3 guitar strings
        raw.push(
          [0, f + 3, 'pick', 4], [0, f + 1, 'p', 2], [0, f, 'p', 1],
          [1, f + 3, 'pick', 4], [1, f + 1, 'p', 2], [1, f, 'p', 1],
          [2, f + 3, 'pick', 4], [2, f + 2, 'p', 3], [2, f, 'p', 1],
        );
      } else {
        raw.push(...buildNaturalMinor3NpsRaw(topThreeStrings, f, tuning, true));
      }
      break;

    case 'hp-roll':
      // 6-note single-string legato roll (e.g. 7 h 9 h 10 p 9 p 7 h 9)
      raw.push(
        [clampedSingle, f, 'pick', 1],
        [clampedSingle, f + 2, 'h', 3],
        [clampedSingle, f + 3, 'h', 4],
        [clampedSingle, f + 2, 'p', 3],
        [clampedSingle, f, 'p', 1],
        [clampedSingle, f + 2, 'h', 3],
      );
      break;

    case 'trill-34':
      // Ring (3) + Pinky (4) alternating trill (whole-step stretch f+2 <-> f+4)
      raw.push(
        [clampedSingle, f + 2, 'pick', 3],
        [clampedSingle, f + 4, 'h', 4],
        [clampedSingle, f + 2, 'p', 3],
        [clampedSingle, f + 4, 'h', 4],
        [clampedSingle, f + 2, 'p', 3],
        [clampedSingle, f + 4, 'h', 4],
        [clampedSingle, f + 2, 'p', 3],
        [clampedSingle, f + 4, 'h', 4],
      );
      break;

    case 'trill-12':
      // Index (1) + Middle (2) rapid trill (f <-> f+2)
      raw.push(
        [clampedSingle, f, 'pick', 1],
        [clampedSingle, f + 2, 'h', 2],
        [clampedSingle, f, 'p', 1],
        [clampedSingle, f + 2, 'h', 2],
        [clampedSingle, f, 'p', 1],
        [clampedSingle, f + 2, 'h', 2],
        [clampedSingle, f, 'p', 1],
        [clampedSingle, f + 2, 'h', 2],
      );
      break;

    case 'scale-3nps':
      // Natural minor 3NPS across all strings (4–8 strings, derived from tuning intervals)
      raw.push(...buildNaturalMinor3NpsRaw(allStringsLowToHigh, f, tuning, false));
      break;
  }

  return raw.map(([str, fret, art, finger], idx) =>
    makeStep(idx, str, fret, art, finger, tuning, stringLabels),
  );
}

export interface LegatoProgressSnapshot {
  cursor: number;
  completedStepCount: number;
  repsCompleted: number;
  justCompletedRep: boolean;
  /** Rolling speed in notes per second (NPS) over recent transitions. */
  notesPerSec: number;
  peakNotesPerSec: number;
  /** Equivalent 16th-note BPM (`NPS * 15`). */
  equivalent16thBpm: number;
  /** Percentage of `h`/`p` notes executed smoothly without an extra heavy pick transient. */
  legatoPurityPct: number;
  repickedStepIndices: number[];
  /** Total hammer-on/pull-off transitions evaluated across this session. */
  legatoAttempts: number;
  /** Hammer-on/pull-off transitions executed cleanly without extra picking. */
  legatoClean: number;
  /** Accumulated repick counts keyed by articulation & step label for weak-spot tracking. */
  repickedCountsByStep: Record<string, number>;
}

const REPICK_WINDOW_BEFORE_MS = 38;
const REPICK_WINDOW_AFTER_MS = 22;

/**
 * Matches a detected MIDI note against a legato target, allowing ±1 octave harmonic flips
 * common on guitar hammer-ons where striking mid-string excites a strong 2nd harmonic.
 */
export function doesLegatoMidiMatch(playedMidi: number, targetMidi: number): boolean {
  return playedMidi === targetMidi || Math.abs(playedMidi - targetMidi) === 12;
}

/**
 * Low-latency real-time sequence & pick-discipline tracker for Legato Practice.
 * Pairs 100 Hz AM4 YIN pitch frames with sub-ms CoreAudio pick onset events to verify
 * both note accuracy and true hammer-on/pull-off smoothness.
 */
export class LegatoSessionTracker {
  private steps: readonly LegatoStep[];
  private cursor = 0;
  private repsCompleted = 0;
  private hitTimestamps: number[] = [];
  private peakNps = 0;
  private legatoAttempts = 0;
  private legatoClean = 0;
  private repickedInCurrentRep = new Set<number>();
  private repickedCounts = new Map<string, number>();

  private lastPickAtMs = -Infinity;
  private lastPickStrength = 0;
  private baselinePickStrength = 0.08;
  private lastMatchedMidi: number | null = null;
  private lastMatchedAtMs = -Infinity;

  constructor(steps: readonly LegatoStep[]) {
    this.steps = steps;
  }

  public setSteps(steps: readonly LegatoStep[]): void {
    this.steps = steps;
    this.reset();
  }

  public reset(): void {
    this.cursor = 0;
    this.repsCompleted = 0;
    this.hitTimestamps = [];
    this.peakNps = 0;
    this.legatoAttempts = 0;
    this.legatoClean = 0;
    this.repickedInCurrentRep.clear();
    this.repickedCounts.clear();
    this.lastPickAtMs = -Infinity;
    this.lastPickStrength = 0;
    this.lastMatchedMidi = null;
    this.lastMatchedAtMs = -Infinity;
  }

  public recordPickOnset(compensatedAtMs: number, strength: number): void {
    this.lastPickAtMs = compensatedAtMs;
    this.lastPickStrength = strength;
  }

  public recordPitch(midiNote: number, compensatedAtMs: number): {
    advanced: boolean;
    snapshot: LegatoProgressSnapshot;
  } {
    const target = this.steps[this.cursor];
    if (!target) {
      return { advanced: false, snapshot: this.getSnapshot(false) };
    }

    // Prevent same-note double-advance when adjacent steps share the same pitch or pitch lingers across wrap
    const matchedTarget = doesLegatoMidiMatch(midiNote, target.midiNote);
    const isSameAsLast =
      this.lastMatchedMidi === target.midiNote && compensatedAtMs - this.lastMatchedAtMs < 65;
    if (!matchedTarget || isSameAsLast) {
      return { advanced: false, snapshot: this.getSnapshot(false) };
    }

    // Evaluate pick discipline using CoreAudio onset telemetry
    const deltaFromPick = compensatedAtMs - this.lastPickAtMs;
    const hadRecentStrongOnset =
      deltaFromPick >= -REPICK_WINDOW_AFTER_MS &&
      deltaFromPick <= REPICK_WINDOW_BEFORE_MS &&
      this.lastPickStrength >= this.baselinePickStrength * 0.65;

    if (target.articulation === 'pick') {
      if (deltaFromPick >= -25 && deltaFromPick <= 45 && this.lastPickStrength > 0.02) {
        this.baselinePickStrength = this.baselinePickStrength * 0.7 + this.lastPickStrength * 0.3;
      }
    } else {
      this.legatoAttempts++;
      if (hadRecentStrongOnset) {
        this.repickedInCurrentRep.add(this.cursor);
        const artLabel = target.articulation === 'h' ? 'Hammer-on' : 'Pull-off';
        const stepKey = `${artLabel} ${target.stringLabel}${target.fret}`;
        this.repickedCounts.set(stepKey, (this.repickedCounts.get(stepKey) ?? 0) + 1);
      } else {
        this.legatoClean++;
      }
    }

    this.lastMatchedMidi = target.midiNote;
    this.lastMatchedAtMs = compensatedAtMs;
    this.hitTimestamps.push(compensatedAtMs);
    if (this.hitTimestamps.length > 10) {
      this.hitTimestamps.shift();
    }

    let justCompletedRep = false;
    this.cursor++;
    if (this.cursor >= this.steps.length) {
      this.cursor = 0;
      this.repsCompleted++;
      justCompletedRep = true;
      this.repickedInCurrentRep.clear();
    }

    return { advanced: true, snapshot: this.getSnapshot(justCompletedRep) };
  }

  public getSnapshot(justCompletedRep = false): LegatoProgressSnapshot {
    let notesPerSec = 0;
    if (this.hitTimestamps.length >= 2) {
      const spanSec =
        (this.hitTimestamps[this.hitTimestamps.length - 1]! - this.hitTimestamps[0]!) / 1000;
      if (spanSec > 0.08 && spanSec < 8) {
        notesPerSec = (this.hitTimestamps.length - 1) / spanSec;
      }
    }
    if (notesPerSec > this.peakNps) this.peakNps = notesPerSec;

    const legatoPurityPct =
      this.legatoAttempts > 0 ? Math.round((this.legatoClean / this.legatoAttempts) * 100) : 100;

    return {
      cursor: this.cursor,
      completedStepCount: this.cursor,
      repsCompleted: this.repsCompleted,
      justCompletedRep,
      notesPerSec: Math.round(notesPerSec * 10) / 10,
      peakNotesPerSec: Math.round(this.peakNps * 10) / 10,
      equivalent16thBpm: Math.round(notesPerSec * 15),
      legatoPurityPct,
      repickedStepIndices: Array.from(this.repickedInCurrentRep),
      legatoAttempts: this.legatoAttempts,
      legatoClean: this.legatoClean,
      repickedCountsByStep: Object.fromEntries(this.repickedCounts),
    };
  }
}
