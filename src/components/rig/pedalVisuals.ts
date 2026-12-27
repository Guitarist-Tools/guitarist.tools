import type { PedalTypeId } from '../../domain/pedalboard';

export type PedalChassisVariant = 'mxr' | 'ibanez' | 'klon' | 'ehx' | 'rat' | 'boss';
export type KnobLayoutVariant =
  | 'single'
  | 'pair'
  | 'row3'
  | 'triangle3'
  | 'concentric3'
  | 'row4'
  | 'eq7';
export type KnobCapStyle = 'mxr-fluted' | 'silver-cap' | 'white-cap' | 'oxblood' | 'witch-hat' | 'fender-skirt' | 'dark-pointer';

export interface PedalHardwareSpec {
  readonly chassis: PedalChassisVariant;
  readonly knobLayout: KnobLayoutVariant;
  readonly knobCap: KnobCapStyle;
  readonly bodyBg: string;
  readonly bodyHi: string;
  readonly inkColor: string;
  readonly accentInk: string;
  /** High-contrast rotary knob arc color on light surfaces (`light`, `manuscript`). */
  readonly knobAccentLight: string;
  /** High-contrast rotary knob arc & dark-cap indicator color on dark surfaces (`dark`, `studio`, `walnut`). */
  readonly knobAccentDark: string;
  readonly brand: string;
  readonly title: string;
  readonly modelCode: string;
  readonly isWide?: boolean;
  readonly topJacks?: boolean;
}

