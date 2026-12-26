import { canMoveFolder, type TabLibraryState } from '../../domain/tabBuilder';
import type { FolderDropTarget } from '../../hooks/useFolderDrag';

export interface DriveDragPayload {
  kind: 'folder' | 'tab';
  id: string;
  title: string;
}

/** Hit-test the visible element, including breadcrumbs that appear once dragging starts. */
export function driveDropTargetAt(
  item: DriveDragPayload,
  x: number,
  y: number,
  { folders, tabs }: TabLibraryState,
): FolderDropTarget | null {
  const node = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drive-drop-target]');
  const zone = node?.dataset.driveDropTarget;
  if (!zone) return null;
  const folderId = node.dataset.folderId ?? null;
  if (item.kind === 'folder') {
    if (!canMoveFolder(folders, item.id, folderId)) return null;
  } else {
    const tab = tabs.find((t) => t.id === item.id);
    if (!tab || tab.folderId === folderId) return null;
  }
  return { zone, folderId };
}
