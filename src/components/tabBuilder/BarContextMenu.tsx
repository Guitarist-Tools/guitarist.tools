import { useId, useRef } from 'react';
import { useContextMenuPopover } from '../../hooks/useContextMenuPopover';
import { useI18n } from '../../i18n/useI18n';
import styles from './TabBuilder.module.css';

export interface BarContextMenuState {
  barIndex: number;
  barNumber: number;
  x: number;
  y: number;
  seq: number;
}

interface BarContextMenuProps {
  menuState: BarContextMenuState | null;
  canPaste: boolean;
  canDelete: boolean;
  onClose: () => void;
  onInsertAfter: (barIndex: number) => void;
  onDuplicate: (barIndex: number) => void;
  onCopy: (barIndex: number) => void;
  onPasteAfter: (barIndex: number) => void;
  onReplaceWithCopy: (barIndex: number) => void;
  onLoopBar: (barIndex: number) => void;
  onToggleRepeatStart: (barIndex: number) => void;
  onToggleRepeatEnd: (barIndex: number) => void;
  onCycleVolta: (barIndex: number) => void;
  onEditLabel: (barIndex: number) => void;
  onEditTempo: (barIndex: number) => void;
  onToggleAnacrusis: (barIndex: number) => void;
  onToggleFreeTime: (barIndex: number) => void;
  onToggleDoubleBarline: (barIndex: number) => void;
  onTrimBarOverlaps: (barIndex: number) => void;
  onDelete: (barIndex: number) => void;
}

/**
 * Native Popover API right-click contextual menu for Tab Builder measures.
 * Anchored to the cursor via CSS Anchor Positioning with viewport-clamped JS fallback.
 */
export function BarContextMenu({
  menuState,
  canPaste,
  canDelete,
  onClose,
  onInsertAfter,
  onDuplicate,
  onCopy,
  onPasteAfter,
  onReplaceWithCopy,
  onLoopBar,
  onToggleRepeatStart,
  onToggleRepeatEnd,
  onCycleVolta,
  onEditLabel,
  onEditTempo,
  onToggleAnacrusis,
  onToggleFreeTime,
  onToggleDoubleBarline,
  onTrimBarOverlaps,
  onDelete,
}: BarContextMenuProps) {
  const { t } = useI18n();
  const rawId = useId();
  const menuId = `bar-ctx-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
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

  const barIndex = menuState?.barIndex ?? 0;
  const barNumber = menuState?.barNumber ?? 1;

  const runAction = (fn: (idx: number) => void) => {
    const popover = popoverRef.current as (HTMLDivElement & { hidePopover: () => void }) | null;
    if (popover?.matches(':popover-open')) popover.hidePopover();
    if (menuState) fn(barIndex);
  };

  return (
    <>
      <span ref={anchorRef} className={styles.barMenuAnchor} aria-hidden="true" />
      <div
        ref={popoverRef}
        id={menuId}
        popover="auto"
        className={styles.barContextMenuPopover}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          ref={groupRef}
          role="menu"
          className={styles.barContextMenuGroup}
          aria-label={t('barMenu.aria', { bar: barNumber })}
        >
          <div className={`${styles.barContextHeader} mono-tabular`}>
            {t('barMenu.header', { bar: barNumber })}
          </div>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onInsertAfter)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              add
            </span>
            <span>{t('barMenu.insertAfter')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onDuplicate)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              content_copy
            </span>
            <span>{t('barMenu.duplicate')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onCopy)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              copy_all
            </span>
            <span>{t('barMenu.copy')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            disabled={!canPaste}
            onPointerMove={(e) => !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onPasteAfter)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              content_paste
            </span>
            <span>{t('barMenu.pasteAfter')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            disabled={!canPaste}
            onPointerMove={(e) => !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onReplaceWithCopy)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              find_replace
            </span>
            <span>{t('barMenu.replaceWithCopy')}</span>
          </button>

          <hr className={styles.barContextSep} />

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onLoopBar)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              repeat
            </span>
            <span>{t('barMenu.loopBar', { bar: barNumber })}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleRepeatStart)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              first_page
            </span>
            <span>{t('barMenu.repeatStart')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleRepeatEnd)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              last_page
            </span>
            <span>{t('barMenu.repeatEnd')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onCycleVolta)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              looks_one
            </span>
            <span>{t('barMenu.volta')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onEditLabel)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              label
            </span>
            <span>{t('barMenu.editLabel')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onEditTempo)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              speed
            </span>
            <span>{t('barMenu.setTempo')}</span>
          </button>

          <hr className={styles.barContextSep} />

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleAnacrusis)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              first_page
            </span>
            <span>{t('barMenu.pickup')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleFreeTime)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              all_inclusive
            </span>
            <span>{t('barMenu.freeTime')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleDoubleBarline)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              pause
            </span>
            <span>{t('barMenu.doubleBarline')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onTrimBarOverlaps)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              auto_fix_high
            </span>
            <span>{t('barMenu.trimOverlaps')}</span>
          </button>

          <hr className={styles.barContextSep} />

          <button
            type="button"
            role="menuitem"
            className={`${styles.barContextItem} ${styles.barContextDanger}`}
            disabled={!canDelete}
            onPointerMove={(e) => !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onDelete)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              delete
            </span>
            <span>{t('barMenu.deleteBar')}</span>
          </button>
        </div>
      </div>
    </>
  );
}