export const PEDAL_HARDWARE: Readonly<Record<PedalTypeId, PedalHardwareSpec>> = {
  nam: {
    chassis: 'boss',
    knobLayout: 'pair',
    knobCap: 'silver-cap',
    bodyBg: '#1e293b',
    bodyHi: '#334155',
    inkColor: '#f8fafc',
    accentInk: '#7dd3fc',
    knobAccentLight: '#0c4a6e',
    knobAccentDark: '#38bdf8',
    brand: 'NAM',
    title: 'Capture',
    modelCode: 'NEURAL',
  },
  comp: {
    chassis: 'mxr',
    knobLayout: 'pair',
    knobCap: 'mxr-fluted',
    bodyBg: '#b91c1c',
    bodyHi: '#ce2525',
    inkColor: '#ffffff',
    accentInk: '#fff1f2',
    knobAccentLight: '#b91c1c',
    knobAccentDark: '#ff9494',
    brand: 'MXR',
    title: 'dyna comp',
    modelCode: 'M102',
  },
  ts808: {
    chassis: 'ibanez',
    knobLayout: 'triangle3',
    knobCap: 'dark-pointer',
    bodyBg: '#147539',
    bodyHi: '#188240',
    inkColor: '#ffffff',
    accentInk: '#ecfdf5',
    knobAccentLight: '#0f6d34',
    knobAccentDark: '#5ee896',
    brand: 'Ibanez',
    title: 'TUBE SCREAMER',
    modelCode: 'TS808',
  },
  klon: {
    chassis: 'klon',
    knobLayout: 'row3',
    knobCap: 'oxblood',
    bodyBg: '#d4a84a',
    bodyHi: '#e6c16d',
    inkColor: '#1a0f04',
    accentInk: '#331b06',
    knobAccentLight: '#80550d',
    knobAccentDark: '#f3cb6c',
    brand: 'KLON',
    title: 'CENTAUR',
    modelCode: 'OVERDRIVE',
    isWide: true,
    topJacks: true,
  },
  'blues-driver': {
    chassis: 'boss',
    knobLayout: 'triangle3',
    knobCap: 'silver-cap',
    bodyBg: '#164bb8',
    bodyHi: '#1d58d1',
    inkColor: '#ffffff',
    accentInk: '#e8f1ff',
    knobAccentLight: '#1954cc',
    knobAccentDark: '#93beff',
    brand: 'BOSS',
    title: 'Blues Driver',
    modelCode: 'BD-2',
  },
  ds1: {
    chassis: 'boss',
    knobLayout: 'triangle3',
    knobCap: 'white-cap',
    bodyBg: '#f46f24',
    bodyHi: '#ff863d',
    inkColor: '#09090b',
    accentInk: '#141417',
    knobAccentLight: '#a83607',
    knobAccentDark: '#ffa066',
    brand: 'BOSS',
    title: 'Distortion',
    modelCode: 'DS-1',
  },
  rat: {
    chassis: 'rat',
    knobLayout: 'row3',
    knobCap: 'dark-pointer',
    bodyBg: '#1a1b1f',
    bodyHi: '#292a31',
    inkColor: '#f4f4f5',
    accentInk: '#f87171',
    knobAccentLight: '#3f3f46',
    knobAccentDark: '#e4e4e7',
    brand: 'Pro Co',
    title: 'RAT',
    modelCode: 'RAT 2',
  },
  fuzz: {
    chassis: 'ehx',
    knobLayout: 'row3',
    knobCap: 'witch-hat',
    bodyBg: '#d3d7df',
    bodyHi: '#e8ecf2',
    inkColor: '#18181b',
    accentInk: '#7f1d1d',
    knobAccentLight: '#991b1b',
    knobAccentDark: '#ff9494',
    brand: 'electro-harmonix',
    title: 'BIG MUFF π',
    modelCode: 'NYC',
    isWide: true,
  },
  'metal-dist': {
    chassis: 'boss',
    knobLayout: 'concentric3',
    knobCap: 'dark-pointer',
    bodyBg: '#1f2025',
    bodyHi: '#2f3138',
    inkColor: '#f4f4f5',
    accentInk: '#fb923c',
    knobAccentLight: '#9e4306',
    knobAccentDark: '#ffa05c',
    brand: 'BOSS',
    title: 'Metal Zone',
    modelCode: 'MT-2',
  },
  eq7: {
    chassis: 'boss',
    knobLayout: 'eq7',
    knobCap: 'dark-pointer',
    bodyBg: '#e7e1d1',
    bodyHi: '#f4efe2',
    inkColor: '#1c1917',
    accentInk: '#3a3531',
    knobAccentLight: '#57534e',
    knobAccentDark: '#eae3d5',
    brand: 'BOSS',
    title: 'Equalizer',
    modelCode: 'GE-7',
  },
  phaser: {
    chassis: 'mxr',
    knobLayout: 'single',
    knobCap: 'mxr-fluted',
    bodyBg: '#f06822',
    bodyHi: '#fc7f3a',
    inkColor: '#09090b',
    accentInk: '#141417',
    knobAccentLight: '#a83607',
    knobAccentDark: '#ff9e64',
    brand: 'MXR',
    title: 'phase 90',
    modelCode: 'M101',
  },
  chorus: {
    chassis: 'boss',
    knobLayout: 'pair',
    knobCap: 'silver-cap',
    bodyBg: '#75c8ee',
    bodyHi: '#91daf9',
    inkColor: '#09111e',
    accentInk: '#0f2340',
    knobAccentLight: '#075985',
    knobAccentDark: '#7dd3fc',
    brand: 'BOSS',
    title: 'Chorus',
    modelCode: 'CE-2',
  },
  tremolo: {
    chassis: 'boss',
    knobLayout: 'triangle3',
    knobCap: 'silver-cap',
    bodyBg: '#136556',
    bodyHi: '#177564',
    inkColor: '#ffffff',
    accentInk: '#fef3c7',
    knobAccentLight: '#116657',
    knobAccentDark: '#5ce0c9',
    brand: 'BOSS',
    title: 'Tremolo',
    modelCode: 'TR-2',
  },
  delay: {
    chassis: 'boss',
    knobLayout: 'row4',
    knobCap: 'silver-cap',
    bodyBg: '#eef1f6',
    bodyHi: '#ffffff',
    inkColor: '#1e3a8a',
    accentInk: '#1e40af',
    knobAccentLight: '#1e40af',
    knobAccentDark: '#93c5fd',
    brand: 'BOSS',
    title: 'Digital Delay',
    modelCode: 'DD-5',
  },
  reverb: {
    chassis: 'boss',
    knobLayout: 'triangle3',
    knobCap: 'fender-skirt',
    bodyBg: '#6d4031',
    bodyHi: '#7e4d3c',
    inkColor: '#fef3c7',
    accentInk: '#fde68a',
    knobAccentLight: '#6d4031',
    knobAccentDark: '#eab686',
    brand: 'Fender',
    title: "'63 Reverb",
    modelCode: 'FRV-1',
  },
};

export interface AmpHeadHardwareSpec {
  readonly brand: string;
  readonly model: string;
  readonly tolexBg: string;
  readonly grilleStyle: 'marshall' | 'evh' | 'fender' | 'roland' | 'vox' | 'dumble';
  readonly panelBg: string;
  readonly panelInk: string;
  readonly pipingColor: string;
  readonly jewelColor: string;
  readonly knobStyle: 'marshall-gold' | 'chicken-white' | 'fender-skirt' | 'silver-cap';
}

