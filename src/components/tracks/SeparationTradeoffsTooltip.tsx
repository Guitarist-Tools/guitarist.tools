import type { RefObject } from 'react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import {
  getSeparationModelSubtitle,
  ULTRA_VOCAL_CLEANUP_MODEL_SUBTITLE,
} from '../../tracks/separationModes';
import styles from './SeparationTradeoffsTooltip.module.css';

interface SeparationTradeoffsTooltipProps {
  readonly supportsSixStemRoformer?: boolean;
}

interface TradeoffRow {
  readonly id: string;
  readonly titleKey: TranslationKey;
  readonly model: string;
  readonly summaryKey: TranslationKey;
}

interface ToggletipState {
  readonly isOpen: boolean;
  readonly isPinned: boolean;
}

const HIDE_DELAY_MS = 140;
const VIEWPORT_MARGIN_PX = 12;
const ANCHOR_GAP_PX = 6;
const MIN_POPOVER_BLOCK_PX = 96;
const CLOSED_STATE: ToggletipState = { isOpen: false, isPinned: false };

const SIX_STEM_TRADEOFF_ROWS: readonly TradeoffRow[] = [
  {
    id: 'fast',
    titleKey: 'songs.modeFastTitle',
    model: getSeparationModelSubtitle('fast_6stem'),
    summaryKey: 'songs.tradeoffsFastSummary',
  },
  {
    id: 'balanced',
    titleKey: 'songs.modeEnsembleTitle',
    model: getSeparationModelSubtitle('ensemble'),
    summaryKey: 'songs.tradeoffsBalancedSummary',
  },
  {
    id: 'ultra',
    titleKey: 'songs.modeRoformerSixStemTitle',
    model: getSeparationModelSubtitle('ultra_roformer_6s'),
    summaryKey: 'songs.tradeoffsUltraSummary',
  },
  {
    id: 'vocal-cleanup',
    titleKey: 'songs.ultraVocalPrepassTitle',
    model: ULTRA_VOCAL_CLEANUP_MODEL_SUBTITLE,
    summaryKey: 'songs.tradeoffsVocalCleanupSummary',
  },
];

const LEGACY_TRADEOFF_ROWS: readonly TradeoffRow[] = [
  SIX_STEM_TRADEOFF_ROWS[0]!,
  SIX_STEM_TRADEOFF_ROWS[1]!,
  {
    id: 'ultra-legacy',
    titleKey: 'songs.modeRoformerTitle',
    model: getSeparationModelSubtitle('ultra_roformer'),
    summaryKey: 'songs.tradeoffsUltraVocalsSummary',
  },
];

let cachedPopoverMode: 'hint' | 'auto' | 'unsupported' | null = null;

function resolveSupportedPopoverMode(): 'hint' | 'auto' | undefined {
  if (cachedPopoverMode) {
    return cachedPopoverMode === 'unsupported' ? undefined : cachedPopoverMode;
  }
  if (
    typeof document === 'undefined' ||
    typeof HTMLElement === 'undefined' ||
    !('popover' in HTMLElement.prototype)
  ) {
    cachedPopoverMode = 'unsupported';
    return undefined;
  }
  const probe = document.createElement('div') as HTMLDivElement & { popover?: string };
  try {
    probe.popover = 'hint';
    cachedPopoverMode = probe.popover === 'hint' ? 'hint' : 'auto';
  } catch {
    cachedPopoverMode = 'auto';
  }
  return cachedPopoverMode;
}

