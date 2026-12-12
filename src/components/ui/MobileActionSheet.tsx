import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './MobileActionSheet.module.css';

export interface MobileSheetAction {
  id: string;
  label: string;
  subtitle?: string;
  icon: string;
  tone?: 'default' | 'accent' | 'danger';
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface MobileActionSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  actions?: readonly MobileSheetAction[];
  children?: ReactNode;
}

/**
 * Accessible mobile bottom sheet built on native `<dialog>` with backdrop light-dismiss,
 * `Esc` / hardware-back dismissal, safe-area inset padding, and pointer-aware focus cleanup
 * so touch dismissals never leave sticky `:focus-visible` outlines on tab-bar triggers.
 */
export function MobileActionSheet({
  open,
  onClose,
  title,
  actions,
  children,
}: MobileActionSheetProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closedByPointerRef = useRef(false);
  const pressedBackdropRef = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      closedByPointerRef.current = false;
      el.showModal();
    } else if (!open && el.open) {
      el.close();
      const isCoarsePointer =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      if (closedByPointerRef.current || isCoarsePointer) {
        closedByPointerRef.current = false;
        window.requestAnimationFrame(() => {
          // Do not steal focus if a follow-up confirmation modal opened after closing this sheet.
          if (document.querySelector('dialog[open]')) return;
          const active = document.activeElement;
          if (active instanceof HTMLElement) {
            active.blur();
          }
        });
      }
    }
  }, [open]);

  const closeFromPointer = () => {
    closedByPointerRef.current = true;
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.sheet}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        closedByPointerRef.current = false;
        onClose();
      }}
      onPointerDown={(e) => {
        pressedBackdropRef.current = e.target === dialogRef.current;
      }}
      onPointerUp={(e) => {
        if (pressedBackdropRef.current && e.target === dialogRef.current) {
          closeFromPointer();
        }
        pressedBackdropRef.current = false;
      }}
    >
      {open && (
        <div className={styles.panel}>
          <div className={styles.handleBar} aria-hidden="true">
            <span className={styles.handlePill} />
          </div>
          <div className={styles.header}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            <button
              type="button"
              className={styles.closeBtn}
              onClick={closeFromPointer}
              aria-label={t('common.close')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                close
              </span>
            </button>
          </div>

          <div className={styles.scrollBody}>
            {actions && actions.length > 0 && (
              <div className={styles.actionList}>
                {actions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    disabled={action.disabled}
                    className={`${styles.actionRow} ${action.active ? styles.actionActive : ''} ${
                      action.tone === 'danger'
                        ? styles.actionDanger
                        : action.tone === 'accent'
                          ? styles.actionAccent
                          : ''
                    }`}
                    onClick={() => {
                      closeFromPointer();
                      action.onSelect();
                    }}
                  >
                    <span className={`material-symbols-outlined ${styles.actionIcon}`} aria-hidden="true">
                      {action.icon}
                    </span>
                    <span className={styles.actionCopy}>
                      <span className={styles.actionLabel}>{action.label}</span>
                      {action.subtitle && <span className={styles.actionSub}>{action.subtitle}</span>}
                    </span>
                    {action.active && (
                      <span className={`material-symbols-outlined ${styles.activeCheck}`} aria-hidden="true">
                        check
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            {children && <div className={styles.body}>{children}</div>}
          </div>
        </div>
      )}
    </dialog>
  );
}
