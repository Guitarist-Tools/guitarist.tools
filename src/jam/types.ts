import {
  isJamModelId,
  MAGENTA_MRT3_MIXED_MODEL_ID,
  MAGENTA_MRT3_MODEL_ID,
  MAGENTA_MRT3_Q4_MODEL_ID,
  MAGENTA_MRT3_Q6_MODEL_ID,
  MAGENTA_MRT3_Q8_CB8_MODEL_ID,
  type JamModelId,
} from '../audio/localModelsApi';

export type { JamModelId };

export type JamModelLabelKey =
  | 'jam.modelQ8Cb8Label'
  | 'jam.modelQ6Label'
  | 'jam.modelMixedLabel'
  | 'jam.modelQ4Label'
  | 'jam.modelBaseLabel';

export type JamModelDescKey =
  | 'jam.modelQ8Cb8Desc'
  | 'jam.modelQ6Desc'
  | 'jam.modelMixedDesc'
  | 'jam.modelQ4Desc'
  | 'jam.modelBaseDesc';

export interface JamModelOption {
  readonly id: JamModelId;
  readonly labelKey: JamModelLabelKey;
  readonly descKey: JamModelDescKey;
  readonly approxSizeLabel: string;
  /** True when the variant sustains <40 ms/frame on M1/M2/M3 Pro chips (not only Max/M4 Pro+). */
  readonly proTierRealtime: boolean;
}

export const JAM_MODEL_OPTIONS: readonly [JamModelOption, ...JamModelOption[]] = [
  {
    id: MAGENTA_MRT3_Q8_CB8_MODEL_ID,
    labelKey: 'jam.modelQ8Cb8Label',
    descKey: 'jam.modelQ8Cb8Desc',
    approxSizeLabel: '~3.4 GB',
    proTierRealtime: true,
  },
  {
    id: MAGENTA_MRT3_Q6_MODEL_ID,
    labelKey: 'jam.modelQ6Label',
    descKey: 'jam.modelQ6Desc',
    approxSizeLabel: '~2.8 GB',
    proTierRealtime: true,
  },
  {
    id: MAGENTA_MRT3_MIXED_MODEL_ID,
    labelKey: 'jam.modelMixedLabel',
    descKey: 'jam.modelMixedDesc',
    approxSizeLabel: '~2.6 GB',
    proTierRealtime: true,
  },
  {
    id: MAGENTA_MRT3_Q4_MODEL_ID,
    labelKey: 'jam.modelQ4Label',
    descKey: 'jam.modelQ4Desc',
    approxSizeLabel: '~2.2 GB',
    proTierRealtime: true,
  },
  {
    id: MAGENTA_MRT3_MODEL_ID,
    labelKey: 'jam.modelBaseLabel',
    descKey: 'jam.modelBaseDesc',
    approxSizeLabel: '~3.4 GB',
    proTierRealtime: false,
  },
];

export function getJamModelOption(id: JamModelId): JamModelOption {
  return JAM_MODEL_OPTIONS.find((opt) => opt.id === id) ?? JAM_MODEL_OPTIONS[0];
}

export type JamRole =
  | 'bass'
  | 'drums'
  | 'other'
  | 'bass+drums'
  | 'bass+other'
  | 'drums+other'
  | 'bass+drums+other';

export interface JamRoleOption {
  readonly id: JamRole;
  readonly labelKey:
    | 'jam.role.bassDrumsLabel'
    | 'jam.role.drumsLabel'
    | 'jam.role.bassLabel'
    | 'jam.role.otherLabel'
    | 'jam.role.bassOtherLabel'
    | 'jam.role.drumsOtherLabel'
    | 'jam.role.fullBandLabel';
  readonly descKey:
    | 'jam.role.bassDrumsDesc'
    | 'jam.role.drumsDesc'
    | 'jam.role.bassDesc'
    | 'jam.role.otherDesc'
    | 'jam.role.bassOtherDesc'
    | 'jam.role.drumsOtherDesc'
    | 'jam.role.fullBandDesc';
  readonly icon: string;
}

export const JAM_ROLE_OPTIONS: readonly JamRoleOption[] = [
  { id: 'bass+drums', labelKey: 'jam.role.bassDrumsLabel', descKey: 'jam.role.bassDrumsDesc', icon: 'music_note' },
  { id: 'drums', labelKey: 'jam.role.drumsLabel', descKey: 'jam.role.drumsDesc', icon: 'graphic_eq' },
  { id: 'bass', labelKey: 'jam.role.bassLabel', descKey: 'jam.role.bassDesc', icon: 'equalizer' },
  { id: 'other', labelKey: 'jam.role.otherLabel', descKey: 'jam.role.otherDesc', icon: 'piano' },
  { id: 'bass+other', labelKey: 'jam.role.bassOtherLabel', descKey: 'jam.role.bassOtherDesc', icon: 'library_music' },
  { id: 'drums+other', labelKey: 'jam.role.drumsOtherLabel', descKey: 'jam.role.drumsOtherDesc', icon: 'album' },
  { id: 'bass+drums+other', labelKey: 'jam.role.fullBandLabel', descKey: 'jam.role.fullBandDesc', icon: 'groups' },
];

