import { getRigVoicing, type PedalboardConfig } from '../domain/pedalboard';
import type { Tone3000AssetRef } from '../domain/namBuiltins';
import { createStoreZip, type ZipStoreEntry } from '../utils/zipStore';
import { loadCabinetIrBytes, loadNamModelJson } from './namLibraryDb';
import { pedalboardToRigPresetFile } from './rigPresetsBridge';

const UTF8_ENCODER = new TextEncoder();

export interface RigBundleAssetEntry {
  readonly kind: 'nam' | 'ir';
  readonly id: string;
  readonly name: string;
  readonly file: string;
  readonly tone3000?: Tone3000AssetRef | null;
}

export interface RigBundleManifest {
  readonly app: 'guitarist.tools';
  readonly formatVersion: 1;
  readonly exportedAt: string;
  readonly name: string;
  readonly voicing: 'guitar' | 'bass';
  readonly signalChain: ReadonlyArray<Record<string, unknown>>;
  readonly assets: readonly RigBundleAssetEntry[];
  readonly notes: string;
}

export interface RigBundleExportResult {
  readonly filename: string;
  readonly blob: Blob;
  readonly includedModels: number;
  readonly includedIrs: number;
  readonly missingAssets: readonly string[];
}

function slugify(value: string, fallback: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function uniqueAssetFilename(
  folder: 'models' | 'irs',
  label: string,
  ext: 'nam' | 'wav',
  usedPaths: Set<string>,
): string {
  const base = slugify(label, ext === 'nam' ? 'capture' : 'cabinet-ir');
  let candidate = `${folder}/${base}.${ext}`;
  let suffix = 2;
  while (usedPaths.has(candidate)) {
    candidate = `${folder}/${base}-${suffix}.${ext}`;
    suffix += 1;
  }
  usedPaths.add(candidate);
  return candidate;
}

/**
 * Packages a rig's `preset.json`, hardware-friendly `manifest.json`, every referenced `.nam`
 * capture (`models/`), and the active cabinet `.wav` IR (`irs/`) into a portable `.zip` archive
 * ready to load into hardware NAM devices such as Darkglass Anagram / Suite.
 */
export async function buildRigAssetBundleZip(
  rigName: string,
  board: PedalboardConfig,
): Promise<RigBundleExportResult> {
  const cleanName = rigName.trim() || 'Custom Rig';
  const slug = slugify(cleanName, 'guitarist-rig');
  const entries: ZipStoreEntry[] = [];
  const usedPaths = new Set<string>();
  const assets: RigBundleAssetEntry[] = [];
  const modelFileById = new Map<string, string>();
  const missingAssets: string[] = [];

  let includedModels = 0;
  let includedIrs = 0;

  const ensureNamAsset = async (
    id: string,
    name: string,
    tone3000?: Tone3000AssetRef | null,
  ): Promise<string | null> => {
    const existing = modelFileById.get(id);
    if (existing) return existing;
    const loaded = await loadNamModelJson(id);
    if (!loaded) {
      missingAssets.push(name || id);
      return null;
    }
    const file = uniqueAssetFilename('models', name || loaded.meta.name || id, 'nam', usedPaths);
    entries.push({ name: file, data: UTF8_ENCODER.encode(loaded.json) });
    modelFileById.set(id, file);
    assets.push({
      kind: 'nam',
      id,
      name: name || loaded.meta.name || id,
      file,
      ...(tone3000 ? { tone3000 } : {}),
    });
    includedModels += 1;
    return file;
  };

  // Pre-amp pedals
  const signalChain: Array<Record<string, unknown>> = [];
  for (const pedal of board.pedals.filter((p) => p.position === 'pre')) {
    if (pedal.type === 'nam' && pedal.namProfileId) {
      const modelFile = await ensureNamAsset(
        pedal.namProfileId,
        pedal.namProfileName ?? pedal.namProfileId,
        pedal.namTone3000,
      );
      signalChain.push({
        slot: 'pre',
        type: 'nam',
        enabled: pedal.enabled,
        modelFile,
        inputDb: pedal.params.inputDb ?? 0,
        outputDb: pedal.params.outputDb ?? 0,
        normalize: pedal.namNormalize !== false,
        qualityTier: pedal.namQualityTier ?? 'full',
      });
    } else {
      signalChain.push({
        slot: 'pre',
        type: pedal.type,
        enabled: pedal.enabled,
        params: { ...pedal.params },
      });
    }
  }

  // Main amp slot
  const ampFile =
    board.nam.enabled && board.nam.activeProfileId
      ? await ensureNamAsset(
          board.nam.activeProfileId,
          board.nam.activeProfileName ?? board.nam.activeProfileId,
          board.nam.modelTone3000,
        )
      : null;
  signalChain.push({
    slot: 'amp',
    type: 'nam',
    enabled: board.nam.enabled,
    modelFile: ampFile,
    inputDb: board.nam.inputDb,
    outputDb: board.nam.outputDb,
    normalize: board.nam.normalize,
    qualityTier: board.nam.qualityTier ?? 'full',
  });

  // Cabinet IR slot
  let irFile: string | null = null;
  if (board.nam.cabEnabled && board.nam.activeIrId) {
    const irBytes = await loadCabinetIrBytes(board.nam.activeIrId);
    if (irBytes) {
      irFile = uniqueAssetFilename(
        'irs',
        board.nam.activeIrName ?? board.nam.activeIrId,
        'wav',
        usedPaths,
      );
      entries.push({ name: irFile, data: new Uint8Array(irBytes) });
      assets.push({
        kind: 'ir',
        id: board.nam.activeIrId,
        name: board.nam.activeIrName ?? board.nam.activeIrId,
        file: irFile,
        ...(board.nam.irTone3000 ? { tone3000: board.nam.irTone3000 } : {}),
      });
      includedIrs += 1;
    } else {
      missingAssets.push(board.nam.activeIrName ?? board.nam.activeIrId);
    }
  }
  signalChain.push({
    slot: 'cab',
    type: 'ir',
    enabled: board.nam.cabEnabled,
    irFile,
  });

  // Post-amp (FX Loop) pedals
  for (const pedal of board.pedals.filter((p) => p.position === 'post')) {
    if (pedal.type === 'nam' && pedal.namProfileId) {
      const modelFile = await ensureNamAsset(
        pedal.namProfileId,
        pedal.namProfileName ?? pedal.namProfileId,
        pedal.namTone3000,
      );
      signalChain.push({
        slot: 'post',
        type: 'nam',
        enabled: pedal.enabled,
        modelFile,
        inputDb: pedal.params.inputDb ?? 0,
        outputDb: pedal.params.outputDb ?? 0,
        normalize: pedal.namNormalize !== false,
        qualityTier: pedal.namQualityTier ?? 'full',
      });
    } else {
      signalChain.push({
        slot: 'post',
        type: pedal.type,
        enabled: pedal.enabled,
        params: { ...pedal.params },
      });
    }
  }

  const presetFile = pedalboardToRigPresetFile(cleanName, board);
  const manifest: RigBundleManifest = {
    app: 'guitarist.tools',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    name: cleanName,
    voicing: getRigVoicing(board),
    signalChain,
    assets,
    notes:
      'Import the .nam captures from models/ and .wav cabinet IRs from irs/ directly into Darkglass Suite (Anagram) or any NAM-compatible hardware.',
  };

  entries.unshift(
    { name: 'manifest.json', data: UTF8_ENCODER.encode(JSON.stringify(manifest, null, 2)) },
    { name: 'preset.json', data: UTF8_ENCODER.encode(JSON.stringify(presetFile, null, 2)) },
  );

  const zipBytes = createStoreZip(entries);
  const buffer = zipBytes.buffer.slice(
    zipBytes.byteOffset,
    zipBytes.byteOffset + zipBytes.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([buffer], { type: 'application/zip' });
  return {
    filename: `${slug}-rig-bundle.zip`,
    blob,
    includedModels,
    includedIrs,
    missingAssets,
  };
}
