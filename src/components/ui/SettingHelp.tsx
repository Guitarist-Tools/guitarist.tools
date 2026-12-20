import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './SettingHelp.module.css';

const HOVER_CLOSE_DELAY_MS = 120;

type AnchoredPopover = HTMLSpanElement & {
  showPopover: (options?: { source?: HTMLElement }) => void;
  hidePopover: () => void;
};

function supportsAnchoredPopover(): boolean {
  return typeof HTMLElement !== 'undefined'
    && typeof HTMLElement.prototype.showPopover === 'function'
    && typeof HTMLElement.prototype.hidePopover === 'function'
    && typeof CSS !== 'undefined'
    && typeof CSS.supports === 'function'
    && CSS.supports('position-area', 'block-start');
}

function showAnchoredPopover(popover: AnchoredPopover | null, source: HTMLButtonElement) {
  if (!popover || popover.matches(':popover-open')) return;
  try {
    popover.showPopover({ source });
  } catch {
    popover.showPopover();
  }
}

function hideAnchoredPopover(popover: AnchoredPopover | null) {
  if (!popover || !popover.matches(':popover-open')) return;
  popover.hidePopover();
}

export function SettingHelp({ id, label, text }: { id: string; label: string; text: string }) {
  const { t } = useI18n();
  const nativePopover = supportsAnchoredPopover();
  const anchorId = useId();
  const anchorName = `--setting-help-${anchorId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<AnchoredPopover>(null);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const pointerDownRef = useRef(false);
  const hoverOpenedRef = useRef(false);
  const [inline, setInline] = useState<'hover' | 'active' | 'closed'>('closed');

  const cancelClose = () => {
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = undefined;
  };
  const scheduleHoverClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = undefined;
      if (nativePopover) {
        if (hoverOpenedRef.current) {
          hoverOpenedRef.current = false;
          hideAnchoredPopover(tipRef.current);
        }
        return;
      }
      setInline(cur => (cur === 'hover' ? 'closed' : cur));
    }, HOVER_CLOSE_DELAY_MS);
  };

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  useLayoutEffect(() => {
    const button = buttonRef.current;
    const tip = tipRef.current;
    if (!button || !tip) return;
    if (nativePopover) {
      button.style.setProperty('anchor-name', anchorName);
      tip.style.setProperty('position-anchor', anchorName);
    } else {
      button.style.removeProperty('anchor-name');
      tip.style.removeProperty('position-anchor');
    }
  }, [anchorName, nativePopover]);

  useEffect(() => {
    if (!nativePopover) return;
    const onFocusIn = (event: FocusEvent) => {
      if (!hoverOpenedRef.current || !(event.target instanceof Node)) return;
      if (buttonRef.current?.contains(event.target) || tipRef.current?.contains(event.target)) return;
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = undefined;
      hoverOpenedRef.current = false;
      hideAnchoredPopover(tipRef.current);
    };
    document.addEventListener('focusin', onFocusIn, true);
    return () => document.removeEventListener('focusin', onFocusIn, true);
  }, [nativePopover]);

  useEffect(() => {
    if (nativePopover || inline === 'closed') return;
    // Respect the page's mobile nav scroll padding without moving a hovered trigger.
    if (inline === 'active') tipRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (buttonRef.current?.contains(event.target) || tipRef.current?.contains(event.target)) return;
      setInline('closed');
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setInline('closed');
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [inline, nativePopover]);

  return <>
    <button ref={buttonRef} type="button" className={styles.helpButton}
      aria-label={t('study.settingHelp', { setting: label })} aria-describedby={id}
      popoverTarget={nativePopover ? id : undefined} popoverTargetAction={nativePopover ? 'toggle' : undefined}
      onPointerDown={() => { pointerDownRef.current = true; }}
      onPointerCancel={() => { pointerDownRef.current = false; }}
      onClick={() => {
        pointerDownRef.current = false;
        cancelClose();
        if (nativePopover) {
          hoverOpenedRef.current = false;
          return;
        }
        setInline(cur => (cur === 'active' ? 'closed' : 'active'));
      }}
      onPointerEnter={event => {
        if (event.pointerType !== 'mouse') return;
        cancelClose();
        if (nativePopover) {
          if (!tipRef.current?.matches(':popover-open')) hoverOpenedRef.current = true;
          showAnchoredPopover(tipRef.current, event.currentTarget);
        } else {
          setInline(cur => (cur === 'closed' ? 'hover' : cur));
        }
      }}
      onPointerLeave={event => { if (event.pointerType === 'mouse') scheduleHoverClose(); }}
      onFocus={event => {
        if (pointerDownRef.current) return;
        cancelClose();
        if (nativePopover) {
          hoverOpenedRef.current = false;
          showAnchoredPopover(tipRef.current, event.currentTarget);
        } else {
          setInline('active');
        }
      }}
      onBlur={event => {
        pointerDownRef.current = false;
        if (event.relatedTarget instanceof Node && tipRef.current?.contains(event.relatedTarget)) return;
        cancelClose();
        if (nativePopover) {
          hoverOpenedRef.current = false;
          hideAnchoredPopover(tipRef.current);
        } else {
          setInline('closed');
        }
      }}>
      <span className="material-symbols-outlined" aria-hidden="true">help</span>
    </button>
    <span id={id} ref={tipRef} role="tooltip" popover={nativePopover ? 'auto' : undefined}
      hidden={!nativePopover && inline === 'closed'} className={styles.tooltip}
      onPointerEnter={event => { if (event.pointerType === 'mouse') cancelClose(); }}
      onPointerLeave={event => { if (event.pointerType === 'mouse') scheduleHoverClose(); }}>
      {text}
    </span>
  </>;
}