function readRootCssPx(property: string): number {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return 0;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(property).trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getMobileNavTopPx(viewportHeight: number): number {
  if (typeof document === 'undefined') return viewportHeight;
  const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
  if (!nav) return viewportHeight;
  const rect = nav.getBoundingClientRect();
  return rect.height > 0 && rect.top < viewportHeight ? rect.top : viewportHeight;
}

function positionPopoverRelativeToTrigger(trigger: HTMLElement, popover: HTMLElement): void {
  const triggerRect = trigger.getBoundingClientRect();
  const safeTop = readRootCssPx('--landscape-safe-top') || readRootCssPx('--safe-top');
  const safeBottom = readRootCssPx('--safe-bottom');
  const safeLeft = readRootCssPx('--safe-left');
  const safeRight = readRootCssPx('--safe-right');
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const viewportTop = safeTop + VIEWPORT_MARGIN_PX;
  const navBound = getMobileNavTopPx(viewportHeight);
  const viewportBottom = Math.min(navBound, viewportHeight - safeBottom) - VIEWPORT_MARGIN_PX;

  popover.style.inset = 'auto';
  popover.style.margin = '0';
  popover.style.maxBlockSize = 'none';

  const popRect = popover.getBoundingClientRect();
  const naturalHeight = Math.max(popRect.height, popover.scrollHeight);
  const spaceBelow = Math.max(0, viewportBottom - (triggerRect.bottom + ANCHOR_GAP_PX));
  const spaceAbove = Math.max(0, triggerRect.top - ANCHOR_GAP_PX - viewportTop);
  const placeBelow = naturalHeight <= spaceBelow || spaceBelow >= spaceAbove;
  const availableBlock = Math.max(
    MIN_POPOVER_BLOCK_PX,
    Math.floor(placeBelow ? spaceBelow : spaceAbove),
  );
  const renderedHeight = Math.min(naturalHeight, availableBlock);

  const minLeft = safeLeft + VIEWPORT_MARGIN_PX;
  const maxLeft = Math.max(minLeft, viewportWidth - safeRight - popRect.width - VIEWPORT_MARGIN_PX);
  const left = Math.min(Math.max(minLeft, triggerRect.left), maxLeft);
  const top = placeBelow
    ? triggerRect.bottom + ANCHOR_GAP_PX
    : Math.max(viewportTop, triggerRect.top - ANCHOR_GAP_PX - renderedHeight);

  popover.style.maxBlockSize = `${availableBlock}px`;
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function syncNativePopover(
  el: HTMLDivElement,
  shouldOpen: boolean,
  trigger: HTMLElement | null,
): void {
  if (shouldOpen && typeof el.showPopover === 'function') {
    try {
      if (!el.matches(':popover-open')) {
        const showWithSource = el.showPopover as (options?: { source?: HTMLElement }) => void;
        if (trigger) {
          try {
            showWithSource.call(el, { source: trigger });
          } catch {
            el.showPopover();
          }
        } else {
          el.showPopover();
        }
      }
    } catch {
      // Fallback to data-open styling when native popover is unavailable.
    }
    return;
  }
  if (!shouldOpen && typeof el.hidePopover === 'function') {
    try {
      if (el.matches(':popover-open')) el.hidePopover();
    } catch {
      // Ignore if already closed.
    }
  }
}

function usePopoverGlobalListeners(
  isOpen: boolean,
  triggerRef: RefObject<HTMLButtonElement | null>,
  popoverRef: RefObject<HTMLDivElement | null>,
  onClose: () => void,
  onReposition: () => void,
): void {
  useEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;
    const onToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      if (toggleEvent.newState === 'closed') onClose();
    };
    popover.addEventListener('toggle', onToggle);
    return () => popover.removeEventListener('toggle', onToggle);
  }, [popoverRef, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      onClose();
    };
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      onReposition();
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onReposition, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onReposition);
    };
  }, [isOpen, triggerRef, popoverRef, onClose, onReposition]);
}

