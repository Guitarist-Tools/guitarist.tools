import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode, type Ref, type SyntheticEvent } from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './Primitives.module.css';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`${styles.button} ${styles[variant]} ${styles[size]} ${className}`}
      {...rest}
    >
      {icon && (
        <span className="material-symbols-outlined" aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </button>
  );
}

export function Card({
  children,
  className = '',
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return <section className={`${styles.card} ${padded ? styles.cardPadded : ''} ${className}`}>{children}</section>;
}

export function Badge({
  children,
  tone = 'neutral',
  className,
  title,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
  className?: string;
  title?: string;
}) {
  return (
    <span
      className={`${styles.badge} ${styles[`tone_${tone}`]}${className ? ` ${className}` : ''}`}
      title={title}
    >
      {children}
    </span>
  );
}

export function ProgressBar({
  percent,
  tone = 'accent',
  label,
}: {
  percent: number;
  tone?: 'accent' | 'success';
  label?: string;
}) {
  const { t } = useI18n();
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div
      className={styles.progressTrack}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? t('ui.progress')}
    >
      <div className={`${styles.progressFill} ${styles[`fill_${tone}`]}`} style={{ inlineSize: `${clamped}%` }} />
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  ariaDescribedBy,
  disabled = false,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  ariaDescribedBy?: string;
  disabled?: boolean;
}) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));

  const moveFocus = (nextIdx: number) => {
    if (disabled) return;
    const wrapped = ((nextIdx % options.length) + options.length) % options.length;
    const target = options[wrapped];
    if (!target) return;
    onChange(target.value);
    buttonRefs.current[wrapped]?.focus();
  };

  return (
    <div
      className={styles.segmented}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-disabled={disabled || undefined}
    >
      {options.map((opt, idx) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            disabled={disabled}
            aria-checked={isActive}
            tabIndex={disabled ? -1 : idx === activeIndex ? 0 : -1}
            className={`${styles.segmentBtn} ${isActive ? styles.segmentActive : ''}`}
            onClick={() => {
              if (!disabled) onChange(opt.value);
            }}
            onKeyDown={(e) => {
              if (disabled) return;
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault();
                moveFocus(idx + 1);
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault();
                moveFocus(idx - 1);
              } else if (e.key === 'Home') {
                e.preventDefault();
                moveFocus(0);
              } else if (e.key === 'End') {
                e.preventDefault();
                moveFocus(options.length - 1);
              }
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled = false,
  id,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  title,
  onLabel,
  offLabel,
  showStatusLabel = true,
  className = '',
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  title?: string;
  onLabel?: string;
  offLabel?: string;
  showStatusLabel?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const generatedId = useId();
  const switchId = id ?? generatedId;
  const statusText = checked ? (onLabel ?? t('common.on')) : (offLabel ?? t('common.off'));

  return (
    <label
      htmlFor={switchId}
      title={title}
      className={`${styles.switchLabel} ${disabled ? styles.switchDisabled : ''}${className ? ` ${className}` : ''}`}
    >
      <span className={styles.switchHitArea}>
        <input
          id={switchId}
          type="checkbox"
          role="switch"
          className={styles.switchInput}
          checked={checked}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={ariaDescribedBy}
          onChange={(e) => onChange(e.target.checked)}
          {...({ switch: '' } as Record<string, string>)}
        />
        <span className={styles.switchTrack} aria-hidden="true">
          <span className={styles.switchThumb} />
        </span>
      </span>
      {showStatusLabel && (
        <span className={styles.switchText} aria-hidden="true">
          {statusText}
        </span>
      )}
    </label>
  );
}

/**
 * Accessible native modal `<dialog>` using `showModal()`, `closedby="any"` with
 * pointer-bounds light-dismiss fallback and focus restoration on close.
 */
export function ModalDialog({
  open,
  title,
  headerActions,
  onClose,
  onCancel,
  children,
  footer,
  size = 'md',
  scrollMode = 'body',
  dialogClassName,
  dismissible = true,
}: {
  open: boolean;
  title: string;
  headerActions?: ReactNode;
  onClose: () => void;
  onCancel?: (event: SyntheticEvent<HTMLDialogElement>) => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'md' | 'xl';
  scrollMode?: 'body' | 'inner';
  dialogClassName?: string;
  dismissible?: boolean;
}) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
    } else if (!open && dialog.open) {
      const activeBeforeClose = document.activeElement;
      const focusWasInsideDialog =
        !activeBeforeClose ||
        activeBeforeClose === document.body ||
        activeBeforeClose === dialog ||
        dialog.contains(activeBeforeClose);
      dialog.close();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && focusWasInsideDialog) {
        prev.focus();
      }
    }
  }, [open]);

  useEffect(() => {
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !dismissible || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      if (e.target !== dialog) return false;
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [dismissible]);

  return (
    <dialog
      ref={dialogRef}
      className={`${styles.modal} ${size === 'xl' ? styles.modalWide : ''}${dialogClassName ? ` ${dialogClassName}` : ''}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.stopPropagation();
        if (!dismissible) {
          e.preventDefault();
          return;
        }
        onCancel?.(e);
      }}
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        e.stopPropagation();
        // A queued close event belongs to the previous opening if the dialog has reopened.
        if (e.currentTarget.open) return;
        if (dialogRef.current) dialogRef.current.returnValue = '';
        if (!dismissible && open && dialogRef.current && !dialogRef.current.open) {
          dialogRef.current.showModal();
          return;
        }
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        onClose();
        if (prev && prev.isConnected) {
          queueMicrotask(() => {
            const active = document.activeElement;
            const dialogEl = dialogRef.current;
            const shouldRestore =
              !active ||
              active === document.body ||
              active === dialogEl ||
              active instanceof HTMLDialogElement ||
              Boolean(dialogEl?.contains(active));
            if (prev.isConnected && shouldRestore) prev.focus();
          });
        }
      }}
      {...({ closedby: dismissible ? 'any' : 'none' } as Record<string, string>)}
    >
      {open ? (
        <>
          <div className={styles.modalHeader}>
            <h2 id={titleId} className={styles.modalTitle}>
              {title}
            </h2>
            {headerActions}
            <button
              type="button"
              className={styles.closeBtn}
              disabled={!dismissible}
              onClick={() => {
                if (dismissible) onClose();
              }}
              aria-label={t('ui.closeDialog')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                close
              </span>
            </button>
          </div>
          <div
            className={scrollMode === 'inner' ? styles.modalBodyInner : styles.modalBody}
            tabIndex={scrollMode === 'body' ? 0 : undefined}
            role={scrollMode === 'body' ? 'region' : undefined}
            aria-labelledby={scrollMode === 'body' ? titleId : undefined}
          >
            {children}
          </div>
          {footer && <div className={styles.modalFooter}>{footer}</div>}
        </>
      ) : null}
    </dialog>
  );
}
