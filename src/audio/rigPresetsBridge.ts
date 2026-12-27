import {
  BUNDLED_CABINET_IRS,
  BUNDLED_NAM_PROFILES,
  findBundledCabinetIr,
  findBundledNamProfile,
  type Tone3000AssetRef,
} from '../domain/namBuiltins';
import {
  createDefaultPedalboard,
  formatChainSummary,
  getPedalCatalogItem,
  getRigVoicing,
  PEDAL_CATALOG,
  type GuitarPickupId,
  type PedalboardConfig,
  type PedalInstance,
  type PedalTypeId,
  type SavedRigPreset,
} from '../domain/pedalboard';
import { tone3000SavedIrId, tone3000SavedNamId } from './tone3000Client';
import { isTauriRuntime } from './nativeRhythmBridge';
import { getRuntimeCapabilities } from './runtimeCapabilities';
import type { NativeRigParams } from './nativeLiveRig';

/** Mirrors `PedalSlot` in `crates/rig-session/src/catalog.rs`. */
export interface RigPresetPedalSlot {
  id: number;
  kind: string;
  enabled: boolean;
  position: 'pre' | 'post';
  params: Record<string, number>;
  model_id?: string | null;
  model_name?: string | null;
  model_path?: string | null;
  model_tone3000?: Tone3000AssetRef | null;
  normalize?: boolean | null;
  quality_tier?: 'full' | 'balanced' | 'lite' | null;
}

/** Mirrors `RigPresetFile` in `crates/rig-session/src/catalog.rs`. */
export interface RigPresetFileJson {
  name: string;
  params: NativeRigParams;
  pedals: RigPresetPedalSlot[];
  plugins?: unknown[];
  model_path: string | null;
  model_id?: string | null;
  model_tone3000?: Tone3000AssetRef | null;
  model_quality_tier?: 'full' | 'balanced' | 'lite' | null;
  ir_path: string | null;
  ir_id?: string | null;
  ir_tone3000?: Tone3000AssetRef | null;
  pickup?: GuitarPickupId | null;
  double_track?: boolean | null;
  metronome?: {
    playing?: boolean;
    bpm?: number;
    timeSig?: { numerator: number; denominator: number };
    subdivision?: string;
    sound?: string;
    volume?: number;
  };
}

/** Mirrors `DesktopUserPresetEntry` in `src-tauri/src/audio/rig/commands.rs`. */
export interface DesktopUserPresetEntry {
  path: string;
  name: string;
  preset: RigPresetFileJson;
}

const VALID_PEDAL_TYPES = new Set<string>(PEDAL_CATALOG.map((p) => p.type));
const VALID_PICKUPS = new Set<GuitarPickupId>([
  'humbucker-bridge',
  'humbucker-neck',
  'single-coil',
  'p-bass',
  'j-bass',
  'bass-active-hb',
]);

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

function fileStem(pathStr: string | null | undefined): string | null {
  if (!pathStr) return null;
  const base = pathStr.replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim().toLowerCase();
  return stem || null;
}

function resolveBundledNamByPath(pathStr: string | null | undefined) {
  const stem = fileStem(pathStr);
  if (!stem) return undefined;
  return BUNDLED_NAM_PROFILES.find((p) => {
    const pStem = fileStem(p.fileName);
    const idLower = p.id.toLowerCase();
    return pStem === stem || idLower === stem || idLower === `nam-${stem}`;
  });
}

function resolveBundledIrByPath(pathStr: string | null | undefined) {
  const stem = fileStem(pathStr);
  if (!stem) return undefined;
  return BUNDLED_CABINET_IRS.find((ir) => {
    const irStem = fileStem(ir.fileName);
    const idLower = ir.id.toLowerCase();
    return irStem === stem || idLower === stem || idLower === `ir-${stem}`;
  });
}

/**
 * Normalizes a TONE3000 asset reference from either canonical `snake_case` or legacy `camelCase`
 * wire format into the canonical `Tone3000AssetRef`.
 */
export function normalizeTone3000AssetRef(raw: unknown): Tone3000AssetRef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const parseNonNegInt = (val: unknown): number | null => {
    if (typeof val === 'number') return Number.isFinite(val) && val >= 0 ? val : null;
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
    return null;
  };
  const toneId = parseNonNegInt(obj.tone_id ?? obj.toneId);
  const modelId = parseNonNegInt(obj.model_id ?? obj.modelId);
  if (toneId === null || modelId === null) {
    return null;
  }
  const rawToneTitle = obj.tone_title ?? obj.toneTitle;
  const rawModelName = obj.model_name ?? obj.modelName;
  const rawDownloadUrl = obj.download_url ?? obj.downloadUrl;
  const rawGear = obj.gear;
  return {
    tone_id: toneId,
    model_id: modelId,
    tone_title: typeof rawToneTitle === 'string' ? rawToneTitle : '',
    model_name: typeof rawModelName === 'string' ? rawModelName : '',
    creator: typeof obj.creator === 'string' ? obj.creator : '',
    format: typeof obj.format === 'string' ? obj.format : '',
    ...(typeof rawGear === 'string' && rawGear.trim() !== '' ? { gear: rawGear } : {}),
    download_url: typeof rawDownloadUrl === 'string' ? rawDownloadUrl : null,
  };
}

