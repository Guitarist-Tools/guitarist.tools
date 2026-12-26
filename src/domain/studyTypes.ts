import type { AdvancedHeatmapSettings } from './advancedHeatmap';
import type { ChordSequence } from './chordSequence';
import type { InstrumentFamily } from './modes/types';
import type { VoicingOptions } from './sequenceVoicings';
import type { StudyIcon } from './studyIcons';
import type { PulseOverride, StudioAccent, StudioNote } from './studioMetronome';
import type { TabBar } from './tabModel';
import type { GuitarTuningConfig } from './tuning';
import type { MetronomeSound } from './types';

// Binary subdivisions through 1/256, triplets, quintuplets and septuplets.
export const WHOLE = 26880;

/** Durations are fractions of a whole note, e.g. [1,12] is a triplet eighth. */
export type Fraction = readonly [number, number];
export interface Meter {
  beats: number;
  unit: number;
  groups: number[];
}

interface DocumentHeader {
  version: 1;
  id: string;
  revision: string;
  title: string;
  instrument: InstrumentFamily;
}

interface MaterialHeader extends DocumentHeader {
  /** A local arrangement can differ from its last saved source. */
  basedOnRevision?: string;
}

export interface Pulse {
  duration: Fraction;
  action: 'play' | 'rest' | 'tie';
  accent?: boolean;
  direction?: 'up' | 'down' | 'mute';
}
export interface RhythmMaterial extends MaterialHeader {
  kind: 'rhythm';
  steps: Pulse[];
}
export interface HarmonyMaterial extends MaterialHeader {
  kind: 'harmony';
  sequence: ChordSequence;
  voicingOptions?: VoicingOptions;
  durations: Fraction[];
  /** Live score of the resolved grips. Has no playback track of its own. */
  showChordTab?: boolean;
  /** Complete progressions per voicing. Omit to keep the written grips. */
  variationCycles?: number;
  /** Unmodified source at import, used to detect external changes in Chords. */
  source?: ChordSequence;
}
export interface MelodyMaterial extends MaterialHeader {
  kind: 'melody';
  mode: 'notes' | 'degrees' | 'intervals' | 'generate';
  /** MIDI pitches, one-based scale degrees, interval offsets or repeated degree pattern. */
  values: number[];
}
export interface ScaleMaterial extends MaterialHeader {
  kind: 'scale';
  settings: AdvancedHeatmapSettings;
}
/** A step advances after complete written bars or full passes through the selected range. */
export interface StudyTempoRamp {
  startBpm: number;
  targetBpm: number;
  stepBpm: number;
  every: number;
  unit: 'bars' | 'loops';
}
export interface MetronomeMaterial extends MaterialHeader {
  kind: 'metronome';
  /** Follow the written denominator, or keep a fixed note value across barlines. */
  note: StudioNote | 'beat';
  accent: StudioAccent | 'group';
  sound: MetronomeSound;
  accentSound?: MetronomeSound;
  ramp?: StudyTempoRamp;
  /** Optional click grouping for each signature, independent of the written arrangement. */
  groupsByMeter?: Readonly<Record<string, number[]>>;
  /** Local Studio ticks by written meter, so editing 7/8 leaves 4/4 intact. */
  overrides: Record<string, Record<number, PulseOverride>>;
}
export interface TabMaterial extends MaterialHeader {
  kind: 'tab';
  tuning: GuitarTuningConfig;
  capo: number;
  bpm: number;
  bars: TabBar[];
  source?: { id: string; trackId?: string; from: number; to: number; updatedAt: string };
}
export interface SongMaterial extends MaterialHeader {
  kind: 'song';
  trackJobId?: string;
  strictTrackJobId?: boolean;
  songTitle?: string;
  artist?: string;
  sourceBpm?: number;
  playbackRate: number;
  sectionQuery?: string;
  sectionRange?: { readonly startTime: number; readonly endTime: number };
  autoLoop: boolean;
  autoCountIn: boolean;
}
export type Material = RhythmMaterial | HarmonyMaterial | MelodyMaterial | ScaleMaterial | TabMaterial | MetronomeMaterial | SongMaterial;
export type View = 'chart' | 'grid' | 'fretboard' | 'tab';

/** Pins carry the selected material snapshot so routines remain portable when detached. */
export interface Study extends DocumentHeader {
  kind: 'study';
  category: string;
  template: boolean;
  icon?: StudyIcon;
  cues: string;
  tuning: GuitarTuningConfig;
  meters: Meter[];
  bpm: number;
  beat: Fraction;
  countIn: number;
  click: boolean;
  backing: boolean;
  loop: boolean;
  echo: boolean;
  repeats: number;
  transpose: number;
  rotation: number;
  random: boolean;
  advancePosition: boolean;
  displacement: number;
  strings: number[];
  frets: [number, number];
  tones: number[];
  views: View[];
  rhythm?: RhythmMaterial;
  harmony?: HarmonyMaterial;
  melody?: MelodyMaterial;
  scale?: ScaleMaterial;
  tab?: TabMaterial;
  metronome?: MetronomeMaterial;
  song?: SongMaterial;
}
export interface StudyRevision {
  id: string;
  revision: string;
  updatedAtIso: string;
  value: Study | Material | null;
}
export type StudyLibrary = readonly StudyRevision[];
