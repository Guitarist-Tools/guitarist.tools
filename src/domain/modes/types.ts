import type { ExerciseTabId } from '../exercisesCatalog';
import type { HandSpanCalibration } from '../handSpan';
import type { PedalboardConfig } from '../pedalboard';
import type { GuitarTuningConfig } from '../tuning';

export type InstrumentFamily = 'guitar' | 'bass';

export type PracticeProfileId = 'classic' | 'advanced';

export type FretCountOption = 22 | 24;

export type PedagogyTag = 'caged';

export type PositionMaskKind =
  | 'full-neck'
  | 'caged'
  | '3nps'
  | 'berklee'
  | 'horizontal'
  | 'fret-range'
  | 'bass-cell';

export interface CapabilityRequirement {
  readonly instruments: readonly InstrumentFamily[];
  readonly pedagogyTag?: PedagogyTag;
  readonly profile?: PracticeProfileId;
}

export interface WorkspaceModeState {
  readonly instrument: InstrumentFamily;
  readonly profile: PracticeProfileId;
}

/**
 * Parked workspace state for an INACTIVE instrument.
 * Top-level `PracticeData` fields are the sole source of truth for the active instrument.
 */
export interface ParkedInstrumentWorkspace {
  readonly tuning: GuitarTuningConfig;
  readonly fretCountOverride?: FretCountOption;
  readonly handSpan?: HandSpanCalibration;
  readonly activeRigId?: string;
  readonly pedalboard: PedalboardConfig;
  readonly activeTodayWorkoutId?: string;
  readonly lastExerciseTab?: ExerciseTabId;
}

export interface InstrumentSpec {
  readonly id: InstrumentFamily;
  readonly allowedStringCounts: readonly (4 | 5 | 6 | 7 | 8)[];
  readonly defaultFretCount: FretCountOption;
  readonly defaultExerciseTab: ExerciseTabId;
  readonly preferredStemName: 'guitar' | 'bass';
  readonly onsetProfile: 'guitar-pick' | 'bass-finger-pick';
  readonly synthVoice: 'guitar-di' | 'bass-di';
  readonly stringGaugeOffset: number;
}

export interface PracticeProfileSpec {
  readonly id: PracticeProfileId;
  readonly hiddenPedagogyTags: readonly PedagogyTag[];
  readonly enableExtendedScaleFamilies: boolean;
  readonly enableChordToneOverlays: boolean;
}

export interface ResolvedWorkspaceMode {
  readonly state: WorkspaceModeState;
  readonly instrument: InstrumentSpec;
  readonly profile: PracticeProfileSpec;
  readonly effectiveFretCount: FretCountOption;
  readonly availablePositionMasks: readonly PositionMaskKind[];
}