/** Converts a web `PedalboardConfig` into the cross-app `RigPresetFile` JSON format. */
export function pedalboardToRigPresetFile(name: string, board: PedalboardConfig): RigPresetFileJson {
  const voicing = getRigVoicing(board);
  const { nam } = board;
  const bundledNam = nam.activeProfileId ? findBundledNamProfile(nam.activeProfileId) : undefined;
  const bundledIr = nam.activeIrId ? findBundledCabinetIr(nam.activeIrId) : undefined;

  return {
    name: name.trim() || 'Custom Rig',
    params: {
      trimDb: 0,
      inputGateDb: -56,
      namEnabled: nam.enabled,
      inputDb: nam.inputDb,
      outputDb: nam.outputDb,
      normalize: nam.normalize,
      gateThresholdDb: nam.gateThresholdDb,
      eqEnabled: nam.eqEnabled,
      bass: nam.bass,
      mid: nam.mid,
      treble: nam.treble,
      cabEnabled: nam.cabEnabled,
      volume: 0.8,
      voicing,
    },
    pedals: board.pedals.map((p, idx) => {
      const slot: RigPresetPedalSlot = {
        id: 10 + idx,
        kind: p.type,
        enabled: p.enabled,
        position: p.position,
        params: { ...p.params },
      };
      if (p.type === 'nam') {
        const bundledPedalNam = p.namProfileId ? findBundledNamProfile(p.namProfileId) : undefined;
        if (p.namProfileId) slot.model_id = p.namProfileId;
        if (p.namProfileName) slot.model_name = p.namProfileName;
        if (bundledPedalNam?.assetPath) slot.model_path = `public/${bundledPedalNam.assetPath}`;
        if (p.namTone3000) slot.model_tone3000 = { ...p.namTone3000 };
        slot.normalize = p.namNormalize !== false;
        if (p.namQualityTier && p.namQualityTier !== 'full') {
          slot.quality_tier = p.namQualityTier;
        }
      }
      return slot;
    }),
    plugins: [],
    model_path: bundledNam?.assetPath ? `public/${bundledNam.assetPath}` : null,
    model_id: nam.activeProfileId,
    ...(nam.modelTone3000 ? { model_tone3000: { ...nam.modelTone3000 } } : {}),
    ...(nam.qualityTier && nam.qualityTier !== 'full' ? { model_quality_tier: nam.qualityTier } : {}),
    ir_path: bundledIr?.assetPath ? `public/${bundledIr.assetPath}` : null,
    ir_id: nam.activeIrId,
    ...(nam.irTone3000 ? { ir_tone3000: { ...nam.irTone3000 } } : {}),
    pickup: board.pickup,
    ...(nam.doubleTrack !== undefined ? { double_track: nam.doubleTrack } : {}),
  };
}