/** Returns authentic amplifier head hardware visuals matching the active real NAM capture. */
export function getAmpHeadHardwareSpec(activeProfileId: string | null): AmpHeadHardwareSpec {
  switch (activeProfileId) {
    case 'nam-jcm800':
      return {
        brand: 'Marshall',
        model: 'JCM 800 · LEAD',
        tolexBg: '#161619',
        grilleStyle: 'marshall',
        panelBg: 'linear-gradient(180deg, #e0bd62 0%, #c69c3d 55%, #a88029 100%)',
        panelInk: '#18140a',
        pipingColor: '#d4d4d8',
        jewelColor: '#ef4444',
        knobStyle: 'marshall-gold',
      };
    case 'nam-5153':
      return {
        brand: 'EVH',
        model: '5150 III · 100W',
        tolexBg: '#131317',
        grilleStyle: 'evh',
        panelBg: 'linear-gradient(180deg, #1d1e24 0%, #111216 100%)',
        panelInk: '#f4f4f5',
        pipingColor: '#e4e4e7',
        jewelColor: '#ef4444',
        knobStyle: 'chicken-white',
      };
    case 'nam-deluxe':
      return {
        brand: 'Fender',
        model: 'Deluxe Reverb',
        tolexBg: '#15161a',
        grilleStyle: 'fender',
        panelBg: 'linear-gradient(180deg, #d8dde4 0%, #b5bcc7 100%)',
        panelInk: '#111827',
        pipingColor: '#cbd5e1',
        jewelColor: '#dc2626',
        knobStyle: 'fender-skirt',
      };
    case 'nam-jc120':
      return {
        brand: 'Roland',
        model: 'JC-120 JAZZ CHORUS',
        tolexBg: '#18191e',
        grilleStyle: 'roland',
        panelBg: 'linear-gradient(180deg, #cfd5de 0%, #9fa7b4 100%)',
        panelInk: '#0f172a',
        pipingColor: '#94a3b8',
        jewelColor: '#38bdf8',
        knobStyle: 'silver-cap',
      };
    case 'nam-ac10':
      return {
        brand: 'VOX',
        model: 'AC10 CUSTOM',
        tolexBg: '#271718',
        grilleStyle: 'vox',
        panelBg: 'linear-gradient(180deg, #9a5436 0%, #6f3924 100%)',
        panelInk: '#fef3c7',
        pipingColor: '#d4af37',
        jewelColor: '#f59e0b',
        knobStyle: 'chicken-white',
      };
    case 'nam-dumble':
      return {
        brand: 'Dumble',
        model: 'OVERDRIVE SPECIAL',
        tolexBg: '#23201d',
        grilleStyle: 'dumble',
        panelBg: 'linear-gradient(180deg, #d7d8dc 0%, #aeb1b8 100%)',
        panelInk: '#18181b',
        pipingColor: '#c9a66b',
        jewelColor: '#f59e0b',
        knobStyle: 'fender-skirt',
      };
    default:
      return {
        brand: 'NAM',
        model: 'NEURAL AMP HEAD',
        tolexBg: '#181920',
        grilleStyle: 'evh',
        panelBg: 'linear-gradient(180deg, #272933 0%, #17181f 100%)',
        panelInk: '#f4f4f5',
        pipingColor: '#7a85ff',
        jewelColor: '#34d399',
        knobStyle: 'silver-cap',
      };
  }
}

export interface SpeakerCabHardwareSpec {
  readonly brand: string;
  readonly model: string;
  readonly speakerCount: 2 | 4;
  readonly clothStyle: 'mesa-jute' | 'celestion-salt' | 'eminence-silver';
  readonly pipingColor: string;
  readonly badgeBg: string;
  readonly badgeInk: string;
}

/** Returns authentic speaker cabinet visuals matching the active `.wav` Cabinet IR. */
export function getSpeakerCabHardwareSpec(
  activeIrId: string | null,
  fallbackName?: string | null,
): SpeakerCabHardwareSpec {
  switch (activeIrId) {
    case 'ir-mesa':
      return {
        brand: 'MESA',
        model: '4×12 RECTIFIER',
        speakerCount: 4,
        clothStyle: 'mesa-jute',
        pipingColor: '#3f3f46',
        badgeBg: '#18181b',
        badgeInk: '#e4e4e7',
      };
    case 'ir-celestion':
      return {
        brand: 'CELESTION',
        model: '4×12 BRITISH',
        speakerCount: 4,
        clothStyle: 'celestion-salt',
        pipingColor: '#e4e4e7',
        badgeBg: '#18181b',
        badgeInk: '#f7e6b2',
      };
    case 'ir-eminence':
      return {
        brand: 'EMINENCE',
        model: '2×12 OPEN-BACK',
        speakerCount: 2,
        clothStyle: 'eminence-silver',
        pipingColor: '#cbd5e1',
        badgeBg: '#0f172a',
        badgeInk: '#f8fafc',
      };
    default:
      return {
        brand: 'CAB IR',
        model: fallbackName ? fallbackName.slice(0, 16) : 'CUSTOM 4×12',
        speakerCount: 4,
        clothStyle: 'mesa-jute',
        pipingColor: '#71717a',
        badgeBg: '#18181b',
        badgeInk: '#f4f4f5',
      };
  }
}

/** Maps a parameter value within [min, max] onto a classic rotary sweep (-135deg to +135deg). */
export function valueToKnobDegrees(value: number, min: number, max: number): number {
  const span = Math.max(0.0001, max - min);
  const ratio = Math.max(0, Math.min(1, (value - min) / span));
  return Math.round(-135 + ratio * 270);
}