export interface JamStylePreset {
  readonly id: string;
  readonly labelKey:
    | 'jam.preset.jazzTrio'
    | 'jam.preset.funkPocket'
    | 'jam.preset.bluesShuffle'
    | 'jam.preset.lofiChill'
    | 'jam.preset.classicRock'
    | 'jam.preset.ambientPostRock'
    | 'jam.preset.bossaNova'
    | 'jam.preset.neoSoul';
  readonly prompt: string;
  readonly suggestedRole: JamRole;
}

export const JAM_STYLE_PRESETS: readonly JamStylePreset[] = [
  {
    id: 'jazz-trio',
    labelKey: 'jam.preset.jazzTrio',
    prompt: 'warm jazz trio, upright bass, brushed acoustic drums, subtle swing',
    suggestedRole: 'bass+drums',
  },
  {
    id: 'funk-pocket',
    labelKey: 'jam.preset.funkPocket',
    prompt: 'tight funk groove, punchy bass, crisp pocket drums, clavinet',
    suggestedRole: 'bass+drums',
  },
  {
    id: 'smoky-blues',
    labelKey: 'jam.preset.bluesShuffle',
    prompt: 'smoky blues shuffle, Hammond B3 organ, walking bass, warm drums',
    suggestedRole: 'bass+drums+other',
  },
  {
    id: 'lofi-chill',
    labelKey: 'jam.preset.lofiChill',
    prompt: 'relaxed lo-fi chillhop beat, dusty drums, warm Rhodes electric piano',
    suggestedRole: 'drums+other',
  },
  {
    id: 'classic-rock',
    labelKey: 'jam.preset.classicRock',
    prompt: 'energetic classic rock rhythm section, punchy acoustic drums, warm bass',
    suggestedRole: 'bass+drums',
  },
  {
    id: 'ambient-postrock',
    labelKey: 'jam.preset.ambientPostRock',
    prompt: 'atmospheric post-rock synth pads, deep sub bass, cinematic reverb',
    suggestedRole: 'bass+other',
  },
  {
    id: 'bossa-nova',
    labelKey: 'jam.preset.bossaNova',
    prompt: 'smooth bossa nova groove, soft upright bass, light rimshot percussion',
    suggestedRole: 'bass+drums',
  },
  {
    id: 'neo-soul',
    labelKey: 'jam.preset.neoSoul',
    prompt: 'deep neo-soul pocket groove, warm electric keys, syncopated drums',
    suggestedRole: 'bass+drums+other',
  },
];

export interface JamEngineStatus {
  readonly supported: boolean;
  readonly platformNote: string | null;
  readonly chipName: string | null;
  readonly realtimeRecommended: boolean;
  readonly realtimeRecommendedQ4: boolean;
  readonly recommendedModelId: JamModelId;
  readonly pythonReady: boolean;
  readonly modelInstalled: boolean;
  readonly modelBytes: number;
  readonly installedModels: readonly string[];
  readonly activeModelId: string | null;
  readonly running: boolean;
  readonly warmingUp: boolean;
  readonly workerWarm: boolean;
  readonly isSettingUp: boolean;
  readonly error: string | null;
  readonly activeRole: string | null;
  readonly activePrompt: string | null;
}

export function resolveSelectedJamModel(
  preferred: JamModelId | undefined,
  status: JamEngineStatus | null,
): JamModelId {
  if (isJamModelId(preferred)) return preferred;
  if (isJamModelId(status?.recommendedModelId)) return status.recommendedModelId;
  return MAGENTA_MRT3_Q4_MODEL_ID;
}

export interface JamStartConfig {
  readonly modelId?: JamModelId;
  readonly inputDevice: string | null;
  readonly outputDevice: string | null;
  readonly channelMode: string;
  readonly inputGainDb: number;
  readonly dryMonitorLevel: number;
  readonly accompanimentLevel: number;
  readonly prompt: string;
  readonly role: JamRole | null;
  readonly temperature: number;
  readonly topK: number;
  readonly cfgMusiccoca: number;
  readonly cfgAudio: number;
  readonly cfgRole: number;
}

export interface JamParamPatch {
  readonly prompt?: string;
  readonly role?: JamRole;
  readonly inputGainDb?: number;
  readonly dryMonitorLevel?: number;
  readonly accompanimentLevel?: number;
  readonly temperature?: number;
  readonly topK?: number;
  readonly cfgMusiccoca?: number;
  readonly cfgAudio?: number;
  readonly cfgRole?: number;
}

export interface JamMetricsEvent {
  readonly inputRmsDb: number;
  readonly outputRmsDb: number;
  readonly stepMs: number;
  readonly rtf: number;
  readonly framesGenerated: number;
  readonly bufferedFrames: number;
  readonly underruns: number;
  readonly stage: string;
  readonly message: string | null;
}

export interface JamSessionSettings {
  readonly prompt: string;
  readonly role: JamRole;
  readonly inputGainDb: number;
  readonly dryMonitorLevel: number;
  readonly accompanimentLevel: number;
  readonly temperature: number;
  readonly topK: number;
  readonly cfgMusiccoca: number;
  readonly cfgAudio: number;
  readonly cfgRole: number;
}

export const DEFAULT_JAM_SETTINGS: JamSessionSettings = {
  prompt: JAM_STYLE_PRESETS[0]!.prompt,
  role: 'bass+drums',
  inputGainDb: 6,
  dryMonitorLevel: 0,
  accompanimentLevel: 1,
  temperature: 1.0,
  topK: 30,
  cfgMusiccoca: 1.4,
  cfgAudio: 0.6,
  cfgRole: 3.6,
};
