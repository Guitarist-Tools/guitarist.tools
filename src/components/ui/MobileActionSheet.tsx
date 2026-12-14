import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type AriaAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  computeSheetDragOffset,
  shouldBlockSheetTouchMove,
  shouldDismissSheetDrag,
} from './mobileSheetDrag';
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

function isInteractiveDragExcluded(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'input[type="range"], [role="slider"], select, textarea, [data-no-sheet-drag="true"]',
    ),
  );
}

function hasHorizontalScrollAncestor(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  let node: HTMLElement | null = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflowX = getComputedStyle(node).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Accessible mobile bottom sheet built on native `<dialog>` with swipe-to-dismiss drag physics,
 * iOS WKWebView background scroll-through prevention, backdrop light-dismiss, `Esc` / hardware-back
 * dismissal, safe-area inset padding, and pointer-aware focus handling.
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
  const panelRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closedByPointerRef = useRef(false);
  const pointerActivatedRef = useRef(false);
  const pressedBackdropRef = useRef(false);
  const dismissTimerRef = useRef<number | null>(null);
  const focusRafRef = useRef<number | null>(null);
  const snapTransitionCleanupRef = useRef<(() => void) | null>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const clearPanelDragStyles = useCallback(() => {
    snapTransitionCleanupRef.current?.();
    snapTransitionCleanupRef.current = null;
    const panel = panelRef.current;
    if (panel) {
      panel.style.transition = '';
      panel.style.transform = '';
    }
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const cancelPendingFocusRaf = useCallback(() => {
    if (focusRafRef.current !== null) {
      window.cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
  }, []);

  const closeFromPointer = useCallback(() => {
    closedByPointerRef.current = true;
    onCloseRef.current();
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      cancelPendingFocusRaf();
      clearPanelDragStyles();
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      closedByPointerRef.current = false;
      pointerActivatedRef.current = false;
      el.showModal();
    } else if (!open && el.open) {
      cancelPendingFocusRaf();
      clearPanelDragStyles();
      el.close();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      const closedByPointer = closedByPointerRef.current;
      closedByPointerRef.current = false;
      focusRafRef.current = window.requestAnimationFrame(() => {
        focusRafRef.current = null;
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
    return () => {
      cancelPendingFocusRaf();
    };
  }, [open, clearPanelDragStyles, cancelPendingFocusRaf]);

  useEffect(() => {
    if (!open) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const openDialogs = document.querySelectorAll('dialog[open]');
      if (openDialogs[openDialogs.length - 1] !== dialogRef.current) return;
      event.preventDefault();
      closedByPointerRef.current = false;
      onCloseRef.current();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [open]);

  // Interactive swipe-to-dismiss (downward) + elastic response (upward) + iOS scroll-through lock.
  // Dependencies are strictly stable while open so 30-60 Hz parent re-renders never cancel an active drag.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;

    let activeTouch = false;
    let activeMousePointerId: number | null = null;
    let startedOnBackdrop = false;
    let startedOnDragChrome = false;
    let startedInScrollBody = false;
    let startedInHorizontalScroller = false;
    let isDraggingSheet = false;
    let startX = 0;
    let startY = 0;
    let dragOriginY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityPxPerMs = 0;
    let currentOffsetY = 0;

    const resetGestureState = () => {
      activeTouch = false;
      activeMousePointerId = null;
      startedOnBackdrop = false;
      startedOnDragChrome = false;
      startedInScrollBody = false;
      startedInHorizontalScroller = false;
      isDraggingSheet = false;
      velocityPxPerMs = 0;
      currentOffsetY = 0;
    };

    const applyDragOffset = (rawDeltaY: number) => {
      const panel = panelRef.current;
      if (!panel) return;
      snapTransitionCleanupRef.current?.();
      snapTransitionCleanupRef.current = null;
      currentOffsetY = computeSheetDragOffset(rawDeltaY);
      panel.style.transition = 'none';
      panel.style.transform = `translate3d(0, ${currentOffsetY}px, 0)`;
    };

    const finishDrag = (forceSnapBack = false) => {
      const panel = panelRef.current;
      const shouldDismiss =
        !forceSnapBack &&
        isDraggingSheet &&
        panel !== null &&
        shouldDismissSheetDrag(currentOffsetY, velocityPxPerMs, panel.offsetHeight);

      if (!isDraggingSheet || !panel) {
        resetGestureState();
        return;
      }

      if (shouldDismiss) {
        if (prefersReducedMotion()) {
          clearPanelDragStyles();
          resetGestureState();
          closeFromPointer();
          return;
        }
        panel.style.transition = 'transform 170ms cubic-bezier(0.2, 0, 0, 1)';
        panel.style.transform = 'translate3d(0, 100%, 0)';
        resetGestureState();
        dismissTimerRef.current = window.setTimeout(() => {
          dismissTimerRef.current = null;
          closeFromPointer();
        }, 175);
        return;
      }

      if (prefersReducedMotion()) {
        clearPanelDragStyles();
        resetGestureState();
        return;
      }

      snapTransitionCleanupRef.current?.();
      panel.style.transition = 'transform 200ms cubic-bezier(0.2, 0.9, 0.25, 1)';
      panel.style.transform = 'translate3d(0, 0, 0)';
      const onSnapEnd = (event: TransitionEvent) => {
        if (event.target !== panel || event.propertyName !== 'transform') return;
        panel.removeEventListener('transitionend', onSnapEnd);
        snapTransitionCleanupRef.current = null;
        if (panelRef.current === panel && !isDraggingSheet) {
          panel.style.transition = '';
          panel.style.transform = '';
        }
      };
      panel.addEventListener('transitionend', onSnapEnd);
      snapTransitionCleanupRef.current = () => {
        panel.removeEventListener('transitionend', onSnapEnd);
      };
      resetGestureState();
    };

    const classifyOrigin = (target: EventTarget | null) => {
      const targetEl = target instanceof Element ? target : null;
      const handle = handleRef.current;
      const header = headerRef.current;
      const scrollBody = scrollBodyRef.current;
      startedOnBackdrop = target === dialog;
      startedOnDragChrome = Boolean(
        targetEl &&
          (handle?.contains(targetEl) ||
            (header?.contains(targetEl) && !targetEl.closest('button'))),
      );
      startedInScrollBody = Boolean(targetEl && scrollBody?.contains(targetEl));
      startedInHorizontalScroller =
        startedInScrollBody && hasHorizontalScrollAncestor(target, scrollBody);
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || isInteractiveDragExcluded(event.target)) {
        if (isDraggingSheet) {
          finishDrag(true);
        } else {
          resetGestureState();
        }
        return;
      }
      if (dismissTimerRef.current !== null) {
        clearPanelDragStyles();
      }
      const touch = event.touches[0]!;
      activeTouch = true;
      isDraggingSheet = false;
      startX = touch.clientX;
      startY = touch.clientY;
      dragOriginY = touch.clientY;
      lastY = touch.clientY;
      lastTime = performance.now();
      velocityPxPerMs = 0;
      currentOffsetY = 0;
      classifyOrigin(event.target);
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!activeTouch || event.touches.length !== 1) return;
      const touch = event.touches[0]!;
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      const stepDeltaY = touch.clientY - lastY;
      velocityPxPerMs = stepDeltaY / dt;
      lastY = touch.clientY;
      lastTime = now;

      const totalDeltaX = touch.clientX - startX;
      const totalDeltaY = touch.clientY - startY;
      const scrollBody = scrollBodyRef.current;
      const scrollHeight = scrollBody?.scrollHeight ?? 0;
      const clientHeight = scrollBody?.clientHeight ?? 0;
      const scrollTop = scrollBody?.scrollTop ?? 0;
      const canScrollBody = scrollHeight > clientHeight + 1;

      const isHorizontalSwipe =
        !isDraggingSheet &&
        startedInHorizontalScroller &&
        Math.abs(totalDeltaX) > Math.abs(totalDeltaY);

      if (isHorizontalSwipe) {
        return;
      }

      if (!isDraggingSheet) {
        if (startedOnDragChrome && Math.abs(totalDeltaY) >= 4) {
          isDraggingSheet = true;
          dragOriginY = startY;
        } else if (
          startedInScrollBody &&
          Math.abs(totalDeltaY) >= 6 &&
          Math.abs(totalDeltaY) >= Math.abs(totalDeltaX)
        ) {
          if ((scrollTop <= 0 && totalDeltaY > 0) || !canScrollBody) {
            isDraggingSheet = true;
            dragOriginY = touch.clientY;
          }
        }
      }

      if (
        shouldBlockSheetTouchMove({
          startedOnBackdrop,
          startedOnDragChrome,
          isDraggingSheet,
          scrollHeight,
          clientHeight,
          scrollTop,
          deltaY: totalDeltaY,
        })
      ) {
        if (event.cancelable) {
          event.preventDefault();
        }
      }

      if (isDraggingSheet) {
        applyDragOffset(touch.clientY - dragOriginY);
      }
    };

    const onTouchEnd = () => {
      if (!activeTouch) return;
      finishDrag();
    };

    // Mouse/pen drag on handle bar & header (touch is handled via non-passive touch events above)
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || event.button !== 0 || isInteractiveDragExcluded(event.target)) {
        return;
      }
      classifyOrigin(event.target);
      if (!startedOnDragChrome) return;
      activeMousePointerId = event.pointerId;
      isDraggingSheet = false;
      startX = event.clientX;
      startY = event.clientY;
      dragOriginY = event.clientY;
      lastY = event.clientY;
      lastTime = performance.now();
      velocityPxPerMs = 0;
      currentOffsetY = 0;
      if (typeof dialog.setPointerCapture === 'function') {
        try {
          dialog.setPointerCapture(event.pointerId);
        } catch {
          // Ignore synthetic pointer events without an active pointer
        }
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (activeMousePointerId === null || event.pointerId !== activeMousePointerId) return;
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocityPxPerMs = (event.clientY - lastY) / dt;
      lastY = event.clientY;
      lastTime = now;
      if (!isDraggingSheet && Math.abs(event.clientY - startY) >= 4) {
        isDraggingSheet = true;
      }
      if (isDraggingSheet) {
        applyDragOffset(event.clientY - dragOriginY);
      }
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (activeMousePointerId === null || event.pointerId !== activeMousePointerId) return;
      if (typeof dialog.releasePointerCapture === 'function') {
        try {
          if (dialog.hasPointerCapture?.(event.pointerId)) {
            dialog.releasePointerCapture(event.pointerId);
          }
        } catch {
          // Ignore if already released
        }
      }
      finishDrag();
    };

    dialog.addEventListener('touchstart', onTouchStart, { passive: true });
    dialog.addEventListener('touchmove', onTouchMove, { passive: false });
    dialog.addEventListener('touchend', onTouchEnd, { passive: true });
    dialog.addEventListener('touchcancel', onTouchEnd, { passive: true });
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointermove', onPointerMove);
    dialog.addEventListener('pointerup', onPointerEnd);
    dialog.addEventListener('pointercancel', onPointerEnd);

    return () => {
      dialog.removeEventListener('touchstart', onTouchStart);
      dialog.removeEventListener('touchmove', onTouchMove);
      dialog.removeEventListener('touchend', onTouchEnd);
      dialog.removeEventListener('touchcancel', onTouchEnd);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointermove', onPointerMove);
      dialog.removeEventListener('pointerup', onPointerEnd);
      dialog.removeEventListener('pointercancel', onPointerEnd);
      clearPanelDragStyles();
    };
  }, [open, clearPanelDragStyles, closeFromPointer]);

  useEffect(() => {
    return () => {
      cancelPendingFocusRaf();
      clearPanelDragStyles();
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (!closedByPointerRef.current && prev && prev.isConnected && !document.querySelector('dialog[open]')) {
        prev.focus();
      }
    };
  }, [clearPanelDragStyles, cancelPendingFocusRaf]);

  const closeFromButtonClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const isPointerClick = event.detail > 0 || pointerActivatedRef.current;
    pointerActivatedRef.current = false;
    closedByPointerRef.current = isPointerClick;
    onCloseRef.current();
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.sheet}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        closedByPointerRef.current = false;
        onCloseRef.current();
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
        <div ref={panelRef} className={styles.panel}>
          <div ref={handleRef} className={styles.handleBar} data-sheet-handle="true" aria-hidden="true">
            <span className={styles.handlePill} />
          </div>
          <div ref={headerRef} className={styles.header}>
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

          <div ref={scrollBodyRef} className={styles.scrollBody}>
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