/** Converts a cross-app `RigPresetFile` JSON (from standalone `rig` or export) into a `SavedRigPreset`. */
export function rigPresetFileToSavedRig(
  file: RigPresetFileJson,
  opts?: { path?: string; id?: string },
): SavedRigPreset {
  const fallback = createDefaultPedalboard();
  const params = file.params;
  const voicing = params.voicing === 'bass' ? 'bass' : 'guitar';

  // Resolve active NAM profile
  const byModelId = file.model_id ? findBundledNamProfile(file.model_id) : undefined;
  const byModelPath = resolveBundledNamByPath(file.model_path);
  const modelT3k = normalizeTone3000AssetRef(file.model_tone3000);
  let activeProfileId: string | null = file.model_id ?? null;
  let activeProfileName: string | null = null;
  if (byModelId) {
    activeProfileId = byModelId.id;
    activeProfileName = byModelId.name;
  } else if (modelT3k) {
    activeProfileId = activeProfileId ?? tone3000SavedNamId(modelT3k.model_id);
    activeProfileName = `${modelT3k.tone_title} — ${modelT3k.model_name}`;
  } else if (byModelPath) {
    activeProfileId = byModelPath.id;
    activeProfileName = byModelPath.name;
  } else if (file.model_path) {
    activeProfileName = fileStem(file.model_path) ?? 'Custom NAM';
  } else if (!activeProfileId && params.namEnabled) {
    activeProfileId = fallback.nam.activeProfileId;
    activeProfileName = fallback.nam.activeProfileName;
  }

  // Resolve active Cabinet IR
  const byIrId = file.ir_id ? findBundledCabinetIr(file.ir_id) : undefined;
  const byIrPath = resolveBundledIrByPath(file.ir_path);
  const irT3k = normalizeTone3000AssetRef(file.ir_tone3000);
  let activeIrId: string | null = file.ir_id ?? null;
  let activeIrName: string | null = null;
  if (byIrId) {
    activeIrId = byIrId.id;
    activeIrName = byIrId.name;
  } else if (irT3k) {
    activeIrId = activeIrId ?? tone3000SavedIrId(irT3k.model_id);
    activeIrName = `${irT3k.tone_title} — ${irT3k.model_name}`;
  } else if (byIrPath) {
    activeIrId = byIrPath.id;
    activeIrName = byIrPath.name;
  } else if (file.ir_path) {
    activeIrName = fileStem(file.ir_path) ?? 'Custom IR';
  } else if (!activeIrId && params.cabEnabled) {
    activeIrId = fallback.nam.activeIrId;
    activeIrName = fallback.nam.activeIrName;
  }

  const pedals: PedalInstance[] = (file.pedals ?? [])
    .filter((slot): slot is RigPresetPedalSlot =>
      Boolean(slot && typeof slot === 'object' && !Array.isArray(slot) && VALID_PEDAL_TYPES.has(slot.kind)),
    )
    .map((slot, idx) => {
      const kind = slot.kind as PedalTypeId;
      const item = getPedalCatalogItem(kind);
      const mergedParams: Record<string, number> = {};
      for (const k of item.knobs) {
        mergedParams[k.key] = k.defaultValue;
      }
      for (const [k, v] of Object.entries(slot.params ?? {})) {
        if (
          k === '__proto__' ||
          k === 'constructor' ||
          k === 'prototype' ||
          k === 'toString' ||
          k === 'valueOf'
        ) {
          continue;
        }
        if (typeof v === 'number' && Number.isFinite(v)) {
          mergedParams[k] = v;
        }
      }
      const pedal: PedalInstance = {
        id: `pedal-${kind}-${slot.id ?? idx}`,
        type: kind,
        enabled: slot.enabled !== false,
        position: slot.position === 'post' ? 'post' : 'pre',
        params: mergedParams,
      };
      if (kind === 'nam') {
        const slotBundled = slot.model_id ? findBundledNamProfile(slot.model_id) : undefined;
        const slotByPath = resolveBundledNamByPath(slot.model_path);
        const slotT3k = normalizeTone3000AssetRef(slot.model_tone3000);
        if (slotBundled) {
          pedal.namProfileId = slotBundled.id;
          pedal.namProfileName = slotBundled.name;
        } else if (slotT3k) {
          pedal.namProfileId = slot.model_id ?? tone3000SavedNamId(slotT3k.model_id);
          pedal.namProfileName =
            slot.model_name?.trim() || `${slotT3k.tone_title} — ${slotT3k.model_name}`;
          pedal.namTone3000 = { ...slotT3k };
        } else if (slotByPath) {
          pedal.namProfileId = slotByPath.id;
          pedal.namProfileName = slotByPath.name;
        } else {
          pedal.namProfileId = slot.model_id ?? null;
          pedal.namProfileName =
            slot.model_name?.trim() || (slot.model_path ? fileStem(slot.model_path) : null) || null;
        }
        pedal.namNormalize = slot.normalize !== false;
        if (slot.quality_tier === 'full' || slot.quality_tier === 'balanced' || slot.quality_tier === 'lite') {
          pedal.namQualityTier = slot.quality_tier;
        }
      }
      return pedal;
    });

  const pickup: GuitarPickupId =
    file.pickup && VALID_PICKUPS.has(file.pickup)
      ? file.pickup
      : voicing === 'bass'
        ? 'p-bass'
        : fallback.pickup;

  const board: PedalboardConfig = {
    pickup,
    voicing,
    nam: {
      enabled: Boolean(params.namEnabled),
      activeProfileId,
      activeProfileName,
      inputDb: Number.isFinite(params.inputDb) ? params.inputDb : 0,
      outputDb: Number.isFinite(params.outputDb) ? params.outputDb : 0,
      normalize: params.normalize !== false,
      gateThresholdDb: Number.isFinite(params.gateThresholdDb) ? params.gateThresholdDb : -80,
      eqEnabled: Boolean(params.eqEnabled),
      bass: Number.isFinite(params.bass) ? params.bass : 50,
      mid: Number.isFinite(params.mid) ? params.mid : 50,
      treble: Number.isFinite(params.treble) ? params.treble : 50,
      cabEnabled: Boolean(params.cabEnabled),
      activeIrId,
      activeIrName,
      ...(file.double_track !== undefined && file.double_track !== null
        ? { doubleTrack: Boolean(file.double_track) }
        : {}),
      ...(modelT3k ? { modelTone3000: { ...modelT3k } } : {}),
      ...(file.model_quality_tier === 'full' ||
      file.model_quality_tier === 'balanced' ||
      file.model_quality_tier === 'lite'
        ? { qualityTier: file.model_quality_tier }
        : {}),
      ...(irT3k ? { irTone3000: { ...irT3k } } : {}),
    },
    pedals,
  };

  const name = file.name?.trim() || 'Imported Rig';
  const id =
    opts?.id ??
    (opts?.path
      ? `disk-${opts.path.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(-40)}`
      : `rig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);

  return {
    id,
    name,
    tagline: formatChainSummary(board),
    isFactory: false,
    voicing,
    board,
    updatedAt: new Date().toISOString(),
    ...(opts?.path ? { externalPresetPath: opts.path } : {}),
  };
}

/** Parses and validates a `.json` rig preset file string (compatible with standalone `rig`). */
export function parseRigPresetJson(raw: string): RigPresetFileJson {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON preset: ${err instanceof Error ? err.message : String(err)}`, {
      cause: err,
    });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Preset JSON must be an object.');
  }
  const obj = parsed as Partial<RigPresetFileJson>;
  if (typeof obj.name !== 'string' || !obj.params || typeof obj.params !== 'object' || Array.isArray(obj.params)) {
    throw new Error('Preset JSON is missing required "name" or "params" fields.');
  }
  const pedals = Array.isArray(obj.pedals)
    ? obj.pedals.filter(
        (slot): slot is RigPresetPedalSlot =>
          Boolean(slot && typeof slot === 'object' && !Array.isArray(slot) && typeof slot.kind === 'string'),
      )
    : [];
  return {
    name: obj.name,
    params: obj.params,
    pedals,
    plugins: Array.isArray(obj.plugins) ? obj.plugins : [],
    model_path: typeof obj.model_path === 'string' ? obj.model_path : null,
    model_id: typeof obj.model_id === 'string' ? obj.model_id : null,
    model_tone3000: normalizeTone3000AssetRef(obj.model_tone3000),
    model_quality_tier:
      obj.model_quality_tier === 'full' ||
      obj.model_quality_tier === 'balanced' ||
      obj.model_quality_tier === 'lite'
        ? obj.model_quality_tier
        : null,
    ir_path: typeof obj.ir_path === 'string' ? obj.ir_path : null,
    ir_id: typeof obj.ir_id === 'string' ? obj.ir_id : null,
    ir_tone3000: normalizeTone3000AssetRef(obj.ir_tone3000),
    pickup: obj.pickup ?? null,
    double_track: typeof obj.double_track === 'boolean' ? obj.double_track : null,
    metronome: obj.metronome,
  };
}

