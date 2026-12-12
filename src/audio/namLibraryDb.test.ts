import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalRigAssetEntry, LocalRigAssetPayload } from '../sync/rigAssetDiskBridge';

const diskStore = new Map<string, LocalRigAssetPayload>();

vi.mock('./nativeRhythmBridge', () => ({
  isTauriRuntime: () => true,
}));

vi.mock('../sync/rigAssetDiskBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../sync/rigAssetDiskBridge')>();
  return {
    ...actual,
    mirrorNamAssetToDisk: vi.fn(async (id: string, name: string, json: string, tone3000) => {
      const entry: LocalRigAssetEntry = {
        id,
        kind: 'nam',
        name,
        filename: `${id}.nam`,
        byteLength: new TextEncoder().encode(json).byteLength,
        ...(tone3000 ? { tone3000 } : {}),
      };
      diskStore.set(`nam:${id}`, { entry, dataBase64: actual.utf8ToBase64(json) });
    }),
    mirrorIrAssetToDisk: vi.fn(async (id: string, name: string, bytes: ArrayBuffer, tone3000) => {
      const entry: LocalRigAssetEntry = {
        id,
        kind: 'ir',
        name,
        filename: `${id}.wav`,
        byteLength: bytes.byteLength,
        ...(tone3000 ? { tone3000 } : {}),
      };
      diskStore.set(`ir:${id}`, {
        entry,
        dataBase64: actual.bytesToBase64(new Uint8Array(bytes)),
      });
    }),
    removeMirroredRigAsset: vi.fn(async (id: string, kind: 'nam' | 'ir') => {
      diskStore.delete(`${kind}:${id}`);
    }),
    listLocalDiskRigAssets: vi.fn(async () => Array.from(diskStore.values()).map((p) => p.entry)),
    readLocalDiskRigAsset: vi.fn(async (id: string, kind: 'nam' | 'ir') => diskStore.get(`${kind}:${id}`) ?? null),
  };
});

import {
  deleteCabinetIr,
  deleteUploadedNamProfile,
  listCabinetIrs,
  listNamProfiles,
  loadCabinetIrBytes,
  loadNamModelJson,
  saveCabinetIrBytes,
  saveNamJson,
} from './namLibraryDb';

describe('namLibraryDb under Tauri when WebKitGTK IndexedDB fails', () => {
  beforeEach(() => {
    diskStore.clear();
    // Simulate Linux WebKitGTK "Unable to establish IDB database file" failure
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req: Record<string, unknown> = {
          error: new DOMException('Unable to establish IDB database file', 'UnknownError'),
        };
        queueMicrotask(() => {
          const onerror = req.onerror as (() => void) | undefined;
          onerror?.();
        });
        return req;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves, lists, loads, and deletes NAM models via native disk despite broken IndexedDB', async () => {
    const namJson = JSON.stringify({
      version: '0.5.4',
      architecture: 'WaveNet',
      config: { layers: [] },
      weights: [0.1, -0.2],
      metadata: { name: 'Linux Plexi', gear_type: 'amp' },
    });

    const meta = await saveNamJson(namJson, 'Linux Plexi.nam', 't3k-nam-77', {
      tone_id: 7,
      model_id: 77,
      tone_title: 'Linux Plexi',
      model_name: 'Plexi Drive',
      creator: 'amalgam',
      format: 'nam',
    });
    expect(meta.id).toBe('t3k-nam-77');

    const listed = await listNamProfiles();
    expect(listed.some((p) => p.id === 't3k-nam-77' && p.tone3000?.model_id === 77)).toBe(true);

    const loaded = await loadNamModelJson('t3k-nam-77');
    expect(loaded?.json).toBe(namJson);
    expect(loaded?.meta.name).toBe('Linux Plexi');

    await deleteUploadedNamProfile('t3k-nam-77');
    expect(await loadNamModelJson('t3k-nam-77')).toBeNull();
  });

  it('saves, lists, loads, and deletes cabinet IRs via native disk despite broken IndexedDB', async () => {
    const irBytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]).buffer;

    const meta = await saveCabinetIrBytes(irBytes, 'Greenback 4x12.wav', 't3k-ir-88');
    expect(meta.id).toBe('t3k-ir-88');

    const listed = await listCabinetIrs();
    expect(listed.some((ir) => ir.id === 't3k-ir-88' && ir.name === 'Greenback 4x12')).toBe(true);

    const loaded = await loadCabinetIrBytes('t3k-ir-88');
    expect(loaded ? Array.from(new Uint8Array(loaded)) : []).toEqual([82, 73, 70, 70, 1, 2, 3, 4]);

    await deleteCabinetIr('t3k-ir-88');
    expect(await loadCabinetIrBytes('t3k-ir-88')).toBeNull();
  });
});
