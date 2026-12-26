import { useRef } from 'react';
import { useFolderDrag, type FolderDrag } from '../../hooks/useFolderDrag';

export interface ExerciseDragPayload {
  readonly key: string;
  readonly title: string;
}

export type ActiveExerciseDrag = FolderDrag<ExerciseDragPayload>;

export interface CachedFolderDropTarget {
  readonly id: string;
  readonly rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
}

interface UseExerciseFolderDragOptions {
  readonly onDropOnFolder: (exerciseKey: string, folderId: string | null) => void;
}

const DROP_TARGET_SELECTOR = '[data-exercise-drop-target]';

/**
 * Returns the first cached folder drop target containing the pointer coordinates,
 * or `null` when the pointer is outside every target.
 */
export function findHoveredFolderTarget(
  clientX: number,
  clientY: number,
  targets: readonly CachedFolderDropTarget[],
): string | null {
  for (const target of targets) {
    const { left, right, top, bottom } = target.rect;
    if (clientX >= left && clientX <= right && clientY >= top && clientY <= bottom) {
      return target.id;
    }
  }
  return null;
}

/**
 * Resolves the folder id to commit on pointer release from the live release coordinates
 * and cached drop-target rects (never relying solely on the last RAF-flushed hover state).
 */
export function resolveCommitFolderDrop(
  clientX: number,
  clientY: number,
  targets: readonly CachedFolderDropTarget[],
): string | null | undefined {
  const target = findHoveredFolderTarget(clientX, clientY, targets);
  return target === null ? undefined : resolveDropFolderId(target);
}

/** Maps a sidebar drop target identifier (`'unfiled'` or a folder id) to an `assign` folderId. */
export function resolveDropFolderId(target: string): string | null {
  return target === 'unfiled' ? null : target;
}

function measureFolderDropTargets(): CachedFolderDropTarget[] {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(DROP_TARGET_SELECTOR));
  const targets: CachedFolderDropTarget[] = [];
  for (const node of nodes) {
    const id = node.dataset.exerciseDropTarget;
    if (!id) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    targets.push({ id, rect });
  }
  return targets;
}

export function useExerciseFolderDrag({ onDropOnFolder }: UseExerciseFolderDragOptions) {
  const targets = useRef<CachedFolderDropTarget[]>([]);
  return useFolderDrag<ExerciseDragPayload>({
    measure: () => { targets.current = measureFolderDropTargets(); },
    targetAt: (_, x, y) => {
      const folderId = resolveCommitFolderDrop(x, y, targets.current);
      return folderId === undefined ? null : { zone: 'tree', folderId };
    },
    onDrop: (payload, folderId) => onDropOnFolder(payload.key, folderId),
  });
}
