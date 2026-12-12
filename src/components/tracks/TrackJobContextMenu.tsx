import { useId, useRef } from 'react';
import { useContextMenuPopover } from '../../hooks/useContextMenuPopover';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import styles from './TrackJobContextMenu.module.css';

export interface TrackJobContextMenuState {
  readonly job: TrackJobRecord;
  readonly x: number;
  readonly y: number;
  readonly seq: number;
  readonly showOpenAction?: boolean;
}

interface TrackJobContextMenuProps {
  readonly menuState: TrackJobContextMenuState | null;
  readonly onClose: () => void;
  readonly onOpenTrack?: (job: TrackJobRecord) => void;
  readonly onEditMetadata: (job: TrackJobRecord) => void;
  readonly onRevealFolder: (job: TrackJobRecord) => void;
  readonly onDeleteTrack: (job: TrackJobRecord) => void;
}

/**
 * Native Popover API right-click contextual menu for extracted songs.
 * Anchored to the pointer via CSS Anchor Positioning with viewport-clamped JS fallback.
 */
export function TrackJobContextMenu({
  menuState,
  onClose,
  onOpenTrack,
  onEditMetadata,
  onRevealFolder,
  onDeleteTrack,
}: TrackJobContextMenuProps) {
  const rawId = useId();
  const menuId = `track-ctx-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorIdent = `--${menuId}-anchor`;

  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);

  useContextMenuPopover({
    popoverRef,
    groupRef,
    anchorRef,
    anchorIdent,
    menuState,
    onClose,
  });

  const job = menuState?.job ?? null;
  const meta = job ? getTrackDisplayMetadata(job) : null;

  const runAction = (fn: (target: TrackJobRecord) => void) => {
    const popover = popoverRef.current as (HTMLDivElement & { hidePopover: () => void }) | null;
    if (popover?.matches(':popover-open')) popover.hidePopover();
    if (job) fn(job);
  };

  return (
    <>
      <span ref={anchorRef} className={styles.anchor} aria-hidden="true" />
      <div
        ref={popoverRef}
        id={menuId}
        popover="auto"
        className={styles.popover}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          ref={groupRef}
          role="menu"
          className={styles.group}
          aria-label={meta ? `Actions for ${meta.title}` : 'Track actions'}
        >
          <div className={styles.header}>{meta?.title ?? 'Track'}</div>

          {menuState?.showOpenAction && onOpenTrack && (
            <button
              type="button"
              className={styles.item}
              onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => runAction(onOpenTrack)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                open_in_full
              </span>
              <span>Open Track</span>
            </button>
          )}

          <button
            type="button"
            className={styles.item}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onEditMetadata)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              edit
            </span>
            <span>Edit Metadata…</span>
          </button>

          <button
            type="button"
            className={styles.item}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onRevealFolder)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              folder_open
            </span>
            <span>Reveal Stems Folder</span>
          </button>

          <div className={styles.divider} role="separator" />

          <button
            type="button"
            className={`${styles.item} ${styles.itemDanger}`}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onDeleteTrack)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              delete
            </span>
            <span>Delete Track</span>
          </button>
        </div>
      </div>
    </>
  );
}