function useToggletipController(
  triggerRef: RefObject<HTMLButtonElement | null>,
  popoverRef: RefObject<HTMLDivElement | null>,
) {
  const hideTimerRef = useRef<number | null>(null);
  const [state, setState] = useState<ToggletipState>(CLOSED_STATE);

  const cancelScheduledClose = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const closeImmediately = useCallback(() => {
    cancelScheduledClose();
    setState(CLOSED_STATE);
  }, [cancelScheduledClose]);

  const openTransient = useCallback(() => {
    cancelScheduledClose();
    setState((prev) => (prev.isOpen ? prev : { ...prev, isOpen: true }));
  }, [cancelScheduledClose]);

  const scheduleCloseIfUnpinned = useCallback(() => {
    cancelScheduledClose();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setState((prev) => (prev.isPinned ? prev : CLOSED_STATE));
    }, HIDE_DELAY_MS);
  }, [cancelScheduledClose]);

  const togglePinned = useCallback(() => {
    cancelScheduledClose();
    setState((prev) => {
      const nextPinned = !prev.isPinned;
      return { isOpen: nextPinned, isPinned: nextPinned };
    });
  }, [cancelScheduledClose]);

  const reposition = useCallback(() => {
    if (triggerRef.current && popoverRef.current) {
      positionPopoverRelativeToTrigger(triggerRef.current, popoverRef.current);
    }
  }, [triggerRef, popoverRef]);

  useEffect(() => () => cancelScheduledClose(), [cancelScheduledClose]);

  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;
    syncNativePopover(popover, state.isOpen, triggerRef.current);
    if (state.isOpen && triggerRef.current) {
      positionPopoverRelativeToTrigger(triggerRef.current, popover);
    }
  }, [state.isOpen, state.isPinned, triggerRef, popoverRef]);

  usePopoverGlobalListeners(state.isOpen, triggerRef, popoverRef, closeImmediately, reposition);

  return {
    isOpen: state.isOpen,
    cancelScheduledClose,
    openTransient,
    scheduleCloseIfUnpinned,
    togglePinned,
  };
}

/** Accessible toggletip explaining speed vs. accuracy tradeoffs across stem separation tiers. */
export function SeparationTradeoffsTooltip({
  supportsSixStemRoformer = true,
}: SeparationTradeoffsTooltipProps) {
  const { t } = useI18n();
  const tooltipId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const { isOpen, cancelScheduledClose, openTransient, scheduleCloseIfUnpinned, togglePinned } =
    useToggletipController(triggerRef, popoverRef);

  const rows = supportsSixStemRoformer ? SIX_STEM_TRADEOFF_ROWS : LEGACY_TRADEOFF_ROWS;
  const popoverMode = resolveSupportedPopoverMode();
  const popoverProps = popoverMode ? ({ popover: popoverMode } as Record<string, string>) : {};
  const triggerPopoverProps = popoverMode
    ? ({ popoverTarget: tooltipId, popoverTargetAction: 'show' } as Record<string, string>)
    : {};

  return (
    <span className={styles.wrapper}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        {...triggerPopoverProps}
        aria-label={t('songs.tradeoffsTooltipAria')}
        aria-expanded={isOpen}
        aria-controls={tooltipId}
        onMouseEnter={openTransient}
        onMouseLeave={scheduleCloseIfUnpinned}
        onFocus={openTransient}
        onBlur={scheduleCloseIfUnpinned}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          togglePinned();
        }}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          info
        </span>
      </button>

      <div
        ref={popoverRef}
        id={tooltipId}
        role="tooltip"
        {...popoverProps}
        data-open={isOpen ? 'true' : 'false'}
        className={styles.popover}
        onMouseEnter={cancelScheduledClose}
        onMouseLeave={scheduleCloseIfUnpinned}
      >
        <div className={styles.header}>
          <span className={styles.title}>{t('songs.tradeoffsTooltipTitle')}</span>
          <span className={styles.subtitle}>{t('songs.tradeoffsTooltipSubtitle')}</span>
        </div>
        <ul role="list" className={styles.list}>
          {rows.map((row) => (
            <li key={row.id} className={styles.item}>
              <strong>{t(row.titleKey)}</strong>{' '}
              <span className={styles.modelName}>({row.model})</span> — {t(row.summaryKey)}
            </li>
          ))}
        </ul>
      </div>
    </span>
  );
}
