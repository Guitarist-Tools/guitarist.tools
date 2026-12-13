import { useEffect, useId, useRef, type AriaAttributes, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { Badge } from './Primitives';
import styles from './MobileActionSheet.module.css';

export interface MobileSheetAction {
  id: string;
  label: string;
  subtitle?: string;
  badge?: string;
  icon: string;
  tone?: 'default' | 'accent' | 'danger';
  active?: boolean;
  ariaCurrent?: AriaAttributes['aria-current'];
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
 * `Esc` / hardware-back dismissal, safe-area inset padding, and pointer-aware focus handling
 * that restores focus on keyboard close while avoiding sticky outlines after touch dismissal.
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
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closedByPointerRef = useRef(false);
  const pointerActivatedRef = useRef(false);
  const pressedBackdropRef = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      closedByPointerRef.current = false;
      pointerActivatedRef.current = false;
      el.showModal();
    } else if (!open && el.open) {
      el.close();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      const closedByPointer = closedByPointerRef.current;
      closedByPointerRef.current = false;
      window.requestAnimationFrame(() => {
        // Do not steal or blur focus if a follow-up modal opened after closing this sheet.
        if (document.querySelector('dialog[open]')) return;
        if (closedByPointer) {
          const active = document.activeElement;
          if (active instanceof HTMLElement) {
            active.blur();
          }
        } else if (prev && prev.isConnected) {
          prev.focus();
        }
      });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const openDialogs = document.querySelectorAll('dialog[open]');
      if (openDialogs[openDialogs.length - 1] !== dialogRef.current) return;
      event.preventDefault();
      closedByPointerRef.current = false;
      onClose();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (!closedByPointerRef.current && prev && prev.isConnected && !document.querySelector('dialog[open]')) {
        prev.focus();
      }
    };
  }, []);

  const closeFromPointer = () => {
    closedByPointerRef.current = true;
    onClose();
  };

  const closeFromButtonClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const isPointerClick = event.detail > 0 || pointerActivatedRef.current;
    pointerActivatedRef.current = false;
    closedByPointerRef.current = isPointerClick;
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
              onPointerDown={() => {
                pointerActivatedRef.current = true;
              }}
              onKeyDown={() => {
                pointerActivatedRef.current = false;
              }}
              onClick={closeFromButtonClick}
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
                    aria-current={action.ariaCurrent}
                    className={`${styles.actionRow} ${action.active ? styles.actionActive : ''} ${
                      action.tone === 'danger'
                        ? styles.actionDanger
                        : action.tone === 'accent'
                          ? styles.actionAccent
                          : ''
                    }`}
                    onPointerDown={() => {
                      pointerActivatedRef.current = true;
                    }}
                    onKeyDown={() => {
                      pointerActivatedRef.current = false;
                    }}
                    onClick={(event) => {
                      closeFromButtonClick(event);
                      action.onSelect();
                    }}
                  >
                    <span className={`material-symbols-outlined ${styles.actionIcon}`} aria-hidden="true">
                      {action.icon}
                    </span>
                    <span className={styles.actionCopy}>
                      <span className={styles.actionLabel}>
                        {action.label}
                        {action.active && !action.ariaCurrent && (
                          <span className="sr-only"> ({t('common.active')})</span>
                        )}
                      </span>
                      {action.subtitle && <span className={styles.actionSub}>{action.subtitle}</span>}
                    </span>
                    {action.badge && <Badge>{action.badge}</Badge>}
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