function shouldUseDesktopPresetFiles(): boolean {
  return isTauriRuntime() && !getRuntimeCapabilities().isMobileNativeApp;
}

export async function listDesktopUserPresets(): Promise<SavedRigPreset[]> {
  if (!shouldUseDesktopPresetFiles()) return [];
  const invoke = await getInvoke();
  const entries = await invoke<DesktopUserPresetEntry[] | null>('rig_list_user_presets');
  if (!Array.isArray(entries)) return [];
  return entries.map((e) => rigPresetFileToSavedRig(e.preset, { path: e.path }));
}

export async function saveNewDesktopUserPreset(
  name: string,
  board: PedalboardConfig,
): Promise<DesktopUserPresetEntry | null> {
  if (!shouldUseDesktopPresetFiles()) return null;
  const invoke = await getInvoke();
  const preset = pedalboardToRigPresetFile(name, board);
  return invoke<DesktopUserPresetEntry>('rig_save_new_user_preset', { preset });
}

export async function overwriteDesktopUserPreset(
  path: string,
  name: string,
  board: PedalboardConfig,
): Promise<DesktopUserPresetEntry | null> {
  if (!shouldUseDesktopPresetFiles()) return null;
  const invoke = await getInvoke();
  const preset = pedalboardToRigPresetFile(name, board);
  return invoke<DesktopUserPresetEntry>('rig_overwrite_user_preset', { path, preset });
}

export async function deleteDesktopUserPreset(path: string): Promise<void> {
  if (!shouldUseDesktopPresetFiles()) return;
  const invoke = await getInvoke();
  await invoke('rig_delete_user_preset', { path });
}
