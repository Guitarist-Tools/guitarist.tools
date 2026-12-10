import type { GuitarMixMode, StemMetadata, TrackMixState } from './types';

export type MobileMixPresetId = 'full' | 'no-guitar' | 'guitar-only' | 'drums-bass';

export interface MobileMixPresetDef {
  readonly id: MobileMixPresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly icon: string;
}

export const MOBILE_MIX_PRESETS: readonly MobileMixPresetDef[] = [
  { id: 'full', label: 'Full Mix', shortLabel: 'Full', icon: 'equalizer' },
  { id: 'no-guitar', label: 'No Guitar', shortLabel: 'No Gtr', icon: 'music_off' },
  { id: 'guitar-only', label: 'Guitar Only', shortLabel: 'Gtr Only', icon: 'music_note' },
  { id: 'drums-bass', label: 'Drums & Bass', shortLabel: 'D & B', icon: 'graphic_eq' },
];

export interface StemVisualMeta {
  readonly shortLabel: string;
  readonly icon: string;
  readonly accent: string;
  readonly order: number;
}

const STEM_VISUAL_MAP: Readonly<Record<string, StemVisualMeta>> = {
  lead_guitar: { shortLabel: 'Lead', icon: 'music_note', accent: '#f97316', order: 0 },
  rhythm_guitar: { shortLabel: 'Rhythm', icon: 'music_note', accent: '#eab308', order: 1 },
  guitar: { shortLabel: 'Guitar', icon: 'music_note', accent: '#f59e0b', order: 0 },
  vocals: { shortLabel: 'Vocals', icon: 'mic', accent: '#a855f7', order: 2 },
  drums: { shortLabel: 'Drums', icon: 'radio_button_checked', accent: '#ef4444', order: 3 },
  bass: { shortLabel: 'Bass', icon: 'graphic_eq', accent: '#06b6d4', order: 4 },
  piano: { shortLabel: 'Keys', icon: 'piano', accent: '#10b981', order: 5 },
  other: { shortLabel: 'Other', icon: 'layers', accent: '#94a3b8', order: 6 },
};

const FALLBACK_VISUAL: StemVisualMeta = {
  shortLabel: 'Stem',
  icon: 'tune',
  accent: '#94a3b8',
  order: 9,
};

/** Returns short label, icon, accent color, and console sort order for a stem. */
export function getStemVisualMeta(stem: StemMetadata): StemVisualMeta {
  const known = STEM_VISUAL_MAP[stem.id];
  if (known) return known;
  return { ...FALLBACK_VISUAL, shortLabel: stem.label.slice(0, 6) };
}

/** Returns true when a stem represents guitar (combined, lead, or rhythm). */
export function isGuitarStem(stem: StemMetadata): boolean {
  return (
    stem.id === 'guitar' ||
    stem.id === 'lead_guitar' ||
    stem.id === 'rhythm_guitar' ||
    stem.group === 'guitar'
  );
}

/** Filters stems by active guitar mode (split vs combined) and sorts them for the mobile console. */
export function getVisibleMobileStems(
  stems: readonly StemMetadata[],
  hasSplitGuitar: boolean,
  guitarMode: GuitarMixMode,
): StemMetadata[] {
  const filtered = stems.filter((stem) => {
    if (!hasSplitGuitar) return true;
    if (guitarMode === 'split') return stem.id !== 'guitar';
    return !stem.is_sub_stem;
  });
  return [...filtered].sort(
    (a, b) => getStemVisualMeta(a).order - getStemVisualMeta(b).order,
  );
}

export interface StemPresetTarget {
  readonly stemId: string;
  readonly volume: number;
  readonly muted: boolean;
  readonly solo: boolean;
}

/** Computes per-stem mute/solo/volume targets for a one-tap Moises-style guitar mix preset. */
export function computeMixPresetTargets(
  presetId: MobileMixPresetId,
  visibleStems: readonly StemMetadata[],
): StemPresetTarget[] {
  return visibleStems.map((stem) => {
    if (presetId === 'full') {
      return { stemId: stem.id, volume: 1, muted: false, solo: false };
    }
    if (presetId === 'no-guitar') {
      return { stemId: stem.id, volume: 1, muted: isGuitarStem(stem), solo: false };
    }
    if (presetId === 'guitar-only') {
      return { stemId: stem.id, volume: 1, muted: !isGuitarStem(stem), solo: false };
    }
    const isRhythmSection = stem.id === 'drums' || stem.id === 'bass';
    return { stemId: stem.id, volume: 1, muted: !isRhythmSection, solo: false };
  });
}

/** Detects whether the current mix state matches one of the built-in quick mix presets. */
export function detectActiveMixPreset(
  visibleStems: readonly StemMetadata[],
  mixState: Readonly<Record<string, TrackMixState>>,
): MobileMixPresetId | null {
  if (visibleStems.length === 0) return null;
  const anySolo = visibleStems.some((s) => mixState[s.id]?.isSolo);
  if (anySolo) {
    const soloed = visibleStems.filter((s) => mixState[s.id]?.isSolo);
    if (soloed.length > 0 && soloed.every(isGuitarStem)) {
      return 'guitar-only';
    }
    return null;
  }

  for (const preset of MOBILE_MIX_PRESETS) {
    const targets = computeMixPresetTargets(preset.id, visibleStems);
    const matches = targets.every((target) => {
      const cur = mixState[target.stemId];
      if (!cur) return false;
      return cur.isMuted === target.muted && (!target.muted ? cur.volume > 0.05 : true);
    });
    if (matches) return preset.id;
  }
  return null;
}
