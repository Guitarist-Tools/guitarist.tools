import { useEffect, useId, useRef, type ReactNode } from 'react';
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
 * `Esc` / hardware-back dismissal, safe-area inset padding, and >= 48px touch targets.
 */
export function MobileActionSheet({
  open,
  onClose,
  title,
  actions,
  children,
}: MobileActionSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.sheet}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
    >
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
            onClick={onClose}
            aria-label="Close"
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        {actions && actions.length > 0 && (
          <div className={styles.actionList} role="list">
            {actions.map((action) => (
              <button
                key={action.id}
                type="button"
                role="listitem"
                disabled={action.disabled}
                className={`${styles.actionRow} ${action.active ? styles.actionActive : ''} ${
                  action.tone === 'danger'
                    ? styles.actionDanger
                    : action.tone === 'accent'
                      ? styles.actionAccent
                      : ''
                }`}
                onClick={() => {
                  onClose();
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
    </dialog>
  );
}
