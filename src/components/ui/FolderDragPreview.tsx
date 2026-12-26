import { createPortal } from 'react-dom';
import type { Ref } from 'react';
import styles from './FolderDragPreview.module.css';

interface FolderDragPreviewProps {
  ref: Ref<HTMLDivElement>;
  title: string;
  targetLabel?: string;
}

export function FolderDragPreview({ ref, title, targetLabel }: FolderDragPreviewProps) {
  return createPortal(
    <div
      className={styles.dragGhost}
      ref={ref}
      aria-hidden="true"
    >
      <span className="material-symbols-outlined">
        {targetLabel ? 'drive_file_move' : 'drag_indicator'}
      </span>
      <span>{title}</span>
      {targetLabel && <span className={styles.dragGhostTarget}>→ {targetLabel}</span>}
    </div>,
    document.body,
  );
}
