import { useEffect, useId, useRef } from 'react';
import type { CustomTabDocument, TabFolder } from '../../domain/tabBuilder';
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
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Fallback keyboard navigation & ARIA menu roles ONLY when native `focusgroup` is unsupported
  useEffect(() => {
    const group = groupRef.current;
    if (!group || 'focusGroup' in HTMLElement.prototype) return;

    group.setAttribute('role', 'menu');
    group.querySelectorAll<HTMLButtonElement>('button:not([role])').forEach((btn) => {
      btn.setAttribute('role', 'menuitem');
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = Array.from(group.querySelectorAll<HTMLButtonElement>('button')).filter(
        (btn) => !btn.disabled && btn.getAttribute('aria-disabled') !== 'true',
      );
      if (items.length === 0) return;
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : current < 0
              ? 0
              : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      event.preventDefault();
      event.stopImmediatePropagation();
      items[next]?.focus({ preventScroll: true });
    };

    group.addEventListener('keydown', onKeyDown, true);
    return () => {
      group.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuState]);

  // Move focus to first item on open; sync React state on native light-dismiss / Esc close
  useEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;

    const onToggle = (ev: Event) => {
      const toggleEv = ev as ToggleEvent;
      if (toggleEv.newState === 'open') {
        const firstBtn = groupRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
        firstBtn?.focus({ preventScroll: true });
      } else if (toggleEv.newState === 'closed' && !popover.matches(':popover-open')) {
        onCloseRef.current();
      }
    };

    popover.addEventListener('toggle', onToggle);
    return () => popover.removeEventListener('toggle', onToggle);
  }, []);

  // Open & anchor the popover at pointerup/keyboard coordinates
  useEffect(() => {
    const popover = popoverRef.current as
      | (HTMLDivElement & {
          showPopover: (opts?: { source?: Element }) => void;
          hidePopover: () => void;
        })
      | null;
    const anchor = anchorRef.current;
    if (!popover || !anchor) return;

    if (!menuState) {
      if (popover.matches(':popover-open')) {
        popover.hidePopover();
      }
      return;
    }

    const supportsAnchor =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-end');

    anchor.style.left = `${menuState.x}px`;
    anchor.style.top = `${menuState.y}px`;

    if (supportsAnchor) {
      // Explicit anchor-name + position-anchor ensures Chrome 129-139 & Safari 26+ tether reliably
      anchor.style.setProperty('anchor-name', anchorIdent);
      popover.style.setProperty('position-anchor', anchorIdent);
      popover.style.removeProperty('left');
      popover.style.removeProperty('top');
      if (!popover.matches(':popover-open')) {
        try {
          popover.showPopover({ source: anchor });
        } catch {
          popover.showPopover();
        }
      }
    } else {
      if (!popover.matches(':popover-open')) {
        popover.showPopover();
      }
      const rect = popover.getBoundingClientRect();
      const clampedX = Math.max(8, Math.min(window.innerWidth - rect.width - 8, menuState.x));
      const clampedY = Math.max(8, Math.min(window.innerHeight - rect.height - 8, menuState.y));
      popover.style.left = `${clampedX}px`;
      popover.style.top = `${clampedY}px`;
    }
  }, [anchorIdent, menuState]);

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
          className={styles.contextMenuGroup}
          aria-label={`${t(target?.kind === 'folder' ? 'tabs.folderActions' : 'tabs.actions')} · ${targetName}`}
          {...({ focusgroup: 'menu nomemory' } as Record<string, string>)}
        >
          {target?.kind === 'tab' && onExportPdf && (
            <button
              type="button"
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
