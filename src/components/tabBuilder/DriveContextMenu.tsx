import { useId, useRef } from 'react';
import type { CustomTabDocument, TabFolder } from '../../domain/tabBuilder';
import { useContextMenuPopover } from '../../hooks/useContextMenuPopover';
import { useI18n } from '../../i18n/useI18n';
import styles from '../../pages/TabBuilderPage.module.css';

export type DriveContextTarget =
  | { kind: 'folder'; item: TabFolder }
  | { kind: 'tab'; item: CustomTabDocument };

export interface DriveContextMenuState {
  target: DriveContextTarget;
  x: number;
  y: number;
  seq: number;
}

interface DriveContextMenuProps {
  menuState: DriveContextMenuState | null;
  onClose: () => void;
  onExportPdf?: (doc: CustomTabDocument) => void;
  onRename: (target: DriveContextTarget) => void;
  onMove?: (target: DriveContextTarget) => void;
  onDelete: (target: DriveContextTarget) => void;
}

/**
 * Native Popover API right-click context menu anchored to the cursor via CSS Anchor Positioning
 * (`position-area: block-end span-inline-end` + viewport flip fallbacks) with explicit anchor
 * naming for Chrome 129+ and JS viewport-clamped fallback when `position-area` is unsupported.
 */
export function DriveContextMenu({
  menuState,
  onClose,
  onExportPdf,
  onRename,
  onMove,
  onDelete,
}: DriveContextMenuProps) {
  const { t } = useI18n();
  const rawId = useId();
  const menuId = `drive-ctx-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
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

  const target = menuState?.target ?? null;
  const targetName = target ? (target.kind === 'folder' ? target.item.name : target.item.title) : '';

  const runAction = (fn: (t: DriveContextTarget) => void) => {
    const popover = popoverRef.current as (HTMLDivElement & { hidePopover: () => void }) | null;
    if (popover?.matches(':popover-open')) {
      popover.hidePopover();
    }
    if (target) fn(target);
  };

  return (
    <>
      <span ref={anchorRef} className={styles.menuAnchor} aria-hidden="true" />
      <div
        ref={popoverRef}
        id={menuId}
        popover="auto"
        className={styles.contextMenuPopover}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          ref={groupRef}
          role="menu"
          className={styles.contextMenuGroup}
          aria-label={`${t(target?.kind === 'folder' ? 'tabs.folderActions' : 'tabs.actions')} · ${targetName}`}
        >
          {target?.kind === 'tab' && onExportPdf && (
            <button
              type="button"
              role="menuitem"
              className={styles.contextMenuItem}
              onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => runAction((t) => t.kind === 'tab' && onExportPdf(t.item))}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                picture_as_pdf
              </span>
              <span>{t('ui.exportPdf')}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className={styles.contextMenuItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onRename)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              edit
            </span>
            <span>{t('ui.rename')}</span>
          </button>
          {onMove && (
            <button
              type="button"
              role="menuitem"
              className={styles.contextMenuItem}
              onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => runAction(onMove)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                drive_file_move
              </span>
              <span>{t('ui.moveTo')}</span>
            </button>
          )}
          <hr className={styles.contextMenuSep} />
          <button
            type="button"
            role="menuitem"
            className={`${styles.contextMenuItem} ${styles.contextMenuDanger}`}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onDelete)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              delete
            </span>
            <span>{t('common.delete')}</span>
          </button>
        </div>
      </div>
    </>
  );
}
