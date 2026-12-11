import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import {
  listCabinetIrs,
  listNamProfiles,
  listRawCustomIrRecords,
  listRawCustomNamRecords,
  saveCabinetIrBytes,
  saveNamJson,
} from '../audio/namLibraryDb';
import {
  base64ToBytes,
  base64ToUtf8,
  listLocalDiskRigAssets,
  mirrorIrAssetToDisk,
  mirrorNamAssetToDisk,
  readLocalDiskRigAsset,
} from './rigAssetDiskBridge';

export const SYNC_RIG_ASSETS_UPDATED_EVENT = 'gt:device-sync-rig-assets-updated';

/** Dispatches an in-app event so open Rig Builder / NAM panels reload newly synced models & IRs. */
export function broadcastRigAssetsUpdated(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SYNC_RIG_ASSETS_UPDATED_EVENT));
}

/** Ensures every custom/TONE3000 `.nam` and `.wav` in IndexedDB is mirrored to disk for LAN sync. */
export async function mirrorAllIndexedDbRigAssetsToDisk(): Promise<number> {
  if (!isTauriRuntime()) return 0;
  const [diskEntries, namRecords, irRecords] = await Promise.all([
    listLocalDiskRigAssets().catch(() => []),
    listRawCustomNamRecords().catch(() => []),
    listRawCustomIrRecords().catch(() => []),
  ]);

  const existingKeys = new Set(diskEntries.map((e) => `${e.kind}:${e.id}`));
  let mirrored = 0;

  for (const rec of namRecords) {
    if (existingKeys.has(`nam:${rec.id}`)) continue;
    await mirrorNamAssetToDisk(rec.id, rec.meta.name, rec.json, rec.meta.tone3000);
    mirrored += 1;
  }

  for (const rec of irRecords) {
    if (existingKeys.has(`ir:${rec.id}`)) continue;
    await mirrorIrAssetToDisk(rec.id, rec.name, rec.data, rec.tone3000);
    mirrored += 1;
  }

  return mirrored;
}

/** Imports any synced `.nam` / `.wav` assets from `<data_dir>/rig-assets/` into IndexedDB. */
export async function hydrateDiskRigAssetsToIndexedDb(): Promise<number> {
  if (!isTauriRuntime()) return 0;
  const [diskEntries, existingNams, existingIrs] = await Promise.all([
    listLocalDiskRigAssets().catch(() => []),
    listNamProfiles().catch(() => []),
    listCabinetIrs().catch(() => []),
  ]);

  const namIds = new Set(existingNams.map((p) => p.id));
  const irIds = new Set(existingIrs.map((ir) => ir.id));
  let hydrated = 0;

  for (const entry of diskEntries) {
    const alreadyLocal = entry.kind === 'nam' ? namIds.has(entry.id) : irIds.has(entry.id);
    if (alreadyLocal) continue;

    const payload = await readLocalDiskRigAsset(entry.id, entry.kind);
    if (!payload) continue;

    if (entry.kind === 'nam') {
      const json = base64ToUtf8(payload.dataBase64);
      await saveNamJson(json, `${entry.name}.nam`, entry.id, entry.tone3000, { skipMirror: true });
      namIds.add(entry.id);
      hydrated += 1;
    } else if (entry.kind === 'ir') {
      const bytes = base64ToBytes(payload.dataBase64);
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      await saveCabinetIrBytes(buffer, `${entry.name}.wav`, entry.id, entry.tone3000, {
        skipMirror: true,
      });
      irIds.add(entry.id);
      hydrated += 1;
    }
  }

  if (hydrated > 0) {
    broadcastRigAssetsUpdated();
  }
  return hydrated;
}
