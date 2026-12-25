import { describe, expect, it } from 'vitest';
import {
  findHoveredFolderTarget,
  resolveCommitFolderDrop,
  resolveDropFolderId,
  type CachedFolderDropTarget,
} from './useExerciseFolderDrag';

const targets: CachedFolderDropTarget[] = [
  { id: 'unfiled', rect: { left: 20, right: 220, top: 100, bottom: 140 } },
  { id: 'folder-warmups', rect: { left: 20, right: 220, top: 180, bottom: 220 } },
  { id: 'folder-songs', rect: { left: 20, right: 220, top: 220, bottom: 260 } },
];

describe('useExerciseFolderDrag helpers', () => {
  it('returns the hovered target when pointer is inside or on the edge of a folder rect', () => {
    expect(findHoveredFolderTarget(100, 120, targets)).toBe('unfiled');
    expect(findHoveredFolderTarget(20, 180, targets)).toBe('folder-warmups');
    expect(findHoveredFolderTarget(220, 260, targets)).toBe('folder-songs');
  });

  it('returns null when pointer is outside all folder rects', () => {
    expect(findHoveredFolderTarget(10, 120, targets)).toBeNull();
    expect(findHoveredFolderTarget(100, 160, targets)).toBeNull();
    expect(findHoveredFolderTarget(250, 200, targets)).toBeNull();
  });

  it('resolves the first matching target when two stacked rects share a boundary', () => {
    expect(findHoveredFolderTarget(100, 220, targets)).toBe('folder-warmups');
  });

  it('maps unfiled to null and preserves real folder ids', () => {
    expect(resolveDropFolderId('unfiled')).toBeNull();
    expect(resolveDropFolderId('folder-warmups')).toBe('folder-warmups');
  });

  it('commits using release coordinates even before a RAF hover flush occurs', () => {
    expect(resolveCommitFolderDrop(100, 120, targets)).toBeNull();
    expect(resolveCommitFolderDrop(100, 200, targets)).toBe('folder-warmups');
    expect(resolveCommitFolderDrop(300, 200, targets)).toBeUndefined();
  });
});
