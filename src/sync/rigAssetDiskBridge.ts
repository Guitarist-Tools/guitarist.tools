import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import type { Tone3000AssetRef } from '../domain/namBuiltins';

export type RigAssetKind = 'nam' | 'ir';

export interface LocalRigAssetEntry {
  readonly id: string;
  readonly kind: RigAssetKind;
  readonly name: string;
  readonly filename: string;
  readonly byteLength: number;
  readonly tone3000?: Tone3000AssetRef;
}

export interface LocalRigAssetPayload {
  readonly entry: LocalRigAssetEntry;
  readonly dataBase64: string;
}

const BASE64_CHUNK_SIZE = 8192;

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

/** Encodes raw bytes to base64 in fixed chunks so multi-megabyte `.nam`/`.wav` files never overflow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(offset, offset + BASE64_CHUNK_SIZE);
    let chunk = '';
    for (let i = 0; i < slice.length; i += 1) {
      chunk += String.fromCharCode(slice[i] ?? 0);
    }
    binary += chunk;
  }
  return btoa(binary);
}

/** Decodes a base64 string into an exact `Uint8Array`. */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** Encodes a UTF-8 string (such as `.nam` JSON) to base64 safely. */
export function utf8ToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

/** Decodes a base64 UTF-8 string back to text. */
export function base64ToUtf8(base64: string): string {
  return new TextDecoder('utf-8').decode(base64ToBytes(base64));
}

/** Mirrors a custom or TONE3000 `.nam` capture from IndexedDB to `<data_dir>/rig-assets/`. */
export async function mirrorNamAssetToDisk(
  id: string,
  name: string,
  json: string,
  tone3000?: Tone3000AssetRef,
): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke('upsert_local_rig_asset', {
    id,
    kind: 'nam',
    name,
    dataBase64: utf8ToBase64(json),
    tone3000: tone3000 ?? null,
  });
}

/** Mirrors a custom or TONE3000 `.wav` cabinet IR from IndexedDB to `<data_dir>/rig-assets/`. */
export async function mirrorIrAssetToDisk(
  id: string,
  name: string,
  bytes: ArrayBuffer,
  tone3000?: Tone3000AssetRef,
): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke('upsert_local_rig_asset', {
    id,
    kind: 'ir',
    name,
    dataBase64: bytesToBase64(new Uint8Array(bytes)),
    tone3000: tone3000 ?? null,
  });
}

/** Removes a mirrored `.nam` or `.wav` asset from `<data_dir>/rig-assets/`. */
export async function removeMirroredRigAsset(id: string, kind: RigAssetKind): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke('delete_local_rig_asset', { id, kind });
}

/** Lists all mirrored `.nam` and `.wav` assets currently stored on disk. */
export async function listLocalDiskRigAssets(): Promise<LocalRigAssetEntry[]> {
  if (!isTauriRuntime()) return [];
  const invoke = await getInvoke();
  return invoke<LocalRigAssetEntry[]>('list_local_rig_assets');
}

/** Reads one mirrored `.nam` or `.wav` asset from disk. */
export async function readLocalDiskRigAsset(
  id: string,
  kind: RigAssetKind,
): Promise<LocalRigAssetPayload | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<LocalRigAssetPayload | null>('read_local_rig_asset', { id, kind });
}
