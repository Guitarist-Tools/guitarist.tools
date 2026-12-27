import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addPedalToBoard, createDefaultPedalboard, updateNamPedalProfile } from '../domain/pedalboard';

const loadNamMock = vi.fn();
const loadIrMock = vi.fn();

vi.mock('./namLibraryDb', () => ({
  loadNamModelJson: (...args: unknown[]) => loadNamMock(...args),
  loadCabinetIrBytes: (...args: unknown[]) => loadIrMock(...args),
}));

import { buildRigAssetBundleZip } from './rigBundleExport';

function parseZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries = new Map<string, Uint8Array>();
  let cursor = 0;
  while (cursor + 4 <= bytes.length && view.getUint32(cursor, true) === 0x04034b50) {
    const nameLen = view.getUint16(cursor + 26, true);
    const extraLen = view.getUint16(cursor + 28, true);
    const dataLen = view.getUint32(cursor + 22, true);
    const name = decoder.decode(bytes.slice(cursor + 30, cursor + 30 + nameLen));
    const dataStart = cursor + 30 + nameLen + extraLen;
    entries.set(name, bytes.slice(dataStart, dataStart + dataLen));
    cursor = dataStart + dataLen;
  }
  return entries;
}

describe('buildRigAssetBundleZip', () => {
  beforeEach(() => {
    loadNamMock.mockReset();
    loadIrMock.mockReset();
  });

  it('bundles preset.json, manifest.json, deduplicated models/*.nam, and irs/*.wav', async () => {
    loadNamMock.mockImplementation(async (id: string) => ({
      meta: { id, name: id },
      json: JSON.stringify({ model: id }),
    }));
    loadIrMock.mockResolvedValue(new Uint8Array([1, 2, 3, 4]).buffer);

    let board = createDefaultPedalboard();
    board = addPedalToBoard(board, 'nam', 'pre');
    const preId = board.pedals.at(-1)!.id;
    board = updateNamPedalProfile(board, preId, {
      profileId: 't3k-nam-odr1',
      profileName: 'Nobels ODR-1',
    });
    // Reference the same amp model in a post slot to confirm deduplication
    board = addPedalToBoard(board, 'nam', 'post');
    const postId = board.pedals.at(-1)!.id;
    board = updateNamPedalProfile(board, postId, {
      profileId: board.nam.activeProfileId,
      profileName: board.nam.activeProfileName,
    });

    const result = await buildRigAssetBundleZip('Anagram Test Rig', board);
    expect(result.filename).toBe('anagram-test-rig-rig-bundle.zip');
    expect(result.includedModels).toBe(2);
    expect(result.includedIrs).toBe(1);
    expect(result.missingAssets).toEqual([]);

    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const entries = parseZipEntries(bytes);
    expect(entries.has('manifest.json')).toBe(true);
    expect(entries.has('preset.json')).toBe(true);
    expect(Array.from(entries.keys()).filter((k) => k.startsWith('models/')).length).toBe(2);
    expect(Array.from(entries.keys()).filter((k) => k.startsWith('irs/')).length).toBe(1);

    const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')!));
    expect(manifest.app).toBe('guitarist.tools');
    expect(manifest.notes).toContain('Anagram');
    expect(manifest.assets).toHaveLength(3);
  });
});
